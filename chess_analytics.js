window.ChessAnalyticsModule = (() => {
  let db = null;
  let user = null;
  let logs = [];
  let activeFilter = 'all';
  let draftImageData = null;
  let initialized = false;
  let eloChart = null;
  let errChart = null;

  const TARGET_ELO = 2000;
  const ERR_LABELS = {
    zadna: 'Bez hrubky',
    taktika: 'Taktika',
    plan: 'Špatný plán',
    koncovka: 'Koncovka',
    casovka: 'Časovka / Zbrklost',
  };

  const el = {};

  function cacheElements() {
    el.panel = document.getElementById('todos-panel-chess-stats');
    el.kpiGrid = document.getElementById('chess-kpi-grid');
    el.form = document.getElementById('chess-log-form');
    el.date = document.getElementById('chess-log-date');
    el.result = document.getElementById('chess-log-result');
    el.elo = document.getElementById('chess-log-elo');
    el.error = document.getElementById('chess-log-error');
    el.opening = document.getElementById('chess-log-opening');
    el.acc = document.getElementById('chess-log-acc');
    el.note = document.getElementById('chess-log-note');
    el.photoInput = document.getElementById('chess-photo-input');
    el.photoPreview = document.getElementById('chess-photo-preview');
    el.ocrBtn = document.getElementById('chess-ocr-btn');
    el.ocrStatus = document.getElementById('chess-ocr-status');
    el.logsList = document.getElementById('chess-logs-list');
    el.filterBtns = document.querySelectorAll('.chess-err-filter');
    el.eloCanvas = document.getElementById('chess-elo-chart');
    el.errCanvas = document.getElementById('chess-errors-chart');
  }

  function todayStr() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function escapeHtml(text) {
    const d = document.createElement('div');
    d.textContent = text || '';
    return d.innerHTML;
  }

  async function loadLogs() {
    if (!db || !user) return;
    const { data, error } = await db
      .from('chess_logs')
      .select('*')
      .order('played_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(300);

    if (error) {
      window.appShowError?.(`Šachy analytika: ${error.message}`);
      return;
    }
    logs = data || [];
    renderAll();
  }

  function renderPreview() {
    if (!el.photoPreview) return;
    el.ocrBtn?.classList.toggle('hidden', !draftImageData);
    if (!draftImageData) {
      el.photoPreview.innerHTML = '';
      return;
    }
    el.photoPreview.innerHTML = `
      <div class="att-draft-item">
        <img src="${draftImageData}" alt="Náhled pozice" class="att-draft-img" id="chess-draft-img">
        <button type="button" class="att-draft-del" id="chess-draft-del" title="Odebrat">✕</button>
      </div>
    `;
  }

  async function attachFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      draftImageData = await window.appCompressImage(file, 1100, 0.76);
      renderPreview();
      window.appShowToast?.('Screenshot přiložen.');
    } catch (err) {
      window.appShowError?.(`Chyba obrázku: ${err.message}`);
    }
  }

  async function parseGameReviewWithGemini() {
    const apiKey = (localStorage.getItem('lifeos_gemini_api_key') || '').trim();
    if (!apiKey) {
      window.appShowError?.('Nejdřív ulož Gemini API klíč v záložce Tréninky (🔑 Klíč).');
      return;
    }
    if (!draftImageData) return;

    const model = localStorage.getItem('lifeos_gemini_working_model_v3') || 'gemini-2.5-flash';
    el.ocrBtn.disabled = true;
    el.ocrStatus.textContent = `Čtu Game Review přes ${model}…`;

    try {
      const b64 = draftImageData.split(',')[1];
      const prompt = `Vyčti ze screenshotu Chess.com Game Review údaje pro mě (hráče). Vrať POUZE validní JSON:
{"result":"W nebo D nebo L","elo_after":číslo nebo null,"accuracy":číslo nebo null,"opening":"název zahájení nebo null"}`;

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ inline_data: { mime_type: 'image/jpeg', data: b64 } }, { text: prompt }] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          }),
        }
      );

      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || `API ${res.status}`);

      const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = JSON.parse(raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());

      if (['W', 'D', 'L'].includes(parsed.result)) el.result.value = parsed.result;
      if (parsed.elo_after) el.elo.value = Math.round(Number(parsed.elo_after));
      if (parsed.accuracy != null) el.acc.value = Number(parsed.accuracy);
      if (parsed.opening) el.opening.value = parsed.opening;

      el.ocrStatus.textContent = 'Vyplněno z Game Review. Vyber kategorii chyby a ulož.';
      window.appShowToast?.('Údaje z Game Review načteny.');
    } catch (err) {
      el.ocrStatus.textContent = `Chyba OCR: ${err.message}`;
      window.appShowError?.(`Chess OCR: ${err.message}`);
    } finally {
      el.ocrBtn.disabled = false;
    }
  }

  function renderKpis() {
    if (!el.kpiGrid) return;
    const withElo = logs.filter((l) => l.elo_after != null);
    const currentElo = withElo.length ? withElo[0].elo_after : null;
    const toTarget = currentElo != null ? Math.max(0, TARGET_ELO - currentElo) : null;

    const recent20 = logs.slice(0, 20);
    const wins = recent20.filter((l) => l.result === 'W').length;
    const winrate = recent20.length ? Math.round((wins / recent20.length) * 100) : 0;

    const errCounts = {};
    logs
      .filter((l) => l.error_category && l.error_category !== 'zadna')
      .slice(0, 20)
      .forEach((l) => {
        errCounts[l.error_category] = (errCounts[l.error_category] || 0) + 1;
      });
    const topErr = Object.entries(errCounts).sort((a, b) => b[1] - a[1])[0];

    el.kpiGrid.innerHTML = [
      `<div class="kpi-card kpi-glow"><span class="kpi-label">Aktuální Elo</span><span class="kpi-value kpi-accent mono">${currentElo ?? '—'}</span><span class="kpi-sub">${withElo.length} záznamů</span></div>`,
      `<div class="kpi-card"><span class="kpi-label">Zbývá do 2000</span><span class="kpi-value mono">${toTarget != null ? `+${toTarget}` : '—'}</span><span class="kpi-sub">Cíl: Chess.com Rapid</span></div>`,
      `<div class="kpi-card"><span class="kpi-label">Winrate (posl. 20)</span><span class="kpi-value ${winrate >= 55 ? 'kpi-good' : ''} mono">${winrate}%</span><span class="kpi-sub">${wins}W / ${recent20.length} partií</span></div>`,
      `<div class="kpi-card"><span class="kpi-label">Hlavní slabina</span><span class="kpi-value kpi-warn">${topErr ? ERR_LABELS[topErr[0]] : '—'}</span><span class="kpi-sub">${topErr ? `${topErr[1]}× v posl. 20 chybách` : 'Zatím málo dat'}</span></div>`,
    ].join('');
  }

  function renderCharts() {
    if (!window.Chart || !el.eloCanvas || !el.errCanvas) return;

    const chronoElo = logs.filter((l) => l.elo_after != null).slice(0, 40).reverse();
    if (eloChart) eloChart.destroy();
    eloChart = new Chart(el.eloCanvas, {
      type: 'line',
      data: {
        labels: chronoElo.map((l) => l.played_at.slice(5)),
        datasets: [
          {
            label: 'Elo',
            data: chronoElo.map((l) => l.elo_after),
            borderColor: '#00f0ff',
            backgroundColor: 'rgba(0, 240, 255, 0.12)',
            fill: true,
            tension: 0.25,
          },
          {
            label: 'Cíl 2000',
            data: chronoElo.map(() => TARGET_ELO),
            borderColor: '#10b981',
            borderDash: [6, 6],
            pointRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: '#8b9bb4' } } },
        scales: {
          x: { ticks: { color: '#8b9bb4' }, grid: { color: 'rgba(255,255,255,0.05)' } },
          y: { ticks: { color: '#8b9bb4' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        },
      },
    });

    const cats = ['taktika', 'plan', 'koncovka', 'casovka'];
    const recentErrs = logs.filter((l) => cats.includes(l.error_category)).slice(0, 20);
    const counts = cats.map((c) => recentErrs.filter((l) => l.error_category === c).length);

    if (errChart) errChart.destroy();
    errChart = new Chart(el.errCanvas, {
      type: 'bar',
      data: {
        labels: cats.map((c) => ERR_LABELS[c]),
        datasets: [
          {
            label: 'Počet chyb',
            data: counts,
            backgroundColor: ['#ff4757', '#f59e0b', '#8b5cf6', '#00f0ff'],
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: '#8b9bb4' }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { stepSize: 1, color: '#8b9bb4' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        },
      },
    });
  }

  function renderList() {
    if (!el.logsList) return;
    const filtered = activeFilter === 'all' ? logs : logs.filter((l) => l.error_category === activeFilter);
    if (!filtered.length) {
      el.logsList.innerHTML = '<p class="empty-state">Zatím žádné zapsané partie v tomto filtru.</p>';
      return;
    }

    el.logsList.innerHTML = filtered
      .map((l) => {
        const resCls = l.result === 'W' ? 'badge-low' : l.result === 'L' ? 'badge-high' : 'badge-medium';
        const errBadge =
          l.error_category && l.error_category !== 'zadna'
            ? `<span class="badge badge-cardio">${ERR_LABELS[l.error_category] || l.error_category}</span>`
            : '';
        const imgHtml = l.image_data
          ? `<img src="${l.image_data}" alt="Pozice" class="todo-att-thumb chess-log-thumb" data-cl-img="${l.id}">`
          : '';

        return `
          <div class="history-row" style="cursor:default;">
            <div class="history-main">
              <div class="history-date-line">
                <span class="badge ${resCls} mono">${l.result}</span>
                <span class="mono">${l.played_at}</span>
                ${l.elo_after != null ? `<span class="badge badge-gym mono">Elo ${l.elo_after}</span>` : ''}
                ${l.accuracy != null ? `<span class="badge badge-date mono">${l.accuracy}%</span>` : ''}
                ${errBadge}
              </div>
              <div class="history-metrics">
                ${l.opening ? `<strong>${escapeHtml(l.opening)}</strong>` : ''}
                ${l.note ? `<span>${escapeHtml(l.note)}</span>` : ''}
              </div>
              ${imgHtml ? `<div class="todo-attachments">${imgHtml}</div>` : ''}
            </div>
            <button type="button" class="icon-btn delete" data-del-clog="${l.id}" title="Smazat záznam">✕</button>
          </div>
        `;
      })
      .join('');
  }

  function renderAll() {
    renderKpis();
    renderCharts();
    renderList();
  }

  function bindEvents() {
    if (initialized) return;
    initialized = true;

    el.photoInput?.addEventListener('change', (e) => {
      if (e.target.files?.[0]) attachFile(e.target.files[0]);
      el.photoInput.value = '';
    });

    el.photoPreview?.addEventListener('click', (e) => {
      if (e.target.id === 'chess-draft-del') {
        draftImageData = null;
        renderPreview();
      } else if (e.target.id === 'chess-draft-img' && draftImageData) {
        window.openPhotoLightbox?.(draftImageData, 'Náhled šachové pozice');
      }
    });

    document.addEventListener('paste', (e) => {
      if (!el.panel || el.panel.classList.contains('hidden')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            attachFile(f);
            break;
          }
        }
      }
    });

    el.ocrBtn?.addEventListener('click', parseGameReviewWithGemini);

    el.form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db || !user) return;

      const payload = {
        user_id: user.id,
        played_at: el.date.value || todayStr(),
        result: el.result.value,
        elo_after: el.elo.value ? Number(el.elo.value) : null,
        accuracy: el.acc.value ? Number(el.acc.value) : null,
        opening: el.opening.value.trim() || null,
        error_category: el.error.value || 'zadna',
        note: el.note.value.trim() || null,
        image_data: draftImageData,
      };

      const { error } = await db.from('chess_logs').insert([payload]);
      if (error) {
        window.appShowError?.(`Chyba uložení partie: ${error.message}`);
        return;
      }

      el.note.value = '';
      el.acc.value = '';
      el.ocrStatus.textContent = '';
      draftImageData = null;
      renderPreview();

      window.appShowToast?.('Partie uložena do analytiky.');
      await loadLogs();
      window.ChessTrainingModule?.refresh();
    });

    el.filterBtns?.forEach((btn) => {
      btn.addEventListener('click', () => {
        activeFilter = btn.dataset.cerr;
        el.filterBtns.forEach((b) => b.classList.toggle('active', b === btn));
        renderList();
      });
    });

    el.logsList?.addEventListener('click', async (e) => {
      const img = e.target.closest('[data-cl-img]');
      if (img) {
        const log = logs.find((l) => l.id === img.dataset.clImg);
        if (log?.image_data) {
          window.openPhotoLightbox?.(log.image_data, `${log.played_at} · ${log.opening || 'Pozice'} · ${log.note || ''}`);
        }
        return;
      }

      const delBtn = e.target.closest('[data-del-clog]');
      if (delBtn) {
        if (!confirm('Smazat tento šachový záznam?')) return;
        const { error } = await db.from('chess_logs').delete().eq('id', delBtn.dataset.delClog);
        if (error) {
          window.appShowError?.(`Chyba mazání: ${error.message}`);
          return;
        }
        await loadLogs();
        window.ChessTrainingModule?.refresh();
      }
    });
  }

  return {
    init(supabaseClient, currentUser) {
      db = supabaseClient;
      user = currentUser;
      cacheElements();
      bindEvents();
      if (el.date && !el.date.value) el.date.value = todayStr();
      loadLogs();
    },
    refresh() {
      loadLogs();
    },
    onShow() {
      loadLogs();
    },
    reset() {
      user = null;
      logs = [];
      draftImageData = null;
      if (eloChart) {
        eloChart.destroy();
        eloChart = null;
      }
      if (errChart) {
        errChart.destroy();
        errChart = null;
      }
    },
  };
})();