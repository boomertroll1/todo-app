(() => {
  const CONST_STORAGE_KEY = 'lifeos_calc_last_const';
  const el = {};
  let lastResultValue = null;
  let initialized = false;

  function ensurePanelInDom() {
    const todosModule = document.getElementById('module-todos');
    if (!todosModule) return null;

    let panel = document.getElementById('todos-panel-calc');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'todos-panel-calc';
      panel.className = 'stack hidden';
      panel.innerHTML = `
        <div id="calc-kpi-grid" class="kpi-grid"></div>
        <section class="card stack-sm">
          <div class="card-header-row">
            <div>
              <h2>Průměr & Násobení konstantou</h2>
              <span id="calc-parsed-hint" class="muted">Zadej čísla oddělená mezerou, středníkem nebo novým řádkem</span>
            </div>
            <div class="header-actions">
              <button type="button" id="calc-copy-btn" class="btn btn-primary" disabled>Kopírovat výsledek</button>
              <button type="button" id="calc-clear-btn" class="btn btn-ghost">Vymazat</button>
            </div>
          </div>

          <label class="field">
            <span>Hodnoty (čísla)</span>
            <textarea id="calc-values-input" rows="5" placeholder="Např.&#10;82,4&#10;82,1&#10;81,9&#10;nebo: 10 20 30 40" style="width:100%; resize:vertical; font-family:var(--font-mono, monospace); padding:10px; border-radius:10px; background:rgba(7,9,15,0.65); color:inherit; border:1px solid rgba(148,163,184,0.25);"></textarea>
          </label>

          <label class="field">
            <span>Konstanta (k)</span>
            <input id="calc-const-input" type="text" inputmode="decimal" value="1" placeholder="Např. 1,25 nebo 300">
          </label>
        </section>
      `;
      todosModule.appendChild(panel);
    } else if (panel.parentElement !== todosModule) {
      // Kdyby byl panel omylem vložený uvnitř jiného (skrytého) podpanelu, přesune ho na správnou úroveň
      todosModule.appendChild(panel);
    }

    return panel;
  }

  function cacheElements() {
    el.panel = ensurePanelInDom();
    el.values = document.getElementById('calc-values-input');
    el.constant = document.getElementById('calc-const-input');
    el.kpiGrid = document.getElementById('calc-kpi-grid');
    el.copyBtn = document.getElementById('calc-copy-btn');
    el.clearBtn = document.getElementById('calc-clear-btn');
    el.parsedHint = document.getElementById('calc-parsed-hint');
  }

  function parseNumberList(raw) {
    if (!raw || !raw.trim()) return [];
    const tokens = raw
      .trim()
      .split(/[\s;]+|,\s+/)
      .flatMap((t) => {
        const commas = (t.match(/,/g) || []).length;
        return commas > 1 ? t.split(',') : [t];
      })
      .map((t) => t.replace(',', '.').trim())
      .filter(Boolean);

    return tokens.map(Number).filter((n) => !Number.isNaN(n) && Number.isFinite(n));
  }

  function parseConstant(raw) {
    if (raw == null || !String(raw).trim()) return 1;
    const n = Number(String(raw).trim().replace(',', '.'));
    return Number.isNaN(n) || !Number.isFinite(n) ? null : n;
  }

  function fmt(n, maxDec = 4) {
    if (n == null || Number.isNaN(n)) return '—';
    return Number(n.toFixed(maxDec)).toLocaleString('cs-CZ', {
      maximumFractionDigits: maxDec,
    });
  }

  function render() {
    if (!el.kpiGrid) return;

    const nums = parseNumberList(el.values?.value || '');
    const k = parseConstant(el.constant?.value);

    const n = nums.length;
    const sum = n ? nums.reduce((a, b) => a + b, 0) : null;
    const avg = n ? sum / n : null;
    const multiplied = avg != null && k != null ? avg * k : null;
    const sumMultiplied = sum != null && k != null ? sum * k : null;
    const min = n ? Math.min(...nums) : null;
    const max = n ? Math.max(...nums) : null;
    const std =
      n >= 2
        ? Math.sqrt(nums.reduce((acc, x) => acc + Math.pow(x - avg, 2), 0) / n)
        : null;

    lastResultValue = multiplied;
    if (el.copyBtn) el.copyBtn.disabled = multiplied == null;

    if (el.parsedHint) {
      el.parsedHint.textContent = n
        ? `Načteno ${n} ${n === 1 ? 'číslo' : n < 5 ? 'čísla' : 'čísel'}`
        : 'Zadej čísla oddělená mezerou, středníkem nebo novým řádkem';
    }

    el.kpiGrid.innerHTML = [
      `<div class="kpi-card kpi-glow">
        <span class="kpi-label">Průměr × Konstanta</span>
        <span class="kpi-value kpi-accent mono">${fmt(multiplied, 4)}</span>
        <span class="kpi-sub">${k != null ? `Průměr × ${fmt(k, 4)}` : 'Neplatná konstanta'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Průměr (x̄)</span>
        <span class="kpi-value mono">${fmt(avg, 4)}</span>
        <span class="kpi-sub">${n ? `Z ${n} hodnot` : 'Čekám na čísla'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Součet (Σ)</span>
        <span class="kpi-value mono">${fmt(sum, 4)}</span>
        <span class="kpi-sub">${sumMultiplied != null ? `Σ × k = ${fmt(sumMultiplied, 4)}` : '—'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Rozpětí & σ</span>
        <span class="kpi-value mono">${std != null ? `±${fmt(std, 3)}` : '—'}</span>
        <span class="kpi-sub">${min != null ? `Min ${fmt(min, 3)} · Max ${fmt(max, 3)}` : 'Potřeba 2+ hodnoty'}</span>
      </div>`,
    ].join('');
  }

  function bindTabSwitching() {
    const todosModule = document.getElementById('module-todos');
    if (!todosModule) return;

    todosModule.addEventListener('click', (e) => {
      const btn = e.target.closest('.todos-subtab');
      if (!btn) return;
      const tab = btn.dataset.todosTab;

      // Spustí se až po handleru v app.js, takže ho nic zpětně neschová
      setTimeout(() => {
        const allPanels = todosModule.querySelectorAll(':scope > [id^="todos-panel-"]');
        const allBtns = todosModule.querySelectorAll('.todos-subtab');

        if (tab === 'calc') {
          allBtns.forEach((b) => b.classList.toggle('active', b === btn));
          allPanels.forEach((p) => p.classList.toggle('hidden', p.id !== 'todos-panel-calc'));
          render();
        } else {
          el.panel?.classList.add('hidden');
          todosModule.querySelector('[data-todos-tab="calc"]')?.classList.remove('active');
        }
      }, 0);
    });
  }

  function init() {
    if (initialized) return;
    cacheElements();
    if (!el.panel) return;
    initialized = true;

    const savedConst = localStorage.getItem(CONST_STORAGE_KEY);
    if (el.constant && savedConst != null && savedConst !== '') {
      el.constant.value = savedConst;
    }

    el.values?.addEventListener('input', render);
    el.constant?.addEventListener('input', () => {
      localStorage.setItem(CONST_STORAGE_KEY, el.constant.value);
      render();
    });

    el.copyBtn?.addEventListener('click', async () => {
      if (lastResultValue == null) return;
      const text = String(Number(lastResultValue.toFixed(4)));
      try {
        await navigator.clipboard.writeText(text);
        window.appShowToast?.(`Zkopírováno: ${text}`);
      } catch (_) {
        window.appShowToast?.(`Výsledek: ${text}`);
      }
    });

    el.clearBtn?.addEventListener('click', () => {
      if (el.values) el.values.value = '';
      render();
      el.values?.focus();
    });

    bindTabSwitching();
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();