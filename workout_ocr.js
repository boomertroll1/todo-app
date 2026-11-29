(() => {
  const API_KEY_STORAGE = 'lifeos_gemini_api_key';
  const MODEL_CACHE_KEY = 'lifeos_gemini_working_model';
  const DEFAULT_MODELS = ['gemini-3.0-flash', 'gemini-3.8-flash', 'gemini-flash-latest'];

  const el = {};
  let initialized = false;

  function cacheElements() {
    el.card = document.getElementById('wo-ocr-card');
    el.keyToggle = document.getElementById('wo-ocr-key-toggle');
    el.keyBox = document.getElementById('wo-ocr-key-box');
    el.keyInput = document.getElementById('wo-ocr-key-input');
    el.keySave = document.getElementById('wo-ocr-key-save');
    el.fileInput = document.getElementById('wo-ocr-file');
    el.status = document.getElementById('wo-ocr-status');
    el.preview = document.getElementById('wo-ocr-preview');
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

  function compressToBase64Jpeg(file, maxSide = 1600, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Nepodařilo se načíst obrázek.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Neplatný obrázek.'));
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
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
      );
      if (!res.ok) return [];
      const data = await res.json();
      return (data.models || [])
        .filter(
          (m) =>
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes('generateContent') &&
            /gemini.*flash/i.test(m.name) &&
            !/(tts|audio|image|embedding|aqa)/i.test(m.name)
        )
        .map((m) => m.name.replace(/^models\//, ''))
        .sort()
        .reverse();
    } catch (_) {
      return [];
    }
  }

  async function callGenerateContent(apiKey, model, parts) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      }
    );
    const json = await res.json();
    return { ok: res.ok, status: res.status, json };
  }

  async function parseScreenshotsWithGemini(files) {
    const apiKey = getApiKey();
    if (!apiKey) {
      el.keyBox?.classList.remove('hidden');
      throw new Error('Nejdřív zadej svůj Gemini API klíč (tlačítko 🔑 Klíč).');
    }

    const imageList = Array.from(files).slice(0, 4);
    const parts = [];

    for (const file of imageList) {
      const b64 = await compressToBase64Jpeg(file);
      parts.push({
        inline_data: {
          mime_type: 'image/jpeg',
          data: b64,
        },
      });
    }

    const prompt = `Jsi přesný OCR extraktor dat z fitness aplikací.
Z přiložených screenshotů jednoho tréninku vyčti všechny cviky a jejich série.
Pokud je screenshotů více a překrývají se, duplicitní série odstraň a každou sérii uveď jen jednou ve správném pořadí.

Vrať POUZE čistý validní JSON přesně v tomto formátu:
{
  "name": "název tréninku (např. Push, Pull, Legs nebo název ze screenshotu; pokud není vidět, odhadni Push/Pull/Legs podle cviků)",
  "date": "YYYY-MM-DD pokud je na screenshotu čitelné datum, jinak null",
  "duration_min": číslo v minutách pokud je vidět délka tréninku, jinak null,
  "sets": [
    {
      "exercise": "název cviku",
      "weight_kg": číslo v kg (desetinnou čárku převeď na tečku; u vlastní váhy bez zátěže dej 0),
      "reps": celé číslo opakování,
      "is_warmup": true pokud je série označená jako zahřívací (W / Warmup / Rozcvičení), jinak false
    }
  ]
}

Pravidla:
- Pokud je u série zapsáno např. "3x10 60kg", rozbal ji na 3 samostatné objekty v poli "sets".
- Pokud je váha v librách (lb/lbs), přepočítej ji na kg (× 0.4536, zaokrouhli na 0.5).
- Nepřidávej žádný text mimo JSON.`;

    parts.push({ text: prompt });

    const cached = localStorage.getItem(MODEL_CACHE_KEY);
    const candidates = [...new Set([cached, ...DEFAULT_MODELS].filter(Boolean))];
    let lastError = 'Nepodařilo se najít dostupný Gemini model.';
    let responseJson = null;

    const tryModels = async (list) => {
      for (const model of list) {
        const res = await callGenerateContent(apiKey, model, parts);
        if (res.ok) {
          localStorage.setItem(MODEL_CACHE_KEY, model);
          return res.json;
        }
        const msg = res.json?.error?.message || `Chyba API (${res.status})`;
        lastError = msg;
        // Pokud je problém v klíči nebo kvótě, další modely nezkoušíme
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          throw new Error(msg);
        }
      }
      return null;
    };

    responseJson = await tryModels(candidates);

    // Když ani jeden z výchozích modelů neprošel, zeptáme se přímo API na aktuální seznam modelů
    if (!responseJson) {
      const discovered = (await discoverFlashModels(apiKey)).filter((m) => !candidates.includes(m));
      if (discovered.length) {
        responseJson = await tryModels(discovered);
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
    const imgs = Array.from(files || []).filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;

    setStatus(`Čtu ${imgs.length} ${imgs.length === 1 ? 'screenshot' : 'screenshoty'} přes AI…`);
    if (el.preview) el.preview.innerHTML = '';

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