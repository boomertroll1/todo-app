(() => {
  const API_KEY_STORAGE = 'lifeos_gemini_api_key';
  const MODEL_CACHE_KEY = 'lifeos_gemini_working_model_v4';
  const REQUEST_TIMEOUT_MS = 30000;

  const el = {};
  let initialized = false;
  let isBusy = false;

  function cacheElements() {
    el.card = document.getElementById('wo-ocr-card');
    el.keyToggle = document.getElementById('wo-ocr-key-toggle');
    el.keyBox = document.getElementById('wo-ocr-key-box');
    el.keyInput = document.getElementById('wo-ocr-key-input');
    el.keySave = document.getElementById('wo-ocr-key-save');
    el.fileInput = document.getElementById('wo-ocr-file');
    el.status = document.getElementById('wo-ocr-status');
  }

  function getApiKey() {
    return (localStorage.getItem(API_KEY_STORAGE) || '').trim();
  }

  function setStatus(text, isError = false) {
    if (!el.status) return;
    el.status.textContent = text;
    el.status.classList.toggle('ocr-error', isError);
    el.status.classList.toggle('hidden', !text);
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new Error(`Vypršel limit (${Math.round(timeoutMs / 1000)} s).`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // Zachová ostrý text i na vysokých mobilních screenshotech (neoseká šířku na ~400 px)
  function compressToBase64Jpeg(file, maxWidth = 1100, maxHeight = 2200, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Nepodařilo se načíst obrázek.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Nepodporovaný formát obrázku.'));
        img.onload = () => {
          let { width, height } = img;
          const scale = Math.min(1, maxWidth / width, maxHeight / height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve(dataUrl.split(',')[1]);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function discoverFlashModels(apiKey) {
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      {},
      10000
    );
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `Chyba načtení modelů (${res.status})`);
    }

    const models = (data.models || [])
      .filter(
        (m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          /gemini.*flash/i.test(m.name) &&
          !/(tts|audio|image|embedding|aqa|robotics|computer-use|thinking|live|veo)/i.test(m.name)
      )
      .map((m) => m.name.replace(/^models\//, ''));

    // Vyvážené pořadí: nejdřív stabilní Flash / Flash-Lite s nejvyšší verzí
    models.sort((a, b) => {
      const score = (name) => {
        let s = 0;
        if (/lite/i.test(name)) s += 10;
        if (/preview|exp/i.test(name)) s -= 15;
        const ver = name.match(/gemini-(\d+(?:\.\d+)?)/i);
        if (ver) s += parseFloat(ver[1]) * 100;
        return s;
      };
      return score(b) - score(a);
    });

    console.info('[WorkoutOCR] Nalezené modely:', models);
    return models;
  }

  async function callGenerateContentOnce(apiKey, model, parts, thinkingConfig) {
    const generationConfig = {
      temperature: 0.1,
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
    };
    if (thinkingConfig) {
      generationConfig.thinkingConfig = thinkingConfig;
    }

    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig,
        }),
      },
      REQUEST_TIMEOUT_MS
    );
    const json = await res.json();
    return { ok: res.ok, status: res.status, json };
  }

  async function callGenerateContent(apiKey, model, parts) {
    const configs = [{ thinkingLevel: 'minimal' }, { thinkingBudget: 0 }, null];
    let lastRes = null;

    for (const cfg of configs) {
      const res = await callGenerateContentOnce(apiKey, model, parts, cfg);
      if (res.ok) return res;
      lastRes = res;

      const msg = (res.json?.error?.message || '').toLowerCase();
      const isConfigErr =
        res.status === 400 && (msg.includes('thinking') || msg.includes('unknown name'));
      if (!isConfigErr) {
        return res;
      }
    }
    return lastRes;
  }

  function parseNumber(val, fallback = 0) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string') {
      const m = val.replace(',', '.').match(/-?\d+(?:\.\d+)?/);
      if (m) return Number(m[0]);
    }
    return fallback;
  }

  // Zpracuje jak ploché { sets: [...] }, tak vnořené { exercises: [{ name, sets: [...] }] }
  function normalizeParsedWorkout(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const flatSets = [];
    const pushSet = (exerciseName, s) => {
      if (!s || typeof s !== 'object') return;
      const exercise = String(s.exercise || s.exercise_name || s.name || exerciseName || '').trim();
      const reps = Math.round(parseNumber(s.reps ?? s.repetitions ?? s.count, 0));
      const weight_kg = parseNumber(s.weight_kg ?? s.weight ?? s.kg, 0);
      const is_warmup = Boolean(
        s.is_warmup ?? s.warmup ?? (typeof s.type === 'string' && /warm|^w$/i.test(s.type))
      );
      if (exercise && reps > 0) {
        flatSets.push({ exercise, weight_kg, reps, is_warmup });
      }
    };

    if (Array.isArray(raw)) {
      raw.forEach((item) => pushSet('', item));
      return flatSets.length ? { name: null, date: null, duration_min: null, sets: flatSets } : null;
    }

    if (Array.isArray(raw.sets)) {
      raw.sets.forEach((s) => pushSet('', s));
    }

    if (!flatSets.length && Array.isArray(raw.exercises)) {
      raw.exercises.forEach((ex) => {
        const exName = ex?.name || ex?.exercise || ex?.title || '';
        if (Array.isArray(ex?.sets)) {
          ex.sets.forEach((s) => pushSet(exName, s));
        }
      });
    }

    if (!flatSets.length) return null;

    return {
      name: raw.name || raw.workout_name || null,
      date: raw.date || raw.workout_date || null,
      duration_min: raw.duration_min != null ? parseNumber(raw.duration_min, null) : null,
      sets: flatSets,
    };
  }

  function extractJsonFromResponse(responseJson) {
    const parts = responseJson?.candidates?.[0]?.content?.parts || [];
    const rawText = parts.map((p) => p.text || '').join('\n').trim();
    if (!rawText) return null;

    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    try {
      return JSON.parse(cleaned);
    } catch (_) {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(cleaned.slice(start, end + 1));
        } catch (__) {
          return null;
        }
      }
      return null;
    }
  }

  async function parseScreenshotsWithGemini(files) {
    const apiKey = getApiKey();
    if (!apiKey) {
      el.keyBox?.classList.remove('hidden');
      throw new Error('Nejdřív zadej svůj Gemini API klíč (tlačítko 🔑 Klíč).');
    }

    const imageList = Array.from(files).slice(0, 4);
    const parts = [];

    for (let i = 0; i < imageList.length; i++) {
      setStatus(`Připravuji fotku ${i + 1}/${imageList.length}…`);
      const b64 = await compressToBase64Jpeg(imageList[i]);
      parts.push({
        inline_data: {
          mime_type: 'image/jpeg',
          data: b64,
        },
      });
    }

    const prompt = `Jsi přesný OCR extraktor tréninků z fitness aplikací (Hevy, Strong, Fitbod, poznámky apod.).
Z přiložených screenshotů vyčti VŠECHNY cviky a VŠECHNY jejich série (váha a počet opakování).
Pokud je screenshotů více a překrývají se, duplicitní série uveď jen jednou.

Vrať POUZE validní JSON přesně v tomto tvaru:
{
  "name": "název tréninku (nebo Push/Pull/Legs podle cviků)",
  "date": "YYYY-MM-DD pokud je na obrázku datum, jinak null",
  "duration_min": číslo v minutách nebo null,
  "sets": [
    { "exercise": "název cviku", "weight_kg": 60, "reps": 10, "is_warmup": false }
  ]
}

Pravidla:
- Každý řádek série (např. "1 | 60 kg × 10") převeď na jeden objekt v "sets".
- Zápis typu "3×10 60kg" rozbal na 3 objekty v "sets".
- Pokud je váha v lb/lbs, přepočítej na kg (× 0.4536, zaokrouhli na 0.5).
- U cviků s vlastní váhou bez zátěže (např. kliky, shyby, BW) dej weight_kg: 0.
- Série označená "W" nebo "Warmup" má is_warmup: true.
- Nepřidávej žádný text mimo JSON.`;

    parts.push({ text: prompt });

    const cached = localStorage.getItem(MODEL_CACHE_KEY);
    let candidates = [];

    if (cached) {
      candidates = [cached];
    } else {
      setStatus('Hledám dostupné Gemini modely…');
      candidates = await discoverFlashModels(apiKey);
    }

    if (!candidates.length) {
      throw new Error('Pro tento API klíč nebyl nalezen žádný dostupný Flash model.');
    }

    let lastError = 'Na screenshotu se nepodařilo najít žádné série cviků.';

    const tryList = async (list) => {
      const subset = list.slice(0, 4);
      for (let i = 0; i < subset.length; i++) {
        const model = subset[i];
        const started = Date.now();
        const label = `Čtu přes ${model} (${i + 1}/${subset.length})`;
        setStatus(`${label}… 0 s`);
        const tick = setInterval(() => {
          const sec = Math.floor((Date.now() - started) / 1000);
          setStatus(`${label}… ${sec} s`);
        }, 1000);

        try {
          const res = await callGenerateContent(apiKey, model, parts);
          clearInterval(tick);

          if (!res.ok) {
            const msg = res.json?.error?.message || `Chyba API (${res.status})`;
            lastError = `${model}: ${msg}`;
            console.warn('[WorkoutOCR]', lastError);
            if (res.status === 401 || res.status === 403) {
              throw new Error(lastError);
            }
            continue;
          }

          const rawParsed = extractJsonFromResponse(res.json);
          const normalized = normalizeParsedWorkout(rawParsed);

          if (normalized && normalized.sets.length > 0) {
            localStorage.setItem(MODEL_CACHE_KEY, model);
            return normalized;
          }

          console.warn(`[WorkoutOCR] ${model} vrátil prázdné série:`, rawParsed, res.json);
          lastError = 'Na screenshotu se nepodařilo najít žádné série cviků.';
        } catch (err) {
          clearInterval(tick);
          lastError = `${model}: ${err.message}`;
          console.warn('[WorkoutOCR]', lastError);
          if (/401|403|API key/i.test(err.message)) {
            throw new Error(lastError);
          }
        }
      }
      return null;
    };

    let parsed = await tryList(candidates);

    // Pokud uložený model nenašel série nebo selhal, zkusí ostatní dostupné modely
    if (!parsed && cached) {
      localStorage.removeItem(MODEL_CACHE_KEY);
      setStatus('Zkouším přesnější Gemini model…');
      const fresh = (await discoverFlashModels(apiKey)).filter((m) => m !== cached);
      if (fresh.length) {
        parsed = await tryList(fresh);
      }
    }

    if (!parsed) {
      throw new Error(lastError);
    }

    return parsed;
  }

  function setInputVal(input, value) {
    if (!input || value == null) return;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fillWorkoutForm(parsed) {
    const nameEl = document.getElementById('wo-name');
    const dateEl = document.getElementById('wo-date');
    const durEl = document.getElementById('wo-duration');
    const container = document.getElementById('wo-sets-container');
    const addBtn = document.getElementById('wo-add-set-btn');

    if (parsed.name && nameEl) setInputVal(nameEl, parsed.name);
    if (parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) && dateEl) {
      setInputVal(dateEl, parsed.date);
    }
    if (parsed.duration_min && Number(parsed.duration_min) > 0 && durEl) {
      setInputVal(durEl, Math.round(Number(parsed.duration_min)));
    }

    if (!container || !addBtn) return;

    container.innerHTML = '';
    parsed.sets.forEach(() => addBtn.click());

    const rows = Array.from(container.children);
    parsed.sets.forEach((s, idx) => {
      const row = rows[idx];
      if (!row) return;

      const textInput = row.querySelector('input[type="text"], input:not([type])');
      const numInputs = row.querySelectorAll('input[type="number"]');
      const checkInput = row.querySelector('input[type="checkbox"]');

      if (textInput) setInputVal(textInput, s.exercise || '');
      if (numInputs[0]) {
        numInputs[0].step = 'any';
        setInputVal(numInputs[0], s.weight_kg ?? 0);
      }
      if (numInputs[1]) {
        setInputVal(numInputs[1], s.reps ?? 0);
      }
      if (checkInput) {
        checkInput.checked = Boolean(s.is_warmup);
        checkInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }

  async function handleFiles(files) {
    if (isBusy) return;
    const imgs = Array.from(files || []).filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;

    isBusy = true;
    try {
      const parsed = await parseScreenshotsWithGemini(imgs);
      fillWorkoutForm(parsed);

      const workingCount = parsed.sets.filter((s) => !s.is_warmup).length;
      setStatus(
        `Načteno ${parsed.sets.length} sérií (${workingCount} pracovních). Zkontroluj dole a klikni na „Uložit trénink“.`
      );
      window.appShowToast?.(`Vyplněno ${parsed.sets.length} sérií ze screenshotu.`);
    } catch (err) {
      setStatus(`Chyba: ${err.message}`, true);
      window.appShowError?.(`Import screenshotu: ${err.message}`);
    } finally {
      isBusy = false;
      if (el.fileInput) el.fileInput.value = '';
    }
  }

  function init() {
    if (initialized) return;
    cacheElements();
    if (!el.card) return;
    initialized = true;

    const savedKey = getApiKey();
    if (el.keyInput && savedKey) el.keyInput.value = savedKey;
    if (!savedKey && el.keyBox) el.keyBox.classList.remove('hidden');

    el.keyToggle?.addEventListener('click', () => {
      el.keyBox?.classList.toggle('hidden');
    });

    el.keySave?.addEventListener('click', () => {
      const val = (el.keyInput?.value || '').trim();
      localStorage.removeItem(MODEL_CACHE_KEY);
      if (!val) {
        localStorage.removeItem(API_KEY_STORAGE);
        window.appShowToast?.('API klíč odstraněn.');
        return;
      }
      localStorage.setItem(API_KEY_STORAGE, val);
      el.keyBox?.classList.add('hidden');
      setStatus('');
      window.appShowToast?.('Gemini API klíč uložen lokálně.');
    });

    el.fileInput?.addEventListener('change', (e) => {
      handleFiles(e.target.files);
    });

    document.addEventListener('paste', (e) => {
      const woPanel = document.getElementById('module-workouts');
      if (!woPanel || woPanel.classList.contains('hidden')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const files = [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        handleFiles(files);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();