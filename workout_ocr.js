(() => {
  const API_KEY_STORAGE = 'lifeos_gemini_api_key';
  const MODEL_CACHE_KEY = 'lifeos_gemini_working_model_v3';
  const REQUEST_TIMEOUT_MS = 25000;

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

  function compressToBase64Jpeg(file, maxSide = 900, quality = 0.68) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Nepodařilo se načíst obrázek.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Nepodporovaný formát obrázku.'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.round((height * maxSide) / width);
              width = maxSide;
            } else {
              width = Math.round((width * maxSide) / height);
              height = maxSide;
            }
          }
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

    // Upřednostní rychlé Flash-Lite modely pro OCR, pak klasický Flash
    models.sort((a, b) => {
      const score = (name) => {
        let s = 0;
        if (/lite/i.test(name)) s += 50;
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
      maxOutputTokens: 2048,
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
    // Gemini 3.x používá thinkingLevel, starší thinkingBudget; pokud ani jedno nezná, pošle bez něj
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

  async function parseScreenshotsWithGemini(files) {
    const apiKey = getApiKey();
    if (!apiKey) {
      el.keyBox?.classList.remove('hidden');
      throw new Error('Nejdřív zadej svůj Gemini API klíč (tlačítko 🔑 Klíč).');
    }

    const imageList = Array.from(files).slice(0, 4);
    const parts = [];

    for (let i = 0; i < imageList.length; i++) {
      setStatus(`Zmenšuji fotku ${i + 1}/${imageList.length}…`);
      const b64 = await compressToBase64Jpeg(imageList[i]);
      parts.push({
        inline_data: {
          mime_type: 'image/jpeg',
          data: b64,
        },
      });
    }

    const prompt = `Vyčti ze screenshotů tréninku všechny cviky a série. Duplicity z překryvu odstraň.
Vrať POUZE validní JSON:
{"name":"Push/Pull/Legs nebo název","date":"YYYY-MM-DD nebo null","duration_min":číslo nebo null,"sets":[{"exercise":"název","weight_kg":číslo,"reps":číslo,"is_warmup":false}]}
Pravidla: "3x10 60kg" rozbal na 3 objekty; lb přepočítej na kg (×0.4536); vlastní váha = 0; bez textu mimo JSON.`;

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

    let responseJson = null;
    let lastError = 'Nepodařilo se zpracovat screenshot.';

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

          if (res.ok) {
            localStorage.setItem(MODEL_CACHE_KEY, model);
            return res.json;
          }
          const msg = res.json?.error?.message || `Chyba API (${res.status})`;
          lastError = `${model}: ${msg}`;
          console.warn('[WorkoutOCR]', lastError);
          if (res.status === 401 || res.status === 403) {
            throw new Error(lastError);
          }
        } catch (err) {
          clearInterval(tick);
          lastError = `${model}: ${err.message}`;
          console.warn('[WorkoutOCR]', lastError);
          if (/401|403|API key/i.test(err.message)) {
            throw new Error(lastError);
          }
          // Při timeoutu nebo chybě modelu pokračuje na další model v seznamu
        }
      }
      return null;
    };

    responseJson = await tryList(candidates);

    if (!responseJson && cached) {
      localStorage.removeItem(MODEL_CACHE_KEY);
      setStatus('Uložený model neodpověděl, zkouším další…');
      const fresh = (await discoverFlashModels(apiKey)).filter((m) => m !== cached);
      if (fresh.length) {
        responseJson = await tryList(fresh);
      }
    }

    if (!responseJson) {
      throw new Error(lastError);
    }

    const rawText = responseJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);

    if (!parsed || !Array.isArray(parsed.sets) || !parsed.sets.length) {
      throw new Error('Na screenshotu se nepodařilo najít žádné série cviků.');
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