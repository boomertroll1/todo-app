window.ChessTrainingModule = (() => {
  let db = null;
  let user = null;
  let initialized = false;
  let selectedDow = getTodayDow();
  let todaySession = null;
  let todayLogs = [];

  let timerSec = 45 * 60;
  let timerTargetMin = 45;
  let timerRunning = false;
  let timerInterval = null;

  const WEEKLY_PLAN = {
    1: {
      label: 'Po',
      name: 'Pondělí · Výpočet & Rapid',
      goal: 'Přesný výpočet variant bez tipování a kontrola hrozeb soupeře (50 min)',
      tasks: [
        '15 min taktické úlohy (6–8 těžších, netahej bez celého propočtu)',
        '1× soustředěná partie Rapid 15+10 (Focus Mode, skrytý rating)',
        'Analýza partie nejdřív bez motoru (najít 2 zlomové momenty)',
      ],
    },
    2: {
      label: 'Út',
      name: 'Úterý · Koncovky & Technika',
      goal: 'Automatizace techniky v koncovkách (45 min)',
      tasks: [
        '20 min studium týdenního tématu koncovek + přehrání proti motoru',
        '1× partie Rapid 10+5',
        'Krátká kontrola závěru partie a zápis do Analytiky',
      ],
    },
    3: {
      label: 'St',
      name: 'Středa · Hluboký propočet',
      goal: 'Propočet delších variant ve střední hře (50 min)',
      tasks: [
        '15 min taktika (varianty 3–5 tahů dopředu)',
        '1× soustředěná partie Rapid 15+10',
        'Analýza bez motoru + porovnání se Stockfishem',
      ],
    },
    4: {
      label: 'Čt',
      name: 'Čtvrtek · Lepení děr v zahájení',
      goal: 'Bez hraní — cílená oprava 1–2 problematických variant (20 min)',
      tasks: [
        'Projít zahájení z posledních partií, kde jsi ztratil nit',
        'Přidat max. 3–4 konkrétní tahy do poznámek / repertoáru',
      ],
    },
    5: {
      label: 'Pá',
      name: 'Pátek · Praktická aplikace',
      goal: 'Dvě ostré partie pod časovým tlakem se Stop-Lossem (50 min)',
      tasks: [
        '2× partie Rapid 10+5 (Stop-Loss po 2 prohrách v řadě)',
        'Zapsat obě partie a hlavní příčiny chyb do Šachové analytiky',
      ],
    },
    6: {
      label: 'So',
      name: 'Sobota · Strategické plány',
      goal: 'Pochopení střední hry tvého repertoáru (60 min)',
      tasks: [
        '25 min rozbor 1 vzorové partie z tvého zahájení (hádání tahů)',
        '1× partie Rapid 15+10',
        'Analýza bez motoru + zápis do Analytiky',
      ],
    },
    7: {
      label: 'Ne',
      name: 'Neděle · Týdenní audit',
      goal: 'Systémová optimalizace největší slabiny (20 min)',
      tasks: [
        'Otevřít Šachovou analytiku a projít graf slabin za posledních 20 partií',
        'Projít uložené screenshoty hrubek a vybrat 1 prioritu na další týden',
      ],
    },
  };

  const el = {};

  function cacheElements() {
    el.stoplossBar = document.getElementById('chess-stoploss-bar');
    el.stoplossText = document.getElementById('chess-stoploss-text');
    el.stoplossBadge = document.getElementById('chess-stoploss-badge');
    el.todayTitle = document.getElementById('chess-today-title');
    el.todayGoal = document.getElementById('chess-today-goal');
    el.daySelector = document.getElementById('chess-day-selector');
    el.progressFill = document.getElementById('chess-today-progress-fill');
    el.checklist = document.getElementById('chess-today-checklist');
    el.timerDisplay = document.getElementById('chess-timer-display');
    el.timerStart = document.getElementById('chess-timer-start');
    el.timerReset = document.getElementById('chess-timer-reset');
    el.timerPresets = document.querySelectorAll('.chess-timer-preset');
  }

  function getTodayDow() {
    const d = new Date().getDay();
    return d === 0 ? 7 : d;
  }

  function todayStr() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function escapeHtml(text) {
    const d = document.createElement('div');
    d.textContent = text;
    return d.innerHTML;
  }

  async function loadData() {
    if (!db || !user) return;
    const today = todayStr();

    const [sessRes, logsRes] = await Promise.all([
      db.from('chess_sessions').select('*').eq('session_date', today).maybeSingle(),
      db.from('chess_logs').select('result, created_at').eq('played_at', today).order('created_at', { ascending: true }),
    ]);

    if (sessRes.error) window.appShowError?.(`Šachy trénink: ${sessRes.error.message}`);
    if (logsRes.error) window.appShowError?.(`Stop-Loss: ${logsRes.error.message}`);

    todaySession = sessRes.data || null;
    todayLogs = logsRes.data || [];
    render();
  }

  function computeLossStreak(logs) {
    let streak = 0;
    for (let i = logs.length - 1; i >= 0; i--) {
      if (logs[i].result === 'L') streak++;
      else break;
    }
    return streak;
  }

  function renderStopLoss() {
    if (!el.stoplossBar) return;
    const streak = computeLossStreak(todayLogs);
    const hitLimit = streak >= 2;

    el.stoplossBar.classList.toggle('chess-stoploss-alert', hitLimit);
    el.stoplossBadge.textContent = `${streak} / 2 prohry v řadě`;
    el.stoplossBadge.className = `badge mono ${hitLimit ? 'badge-overdue' : streak === 1 ? 'badge-medium' : 'badge-low'}`;
    el.stoplossText.textContent = hitLimit
      ? 'STOP-LOSS AKTIVNÍ: Pro dnešek zavři Rapid. Přepni na analýzu bez motoru nebo koncovky.'
      : `Dnes zalogováno ${todayLogs.length} partií. Po 2 prohrách v řadě se Rapid vypíná.`;
  }

  function render() {
    if (!el.checklist) return;
    renderStopLoss();

    const todayDow = getTodayDow();
    el.daySelector.innerHTML = Object.entries(WEEKLY_PLAN)
      .map(
        ([dow, info]) =>
          `<button type="button" class="chip ${Number(dow) === selectedDow ? 'active' : ''}" data-cdow="${dow}">${info.label}${Number(dow) === todayDow ? '•' : ''}</button>`
      )
      .join('');

    const plan = WEEKLY_PLAN[selectedDow];
    const isToday = selectedDow === todayDow;
    el.todayTitle.textContent = plan.name + (isToday ? ' (Dnes)' : ' (Náhled)');
    el.todayGoal.textContent = plan.goal;

    const checkedArr = isToday && Array.isArray(todaySession?.checked_tasks) ? todaySession.checked_tasks : [];
    const doneCount = plan.tasks.filter((_, idx) => checkedArr.includes(idx)).length;
    const pct = Math.round((doneCount / plan.tasks.length) * 100);
    el.progressFill.style.width = `${isToday ? pct : 0}%`;

    el.checklist.innerHTML = plan.tasks
      .map((txt, idx) => {
        const checked = isToday && checkedArr.includes(idx);
        return `
          <label class="reminder-row ${checked ? 'done' : ''}" style="cursor:${isToday ? 'pointer' : 'default'};">
            <input type="checkbox" class="todo-checkbox chess-task-cb" data-ctask="${idx}" ${checked ? 'checked' : ''} ${isToday ? '' : 'disabled'}>
            <span class="reminder-row-title">${escapeHtml(txt)}</span>
          </label>
        `;
      })
      .join('');
  }

  async function toggleTask(idx, isChecked) {
    if (!db || !user || selectedDow !== getTodayDow()) return;
    const plan = WEEKLY_PLAN[selectedDow];
    const current = new Set(Array.isArray(todaySession?.checked_tasks) ? todaySession.checked_tasks : []);
    if (isChecked) current.add(idx);
    else current.delete(idx);

    const nextArr = Array.from(current).sort((a, b) => a - b);
    const completed = nextArr.length >= plan.tasks.length;

    const payload = {
      user_id: user.id,
      session_date: todayStr(),
      day_of_week: selectedDow,
      checked_tasks: nextArr,
      completed,
    };

    const { data, error } = await db
      .from('chess_sessions')
      .upsert(payload, { onConflict: 'user_id,session_date' })
      .select()
      .single();

    if (error) {
      window.appShowError?.(`Chyba ukládání tréninku: ${error.message}`);
      return;
    }

    todaySession = data;
    render();
    if (completed) window.appShowToast?.('Dnešní šachový blok splněn!');
  }

  function updateTimerDisplay() {
    if (!el.timerDisplay) return;
    const m = String(Math.floor(timerSec / 60)).padStart(2, '0');
    const s = String(timerSec % 60).padStart(2, '0');
    el.timerDisplay.textContent = `${m}:${s}`;
    el.timerStart.textContent = timerRunning ? '⏸ Pauza' : '▶ Start';
  }

  function stopTimer() {
    timerRunning = false;
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    updateTimerDisplay();
  }

  function bindEvents() {
    if (initialized) return;
    initialized = true;

    el.daySelector?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cdow]');
      if (!btn) return;
      selectedDow = Number(btn.dataset.cdow);
      render();
    });

    el.checklist?.addEventListener('change', (e) => {
      if (!e.target.classList.contains('chess-task-cb')) return;
      toggleTask(Number(e.target.dataset.ctask), e.target.checked);
    });

    el.timerPresets?.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (timerRunning) return;
        timerTargetMin = Number(btn.dataset.cmin);
        timerSec = timerTargetMin * 60;
        el.timerPresets.forEach((b) => b.classList.toggle('active', b === btn));
        updateTimerDisplay();
      });
    });

    el.timerStart?.addEventListener('click', () => {
      if (timerRunning) {
        stopTimer();
      } else {
        if (timerSec <= 0) timerSec = timerTargetMin * 60;
        timerRunning = true;
        updateTimerDisplay();
        timerInterval = setInterval(() => {
          timerSec = Math.max(0, timerSec - 1);
          updateTimerDisplay();
          if (timerSec === 0) {
            stopTimer();
            window.appShowToast?.('Šachový blok dokončen!');
          }
        }, 1000);
      }
    });

    el.timerReset?.addEventListener('click', () => {
      stopTimer();
      timerSec = timerTargetMin * 60;
      updateTimerDisplay();
    });
  }

  return {
    init(supabaseClient, currentUser) {
      db = supabaseClient;
      user = currentUser;
      cacheElements();
      bindEvents();
      selectedDow = getTodayDow();
      updateTimerDisplay();
      loadData();
    },
    refresh() {
      loadData();
    },
    onShow() {
      loadData();
    },
    reset() {
      user = null;
      todaySession = null;
      todayLogs = [];
      stopTimer();
    },
  };
})();