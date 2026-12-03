window.ProgressModule = (() => {
  let db = null;
  let user = null;
  let dataCache = {
    todos: [],
    logs: [],
    workouts: [],
    sets: [],
    profile: null,
    photos: [],
    focusSkills: [],
    focusSessions: [],
    focusPlans: [],
    tutoring: [],
    cleanTrackers: [],
    cleanRelapses: [],
    reminderLogs: [],
    chessSessions: [],
    chessLogs: [],
  };
  let photoFilter = 'all';
  let achCatFilter = 'all';
  let achStatusFilter = 'all';
  let viewedPrestige = 0;
  let charts = { radar: null, xp: null };
  let initializedListeners = false;

  const QUICK_NOTE = 'Odškrtnuto';
  const TIERS = [
    { name: 'IRON', color: '#94a3b8' },
    { name: 'BRONZE', color: '#d97706' },
    { name: 'SILVER', color: '#e2e8f0' },
    { name: 'GOLD', color: '#facc15' },
    { name: 'PLATINUM', color: '#38bdf8' },
    { name: 'DIAMOND', color: '#a855f7' },
    { name: 'MASTER', color: '#ec4899' },
    { name: 'GRANDMASTER', color: '#ff4757' },
    { name: 'APEX', color: '#00f0ff' },
    { name: 'MYTHIC', color: '#10b981' },
  ];
  const DIVISIONS = ['III', 'II', 'I'];
  const PHOTO_CAT_LABEL = {
    progres: 'Progres / Forma',
    gym: 'Gym',
    jidlo: 'Jídlo',
    ostatni: 'Ostatní',
  };
  const RARITY_LABEL = {
    common: 'COMMON',
    rare: 'RARE',
    epic: 'EPIC',
    legendary: 'LEGENDARY',
    mythic: 'MYTHIC',
  };

  const el = {};

  function cacheElements() {
    el.hudBar = document.querySelector('.hud-bar');
    el.hudEmblem = document.getElementById('hud-emblem');
    el.hudLevel = document.getElementById('hud-level');
    el.hudRank = document.getElementById('hud-rank');
    el.hudNextRank = document.getElementById('hud-next-rank');
    el.hudXpText = document.getElementById('hud-xp-text');
    el.hudXpFill = document.getElementById('hud-xp-fill');
    el.hudStreak = document.getElementById('hud-streak');

    el.reminderBanner = document.getElementById('daily-reminder-banner');
    el.reminderText = document.getElementById('daily-reminder-text');

    el.rankShowcase = document.getElementById('rank-showcase');
    el.progKpiGrid = document.getElementById('prog-kpi-grid');
    el.achievementsGrid = document.getElementById('achievements-grid');
    el.achievementsCount = document.getElementById('achievements-count');
    el.achCatBtns = document.querySelectorAll('.ach-cat-chip');
    el.achStatusBtns = document.querySelectorAll('.ach-status-chip');

    el.photoForm = document.getElementById('photo-upload-form');
    el.photoFile = document.getElementById('photo-file-input');
    el.photoDate = document.getElementById('photo-date-input');
    el.photoCategory = document.getElementById('photo-category-input');
    el.photoCaption = document.getElementById('photo-caption-input');
    el.photoSubmitBtn = document.getElementById('photo-submit-btn');
    el.photoFilterBtns = document.querySelectorAll('.photo-filter-chip');
    el.photoGallery = document.getElementById('photo-gallery-grid');

    el.ranksHero = document.getElementById('ranks-hero');
    el.ranksPrestigeLabel = document.getElementById('ranks-prestige-label');
    el.ranksPrevBtn = document.getElementById('ranks-prev-prestige');
    el.ranksCurrBtn = document.getElementById('ranks-curr-prestige');
    el.ranksNextBtn = document.getElementById('ranks-next-prestige');
    el.ranksGrid = document.getElementById('ranks-catalog-grid');
  }

  function escapeHtml(text) {
    const d = document.createElement('div');
    d.textContent = text;
    return d.innerHTML;
  }

  function toDateStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseUTCDate(str) {
    const [y, m, d] = str.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }

  function formatUTCDate(ms) {
    const dt = new Date(ms);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function daysDiffUTC(dateStrA, dateStrB) {
    return Math.round((parseUTCDate(dateStrB) - parseUTCDate(dateStrA)) / 86400000);
  }

  function getISOWeekKey(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const tmp = new Date(Date.UTC(y, m - 1, d));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((tmp - yearStart) / 86400000 + 1) / 7);
    return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function xpForLevel(level) {
    return Math.round(140 * Math.pow(level, 1.22));
  }

  function totalXpForLevel(targetLevel) {
    let sum = 0;
    for (let l = 1; l < targetLevel; l++) sum += xpForLevel(l);
    return sum;
  }

  function getInfiniteRank(level) {
    const idx = Math.max(0, level - 1);
    const prestige = Math.floor(idx / 60);
    const inCycle = idx % 60;
    const tierIndex = Math.floor(inCycle / 6);
    const divIndex = Math.floor((inCycle % 6) / 2);

    const tier = TIERS[tierIndex];
    const division = DIVISIONS[divIndex];
    const prefix = prestige > 0 ? `ASCENSION ${prestige} · ` : '';
    const shortPrefix = prestige > 0 ? `P${prestige} · ` : '';

    return {
      prestige,
      tierIndex,
      divIndex,
      tierName: tier.name,
      division,
      color: tier.color,
      fullName: `${prefix}${tier.name} ${division}`,
      shortName: `${shortPrefix}${tier.name} ${division}`,
    };
  }

  function buildRankEmblemSVG(rank, size = 42) {
    const c = rank.color;
    const chevrons =
      rank.divIndex === 0
        ? `<path d="M22 36 L32 28 L42 36" fill="none" stroke="${c}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`
        : rank.divIndex === 1
        ? `<path d="M22 39 L32 31 L42 39 M22 30 L32 22 L42 30" fill="none" stroke="${c}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`
        : `<path d="M22 42 L32 34 L42 42 M22 33 L32 25 L42 33 M22 24 L32 16 L42 24" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;

    const prestigeRing =
      rank.prestige > 0
        ? `<polygon points="32,2 60,17 60,47 32,62 4,47 4,17" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.7"/>`
        : '';

    const prestigeBadge =
      rank.prestige > 0
        ? `<circle cx="52" cy="14" r="9" fill="#07090f" stroke="${c}" stroke-width="2"/><text x="52" y="17.5" text-anchor="middle" fill="#fff" font-size="8.5" font-family="JetBrains Mono, monospace" font-weight="700">P${rank.prestige}</text>`
        : '';

    return `
      <svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
        ${prestigeRing}
        <polygon points="32,6 56,19 56,45 32,58 8,45 8,19" fill="rgba(7,9,15,0.9)" stroke="${c}" stroke-width="3"/>
        <polygon points="32,12 50,22 50,42 32,52 14,42 14,22" fill="${c}" opacity="0.14"/>
        ${chevrons}
        ${prestigeBadge}
      </svg>
    `;
  }

  function buildAnimatedEmblemHTML(rank, size = 40) {
    return `
      <span class="hud-emblem-sheen">${buildRankEmblemSVG(rank, size)}</span>
      <span class="rank-sparkle sp-1"></span>
      <span class="rank-sparkle sp-2"></span>
      <span class="rank-sparkle sp-3"></span>
    `;
  }

  function getLevelInfo(totalXp) {
    let level = 1;
    let remaining = totalXp;
    let needed = xpForLevel(level);

    while (remaining >= needed) {
      remaining -= needed;
      level++;
      needed = xpForLevel(level);
    }

    const rank = getInfiniteRank(level);
    const nextRankLevel = level + (2 - ((level - 1) % 2));
    const nextRank = getInfiniteRank(nextRankLevel);
    const xpToNextRank = Math.max(0, totalXpForLevel(nextRankLevel) - totalXp);

    return {
      level,
      rank,
      nextRank,
      nextRankLevel,
      xpToNextRank,
      currentXp: remaining,
      neededXp: needed,
      pct: Math.min(100, Math.round((remaining / needed) * 100)),
      totalXp,
    };
  }

  function calcE1RM(weight, reps) {
    const w = Number(weight);
    const r = Number(reps);
    if (!w || !r) return 0;
    return r === 1 ? w : w * (1 + r / 30);
  }

  function compressImage(file, maxSize = 900, quality = 0.72) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Nepodařilo se načíst obrázek.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Neplatný formát obrázku.'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxSize || height > maxSize) {
            if (width >= height) {
              height = Math.round((height * maxSize) / width);
              width = maxSize;
            } else {
              width = Math.round((width * maxSize) / height);
              height = maxSize;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function loadAll() {
    if (!db || !user) return;

    const [
      todosRes,
      logsRes,
      woRes,
      setsRes,
      profRes,
      photosRes,
      skillsRes,
      focusRes,
      plansRes,
      tutorRes,
      cleanTRes,
      cleanRRes,
      remLogsRes,
      chessSessRes,
      chessLogsRes,
    ] = await Promise.all([
      db.from('todos').select('id, is_completed, priority, subtasks, created_at, completed_at'),
      db.from('daily_logs').select('*').order('log_date', { ascending: true }).limit(500),
      db.from('workouts').select('*').order('workout_date', { ascending: true }).limit(500),
      db.from('workout_sets').select('*').limit(10000),
      db.from('fitness_profile').select('*').eq('user_id', user.id).maybeSingle(),
      db.from('user_photos').select('*').order('photo_date', { ascending: false }).order('created_at', { ascending: false }).limit(80),
      db.from('focus_skills').select('id, milestones, is_completed, completed_at'),
      db.from('focus_sessions').select('skill_id, session_date, minutes, notes').limit(5000),
      db.from('focus_plans').select('skill_id, plan_date, target_minutes').limit(1000),
      db.from('tutoring_sessions').select('lesson_date, duration_min, is_completed').limit(1000),
      db.from('clean_trackers').select('id, start_date'),
      db.from('clean_relapses').select('tracker_id, relapse_date').limit(5000),
      db.from('daily_reminder_logs').select('reminder_id, log_date').limit(5000),
      db.from('chess_sessions').select('session_date, completed').limit(1000),
      db.from('chess_logs').select('played_at, result, elo_after').limit(1000),
    ]);

    dataCache = {
      todos: todosRes.data || [],
      logs: logsRes.data || [],
      workouts: woRes.data || [],
      sets: setsRes.data || [],
      profile: profRes.data || null,
      photos: photosRes.data || [],
      focusSkills: skillsRes.data || [],
      focusSessions: focusRes.data || [],
      focusPlans: plansRes.data || [],
      tutoring: tutorRes.data || [],
      cleanTrackers: cleanTRes.data || [],
      cleanRelapses: cleanRRes.data || [],
      reminderLogs: remLogsRes.data || [],
      chessSessions: chessSessRes.data || [],
      chessLogs: chessLogsRes.data || [],
    };

    renderAll();
  }

  let lastComputed = null;

  function computeRPG() {
    const {
      todos,
      logs,
      workouts,
      sets,
      profile,
      photos,
      focusSkills,
      focusSessions,
      focusPlans,
      tutoring,
      cleanTrackers,
      cleanRelapses,
      reminderLogs,
      chessSessions,
      chessLogs,
    } = dataCache;

    const todayStr = toDateStr(new Date());
    const daily = {};
    const ensureDay = (d) => {
      if (!d || d.length !== 10) return null;
      if (!daily[d]) {
        daily[d] = {
          todoRaw: 0,
          remindersDone: 0,
          focusMin: 0,
          focusMinBySkill: {},
          milestones: 0,
          plansDone: 0,
          workoutSets: 0,
          hasWorkout: false,
          logXp: 0,
          skillsDoneSet: new Set(),
          graduationXp: 0,
          photoXp: 0,
          tutoringMin: 0,
          cleanRaw: 0,
          chessBlockDone: false,
          chessGames: 0,
        };
      }
      return daily[d];
    };

    // 1. Jednorázové úkoly (10 XP / úkol, 2 XP / podúkol, cap 50 XP / den)
    let completedTodos = 0;
    let completedHighTodos = 0;
    let completedSubtasks = 0;

    todos.forEach((t) => {
      const dateStr = (t.completed_at || t.created_at || '').slice(0, 10);
      const bucket = ensureDay(dateStr);
      const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
      const doneSubs = subs.filter((s) => s.done).length;
      if (doneSubs > 0) {
        completedSubtasks += doneSubs;
        if (bucket) bucket.todoRaw += doneSubs * 2;
      }
      if (t.is_completed) {
        completedTodos++;
        if (t.priority === 'high') completedHighTodos++;
        if (bucket) bucket.todoRaw += 10;
      }
    });

    // 1b. Každodenní připomínky (5 XP / splněná připomínka, cap 25 XP / den)
    reminderLogs.forEach((rl) => {
      const bucket = ensureDay(rl.log_date);
      if (bucket) bucket.remindersDone++;
    });

    // 2. Denní log Tělo & Strava (cap 55 XP / den; samotný Rest day bez dat dává 0 XP)
    const targetProtein = Number(profile?.target_protein_g || 160);
    const targetSteps = Number(profile?.target_steps || 10000);
    let totalSteps = 0;
    let maxStepsDay = 0;
    let proteinHitDays = 0;
    let goodSleepDays = 0;
    let realLogDays = 0;

    logs.forEach((l) => {
      const hasAnyMetric =
        l.weight_kg != null ||
        l.kcal != null ||
        l.calories != null ||
        l.protein_g != null ||
        l.carbs_g != null ||
        l.fat_g != null ||
        l.steps != null ||
        l.sleep_hours != null;
      if (!hasAnyMetric) return;
      realLogDays++;

      let pts = 15;
      if (l.protein_g != null && Number(l.protein_g) >= targetProtein) {
        pts += 15;
        proteinHitDays++;
      }
      if (l.steps != null) {
        const st = Number(l.steps);
        totalSteps += st;
        if (st > maxStepsDay) maxStepsDay = st;
        if (st >= targetSteps) pts += 15;
      }
      if (l.sleep_hours != null && Number(l.sleep_hours) >= 7.0) {
        pts += 10;
        if (Number(l.sleep_hours) >= 7.5) goodSleepDays++;
      }
      const bucket = ensureDay(l.log_date);
      if (bucket) bucket.logXp = Math.min(55, pts);
    });

    // 3. Tréninky (40 XP + 2 XP/série, cap 80 XP / den)
    const workingSetsByWo = {};
    let workingSetsCount = 0;
    let totalTonnage = 0;
    let maxWeightLifted = 0;
    let maxE1RM = 0;

    sets.forEach((s) => {
      if (s.is_warmup) return;
      workingSetsCount++;
      const w = Number(s.weight_kg);
      const r = Number(s.reps);
      totalTonnage += w * r;
      if (w > maxWeightLifted) maxWeightLifted = w;
      const e1 = calcE1RM(w, r);
      if (e1 > maxE1RM) maxE1RM = e1;
      workingSetsByWo[s.workout_id] = (workingSetsByWo[s.workout_id] || 0) + 1;
    });

    workouts.forEach((w) => {
      const bucket = ensureDay(w.workout_date);
      if (bucket) {
        bucket.hasWorkout = true;
        bucket.workoutSets += workingSetsByWo[w.id] || 0;
      }
    });

    // 4. Fokus & Dlouhodobé aktivity
    let totalFocusMin = 0;
    const daysPerSkill = {};
    focusSessions.forEach((fs) => {
      if (!daysPerSkill[fs.skill_id]) daysPerSkill[fs.skill_id] = new Set();
      daysPerSkill[fs.skill_id].add(fs.session_date);

      const bucket = ensureDay(fs.session_date);
      if (bucket) {
        bucket.skillsDoneSet.add(fs.skill_id);
        if (fs.notes !== QUICK_NOTE) {
          const mins = Number(fs.minutes) || 0;
          totalFocusMin += mins;
          bucket.focusMin += mins;
          bucket.focusMinBySkill[fs.skill_id] = (bucket.focusMinBySkill[fs.skill_id] || 0) + mins;
        }
      }
    });

    // 4b. Splněné Fokus plány (+10 XP / plán, cap 20 XP / den)
    let completedPlansCount = 0;
    focusPlans.forEach((p) => {
      if (!p.plan_date || p.plan_date > todayStr) return;
      const bucket = daily[p.plan_date];
      if (!bucket) return;
      const logged = bucket.focusMinBySkill[p.skill_id] || 0;
      if (logged >= (Number(p.target_minutes) || 1)) {
        bucket.plansDone++;
        completedPlansCount++;
      }
    });

    // 5. Milníky (25 XP, max 2 / den) + Bonus za uzavření aktivity
    const activeSkillsCount = focusSkills.filter((sk) => !sk.is_completed).length;
    let completedMilestones = 0;
    let graduatedSkillsCount = 0;

    focusSkills.forEach((sk) => {
      const ms = Array.isArray(sk.milestones) ? sk.milestones : [];
      ms.forEach((m) => {
        if (!m.done) return;
        completedMilestones++;
        const dStr = m.done_date || todayStr;
        const bucket = ensureDay(dStr);
        if (bucket) bucket.milestones++;
      });

      if (sk.is_completed) {
        graduatedSkillsCount++;
        const uniqueDays = daysPerSkill[sk.id]?.size || 0;
        if (uniqueDays >= 5) {
          const gradXp = Math.min(150, uniqueDays * 5);
          const dStr = (sk.completed_at || '').slice(0, 10) || todayStr;
          const bucket = ensureDay(dStr);
          if (bucket) bucket.graduationXp += gradXp;
        }
      }
    });

    // 6. Doučování (0.5 XP / min za odučené lekce do dneška, cap 90 XP / den)
    let totalTutoringMin = 0;
    let completedTutoringCount = 0;
    tutoring.forEach((t) => {
      if (!t.is_completed || !t.lesson_date || t.lesson_date > todayStr) return;
      const mins = Number(t.duration_min) || 0;
      totalTutoringMin += mins;
      completedTutoringCount++;
      const bucket = ensureDay(t.lesson_date);
      if (bucket) bucket.tutoringMin += mins;
    });

    // 7. Fotky (max 1× za týden = 15 XP)
    const creditedPhotoWeeks = new Set();
    [...photos]
      .sort((a, b) => a.photo_date.localeCompare(b.photo_date))
      .forEach((p) => {
        const wk = getISOWeekKey(p.photo_date);
        if (creditedPhotoWeeks.has(wk)) return;
        creditedPhotoWeeks.add(wk);
        const bucket = ensureDay(p.photo_date);
        if (bucket) bucket.photoXp += 15;
      });

    // 8. Dny bez... — progresivní XP pro každý blok zvlášť (10 XP → +3 XP/den → max 100 XP/blok, po selhání reset na 10 XP)
    const relapsesByTracker = {};
    cleanRelapses.forEach((r) => {
      if (!relapsesByTracker[r.tracker_id]) relapsesByTracker[r.tracker_id] = new Set();
      relapsesByTracker[r.tracker_id].add(r.relapse_date);
    });

    const todayMs = parseUTCDate(todayStr);
    cleanTrackers.forEach((t) => {
      if (!t.start_date || t.start_date > todayStr) return;
      const rSet = relapsesByTracker[t.id] || new Set();
      let streak = 0;
      const startMs = parseUTCDate(t.start_date);

      for (let ms = startMs; ms <= todayMs; ms += 86400000) {
        const dStr = formatUTCDate(ms);
        if (rSet.has(dStr)) {
          streak = 0;
        } else {
          streak++;
          const dayXp = Math.min(100, 10 + (streak - 1) * 3);
          const bucket = ensureDay(dStr);
          if (bucket) bucket.cleanRaw += dayXp;
        }
      }
    });

    // 9. Šachy (20 XP za splněný denní blok + 10 XP za zapsanou partii, cap 30 XP/d za partie -> max 50 XP/d)
    let completedChessBlocks = 0;
    let totalChessLogs = 0;

    chessSessions.forEach((cs) => {
      if (!cs.completed || !cs.session_date || cs.session_date > todayStr) return;
      completedChessBlocks++;
      const bucket = ensureDay(cs.session_date);
      if (bucket) bucket.chessBlockDone = true;
    });

    chessLogs.forEach((cl) => {
      if (!cl.played_at || cl.played_at > todayStr) return;
      totalChessLogs++;
      const bucket = ensureDay(cl.played_at);
      if (bucket) bucket.chessGames++;
    });

    // Chronologické sečtení dnů + Streak multiplikátor (1.00× až 1.20×)
    const sortedDates = Object.keys(daily).sort();
    const xpByDate = {};
    let todoXpTotal = 0;
    let focusXpTotal = 0;
    let workoutXpTotal = 0;
    let logXpTotal = 0;
    let habitXpTotal = 0;
    let tutoringXpTotal = 0;
    let cleanXpTotal = 0;
    let photoXpTotal = 0;
    let chessXpTotal = 0;
    let bonusStreakXpTotal = 0;

    let runningStreak = 0;
    let prevActiveDate = null;
    let currentMultiplier = 1.0;
    let hasActiveWorkToday = false;

    sortedDates.forEach((d) => {
      const b = daily[d];
      const dTodo = Math.min(50, b.todoRaw);
      const dReminders = Math.min(25, b.remindersDone * 5);
      const dFocus =
        b.focusMin <= 180
          ? Math.round(b.focusMin * 0.5)
          : Math.min(120, Math.round(90 + (b.focusMin - 180) * 0.25));
      const dMilestone = Math.min(2, b.milestones) * 25;
      const dPlan = Math.min(2, b.plansDone) * 10;
      const dWorkout = b.hasWorkout ? Math.min(80, 40 + b.workoutSets * 2) : 0;
      const dLog = b.logXp;
      const dTutoring = Math.min(90, Math.round(b.tutoringMin * 0.5));

      const skillsDoneCount = b.skillsDoneSet.size;
      const dHabitBase = Math.min(50, skillsDoneCount * 10);
      const dHabitCombo = activeSkillsCount >= 3 && skillsDoneCount >= activeSkillsCount ? 15 : 0;
      const dHabit = dHabitBase + dHabitCombo + b.graduationXp + dReminders;
      const dPhoto = b.photoXp;
      const dChess = (b.chessBlockDone ? 20 : 0) + Math.min(30, b.chessGames * 10);
      const dClean = Math.min(200, b.cleanRaw);

      const activeBase =
        dTodo + dFocus + dMilestone + dPlan + dWorkout + dLog + dHabit + dTutoring + dPhoto + dChess;
      if (activeBase <= 0 && dClean <= 0) return;

      let finalDayXp = 0;
      let baseSum = activeBase + dClean;

      if (activeBase > 0) {
        if (d === todayStr) hasActiveWorkToday = true;
        if (prevActiveDate && daysDiffUTC(prevActiveDate, d) === 1) {
          runningStreak++;
        } else {
          runningStreak = 1;
        }
        prevActiveDate = d;

        const mult = 1 + Math.min(0.2, Math.floor(runningStreak / 3) * 0.04);
        finalDayXp = Math.round(baseSum * mult);
      } else {
        finalDayXp = dClean;
      }

      todoXpTotal += dTodo;
      focusXpTotal += dFocus + dMilestone + dPlan;
      workoutXpTotal += dWorkout;
      logXpTotal += dLog;
      habitXpTotal += dHabit;
      tutoringXpTotal += dTutoring;
      cleanXpTotal += dClean;
      photoXpTotal += dPhoto;
      chessXpTotal += dChess;
      bonusStreakXpTotal += finalDayXp - baseSum;

      xpByDate[d] = finalDayXp;
    });

    let globalActiveStreak = 0;
    if (prevActiveDate && daysDiffUTC(prevActiveDate, todayStr) <= 1) {
      globalActiveStreak = runningStreak;
      currentMultiplier = 1 + Math.min(0.2, Math.floor(globalActiveStreak / 3) * 0.04);
    }

    const totalXp = Object.values(xpByDate).reduce((a, b) => a + b, 0);
    const levelInfo = getLevelInfo(totalXp);

    const gymStats = window.GymStats
      ? window.GymStats.compute(logs, profile)
      : { currentStreak: 0, longestStreak: 0 };

    const latestWeight = gymStats.avgWeight7 || gymStats.currentWeight || 80;
    const maxRelStrength = maxE1RM && latestWeight ? maxE1RM / latestWeight : 0;

    const strScore = Math.min(100, Math.round(maxRelStrength * 55 + Math.min(25, workouts.length * 2.5)));
    const avgSteps = gymStats.avgSteps30 || 0;
    const endScore = Math.min(
      100,
      Math.round((avgSteps / Math.max(targetSteps, 8000)) * 80 + Math.min(20, (gymStats.cardioDays30 || 0) * 5))
    );
    const proteinPct = gymStats.proteinHitPct ?? 0;
    const disScore = Math.min(
      100,
      Math.round(Math.min(50, globalActiveStreak * 4) + proteinPct * 0.5)
    );
    const focusScore = Math.min(
      100,
      Math.round(
        completedTodos * 3 +
          completedMilestones * 6 +
          graduatedSkillsCount * 10 +
          completedChessBlocks * 4 +
          totalChessLogs * 1.5 +
          ((totalFocusMin + totalTutoringMin) / 60) * 2.5
      )
    );
    const avgSleep = gymStats.avgSleep30 || 0;
    const sleepPart = avgSleep ? Math.min(75, Math.max(0, ((avgSleep - 4.5) / 3.5) * 75)) : 0;
    const restPart = gymStats.restDays30 ? Math.min(25, gymStats.restDays30 * 5) : 0;
    const recScore = Math.min(100, Math.round(sleepPart + restPart));

    const today = new Date();
    const xpTimeline = [];
    const start30Str = toDateStr(new Date(today.getTime() - 29 * 86400000));

    let runningTotal = 0;
    sortedDates.forEach((d) => {
      if (d < start30Str) runningTotal += xpByDate[d] || 0;
    });

    for (let i = 29; i >= 0; i--) {
      const dStr = toDateStr(new Date(today.getTime() - i * 86400000));
      const dailyXp = xpByDate[dStr] || 0;
      runningTotal += dailyXp;
      xpTimeline.push({
        label: dStr.slice(5).split('-').reverse().join('.'),
        daily: dailyXp,
        cumulative: runningTotal,
      });
    }

    const achievements = window.AchievementsEngine
      ? window.AchievementsEngine.evaluate({
          workoutCount: workouts.length,
          totalTonnage,
          workingSetsCount,
          maxWeightLifted,
          maxE1RM,
          maxRelStrength,
          completedTodos,
          completedSubtasks,
          completedHighTodos,
          totalLogDays: realLogDays,
          proteinHitDays,
          goodSleepDays,
          longestStreak: Math.max(gymStats.longestStreak || 0, globalActiveStreak),
          totalSteps,
          maxStepsDay,
          photoCount: photos.length,
          level: levelInfo.level,
        })
      : [];

    lastComputed = {
      levelInfo,
      streak: globalActiveStreak,
      hasActivityToday: hasActiveWorkToday,
      currentMultiplier,
      todoXp: todoXpTotal,
      logXp: logXpTotal,
      workoutXp: workoutXpTotal,
      photoXp: photoXpTotal,
      focusXp: focusXpTotal,
      habitXp: habitXpTotal,
      tutoringXp: tutoringXpTotal,
      cleanXp: cleanXpTotal,
      chessXp: chessXpTotal,
      bonusStreakXp: bonusStreakXpTotal,
      totalFocusMin,
      totalTutoringMin,
      completedTutoringCount,
      completedPlansCount,
      completedMilestones,
      graduatedSkillsCount,
      completedChessBlocks,
      totalChessLogs,
      totalTonnage,
      completedTodos,
      completedSubtasks,
      attributes: [
        { label: 'STR (Síla)', value: strScore },
        { label: 'END (Výdrž)', value: endScore },
        { label: 'DIS (Disciplína)', value: disScore },
        { label: 'FOC (Učení & Práce)', value: focusScore },
        { label: 'REC (Regenerace)', value: recScore },
      ],
      xpTimeline,
      achievements,
    };

    return lastComputed;
  }

  function renderDailyReminder(r) {
    if (!el.reminderBanner || !el.reminderText) return;
    const today = toDateStr(new Date());
    const dismissedDate = localStorage.getItem('dismissedReminderDate');

    if (r.hasActivityToday || dismissedDate === today) {
      el.reminderBanner.classList.add('hidden');
      return;
    }

    if (r.streak > 0) {
      el.reminderText.innerHTML = `<strong>Dneska jsi ještě nic nezapsal!</strong> Zapiš váhu, fokus nebo odškrtni připomínku, ať nepřijdeš o svůj <strong>${r.streak}denní streak</strong>.`;
    } else {
      el.reminderText.innerHTML = `<strong>Dneska jsi ještě nic nezapsal!</strong> Zapiš denní log, odškrtni připomínku nebo zapni Fokus.`;
    }
    el.reminderBanner.classList.remove('hidden');
  }

  function renderAchievements() {
    if (!el.achievementsGrid || !lastComputed) return;
    const all = lastComputed.achievements;
    const totalUnlocked = all.filter((a) => a.unlocked).length;
    el.achievementsCount.textContent = `${totalUnlocked} / ${all.length} odemčeno`;

    const filtered = all.filter((a) => {
      if (achCatFilter !== 'all' && a.cat !== achCatFilter) return false;
      if (achStatusFilter === 'unlocked' && !a.unlocked) return false;
      if (achStatusFilter === 'locked' && a.unlocked) return false;
      return true;
    });

    if (!filtered.length) {
      el.achievementsGrid.innerHTML = '<p class="empty-state">Pro zvolený filtr tu zatím nic není.</p>';
      return;
    }

    el.achievementsGrid.innerHTML = filtered
      .map(
        (a) => `
        <div class="ach-card rarity-${a.rarity} ${a.unlocked ? 'unlocked' : 'locked'}">
          <div class="ach-top">
            <div class="ach-icon">${a.icon}</div>
            <div class="ach-body">
              <div class="ach-title-row">
                <span class="ach-title">${a.title}</span>
                <span class="rarity-pill pill-${a.rarity}">${RARITY_LABEL[a.rarity]}</span>
              </div>
              <div class="ach-desc">${a.desc}</div>
            </div>
          </div>
          <div class="ach-progress-wrap">
            <div class="ach-progress-track">
              <div class="ach-progress-fill" style="width: ${a.pct}%;"></div>
            </div>
            <span class="ach-progress-txt mono">${a.unlocked ? 'DONE ✓' : a.progressText}</span>
          </div>
        </div>
      `
      )
      .join('');
  }

  function renderRanksCatalog() {
    if (!el.ranksGrid || !lastComputed) return;
    const { levelInfo } = lastComputed;
    const p = viewedPrestige;
    const startLvl = p * 60 + 1;
    const endLvl = startLvl + 59;

    if (el.ranksPrestigeLabel) {
      el.ranksPrestigeLabel.textContent =
        p === 0
          ? `ZÁKLADNÍ CYKLUS (P0 · LVL 1–60)`
          : `ASCENSION ${p} (P${p} · LVL ${startLvl}–${endLvl})`;
    }
    if (el.ranksPrevBtn) el.ranksPrevBtn.disabled = p <= 0;

    if (el.ranksHero) {
      el.ranksHero.style.setProperty('--rank-color', levelInfo.rank.color);
      el.ranksHero.innerHTML = `
        <div class="rank-showcase-emblem">${buildAnimatedEmblemHTML(levelInfo.rank, 72)}</div>
        <div class="rank-showcase-info">
          <div class="rank-showcase-tag mono">TVŮJ AKTUÁLNÍ RANK · LEVEL ${levelInfo.level}</div>
          <div class="rank-showcase-name">${levelInfo.rank.fullName}</div>
          <div class="muted">
            Každý rank trvá 2 levely (10 tierů × 3 divize = 60 levelů na jeden Ascension cyklus). Po Levelu 60 se otevírá nekonečné Ascension P1, P2, P3... ∞
          </div>
        </div>
      `;
    }

    const cards = [];
    for (let slot = 0; slot < 30; slot++) {
      const minLvl = startLvl + slot * 2;
      const maxLvl = minLvl + 1;
      const rank = getInfiniteRank(minLvl);
      const reqXp = totalXpForLevel(minLvl);

      const isCurrent = levelInfo.level >= minLvl && levelInfo.level <= maxLvl;
      const isReached = levelInfo.level > maxLvl;
      const statusCls = isCurrent ? 'rank-current' : isReached ? 'rank-reached' : 'rank-locked';
      const statusTxt = isCurrent
        ? 'AKTUÁLNÍ'
        : isReached
        ? 'DOSAŽENO ✓'
        : `CHYBÍ ${Math.max(0, reqXp - levelInfo.totalXp).toLocaleString('cs-CZ')} XP`;

      cards.push(`
        <div class="rank-tile ${statusCls}" style="--tier-color: ${rank.color}; --rank-color: ${rank.color}">
          <div class="rank-tile-emblem">${isCurrent ? buildAnimatedEmblemHTML(rank, 54) : buildRankEmblemSVG(rank, 54)}</div>
          <div class="rank-tile-body">
            <div class="rank-tile-name" style="color: ${rank.color}">${rank.shortName}</div>
            <div class="rank-tile-lvl mono">LVL ${minLvl}–${maxLvl} · ${reqXp.toLocaleString('cs-CZ')} XP</div>
            <div class="rank-tile-status mono">${statusTxt}</div>
          </div>
        </div>
      `);
    }

    el.ranksGrid.innerHTML = cards.join('');
  }

  function renderAll() {
    const r = computeRPG();
    const { levelInfo } = r;

    if (el.hudBar) el.hudBar.style.setProperty('--rank-color', levelInfo.rank.color);
    if (el.hudEmblem) el.hudEmblem.innerHTML = buildAnimatedEmblemHTML(levelInfo.rank, 40);
    if (el.hudLevel) el.hudLevel.textContent = `LVL ${levelInfo.level}`;
    if (el.hudRank) {
      el.hudRank.textContent = levelInfo.rank.shortName;
      el.hudRank.style.setProperty('--rank-color', levelInfo.rank.color);
    }
    if (el.hudNextRank) {
      el.hudNextRank.textContent = `→ ${levelInfo.nextRank.shortName} (za ${levelInfo.xpToNextRank.toLocaleString('cs-CZ')} XP)`;
    }
    if (el.hudXpText) el.hudXpText.textContent = `${levelInfo.currentXp} / ${levelInfo.neededXp} XP`;
    if (el.hudXpFill) el.hudXpFill.style.width = `${levelInfo.pct}%`;
    if (el.hudStreak) {
      el.hudStreak.textContent = `🔥 ${r.streak}d · ${r.currentMultiplier.toFixed(2)}×`;
      el.hudStreak.title = `Aktivní streak ${r.streak} dní (XP multiplikátor ${r.currentMultiplier.toFixed(2)}×)`;
    }

    renderDailyReminder(r);

    if (el.rankShowcase) {
      el.rankShowcase.style.setProperty('--rank-color', levelInfo.rank.color);
      el.rankShowcase.innerHTML = `
        <div class="rank-showcase-emblem">${buildAnimatedEmblemHTML(levelInfo.rank, 76)}</div>
        <div class="rank-showcase-info">
          <div class="rank-showcase-tag mono">ANTI-ABUSE XP · MULTIPLIKÁTOR ${r.currentMultiplier.toFixed(2)}×</div>
          <div class="rank-showcase-name">${levelInfo.rank.fullName}</div>
          <div class="muted">Další povýšení na <strong>${levelInfo.nextRank.fullName}</strong> od levelu ${levelInfo.nextRankLevel} (chybí ${levelInfo.xpToNextRank.toLocaleString('cs-CZ')} XP) · Celkem ${levelInfo.totalXp.toLocaleString('cs-CZ')} XP (+${r.bonusStreakXp.toLocaleString('cs-CZ')} XP streak bonus)</div>
        </div>
      `;
    }

    if (el.progKpiGrid) {
      const unlockedCnt = r.achievements.filter((a) => a.unlocked).length;
      const focusHours = (r.totalFocusMin / 60).toFixed(1);
      const tutorHours = (r.totalTutoringMin / 60).toFixed(1);
      el.progKpiGrid.innerHTML = [
        `<div class="kpi-card kpi-glow"><span class="kpi-label">Achievementy</span><span class="kpi-value kpi-accent mono">${unlockedCnt} / ${r.achievements.length}</span><span class="kpi-sub">${Math.round((unlockedCnt / Math.max(1, r.achievements.length)) * 100)} % dokončeno</span></div>`,
        `<div class="kpi-card"><span class="kpi-label">Fokus & Plány</span><span class="kpi-value mono">${r.focusXp.toLocaleString('cs-CZ')} XP</span><span class="kpi-sub">${focusHours} h · ${r.completedPlansCount} plánů</span></div>`,
        `<div class="kpi-card"><span class="kpi-label">Šachy</span><span class="kpi-value mono">${r.chessXp.toLocaleString('cs-CZ')} XP</span><span class="kpi-sub">${r.completedChessBlocks} bloků · ${r.totalChessLogs} partií · cap 50/d</span></div>`,
        `<div class="kpi-card"><span class="kpi-label">Doučování</span><span class="kpi-value mono">${r.tutoringXp.toLocaleString('cs-CZ')} XP</span><span class="kpi-sub">${tutorHours} h (${r.completedTutoringCount} lekcí) · cap 90/d</span></div>`,
        `<div class="kpi-card"><span class="kpi-label">Dny bez…</span><span class="kpi-value mono">${r.cleanXp.toLocaleString('cs-CZ')} XP</span><span class="kpi-sub">10→100 XP/blok · cap 200/d</span></div>`,
        `<div class="kpi-card"><span class="kpi-label">Gym & Strava</span><span class="kpi-value mono">${(r.workoutXp + r.logXp).toLocaleString('cs-CZ')} XP</span><span class="kpi-sub">Cap 80 gym + 55 strava/d</span></div>`,
        `<div class="kpi-card"><span class="kpi-label">Úkoly, Rutiny & Fotky</span><span class="kpi-value mono">${(r.todoXp + r.habitXp + r.photoXp).toLocaleString('cs-CZ')} XP</span><span class="kpi-sub">Úkoly, připomínky & fotky</span></div>`,
      ].join('');
    }

    renderAchievements();
    renderRanksCatalog();
    renderPhotos();
    renderCharts(r);
  }

  function renderPhotos() {
    if (!el.photoGallery) return;
    const filtered =
      photoFilter === 'all'
        ? dataCache.photos
        : dataCache.photos.filter((p) => p.category === photoFilter);

    if (!filtered.length) {
      el.photoGallery.innerHTML = '<p class="empty-state">Zatím tu nejsou žádné fotky.</p>';
      return;
    }

    el.photoGallery.innerHTML = filtered
      .map(
        (p) => `
        <article class="photo-card" data-photo-id="${p.id}">
          <div class="photo-thumb-wrap">
            <img src="${p.image_data}" alt="${escapeHtml(p.caption || 'Fotka')}" loading="lazy" class="photo-thumb">
            <button type="button" class="photo-del-btn" data-del-photo="${p.id}" title="Smazat fotku">✕</button>
          </div>
          <div class="photo-meta">
            <div class="photo-meta-top">
              <span class="mono">${p.photo_date}</span>
              <span class="badge badge-gym">${PHOTO_CAT_LABEL[p.category] || p.category}</span>
            </div>
            ${p.caption ? `<div class="photo-caption">${escapeHtml(p.caption)}</div>` : ''}
          </div>
        </article>
      `
      )
      .join('');
  }

  function renderCharts(r) {
    if (typeof Chart === 'undefined') return;
    const radarCanvas = document.getElementById('rpg-radar-chart');
    const xpCanvas = document.getElementById('xp-progress-chart');
    if (!radarCanvas || !xpCanvas) return;

    if (charts.radar) charts.radar.destroy();
    charts.radar = new Chart(radarCanvas, {
      type: 'radar',
      data: {
        labels: r.attributes.map((a) => a.label),
        datasets: [
          {
            label: 'Staty postavy',
            data: r.attributes.map((a) => a.value),
            backgroundColor: 'rgba(0, 240, 255, 0.18)',
            borderColor: '#00f0ff',
            pointBackgroundColor: '#00f0ff',
            pointBorderColor: '#07090f',
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          r: {
            min: 0,
            max: 100,
            ticks: { stepSize: 25, display: false },
            grid: { color: 'rgba(148, 163, 184, 0.16)' },
            angleLines: { color: 'rgba(148, 163, 184, 0.16)' },
            pointLabels: { color: '#e2e8f0', font: { size: 11, weight: '600' } },
          },
        },
      },
    });

    if (charts.xp) charts.xp.destroy();
    charts.xp = new Chart(xpCanvas, {
      type: 'bar',
      data: {
        labels: r.xpTimeline.map((p) => p.label),
        datasets: [
          {
            label: 'Denní XP (s anti-abuse limity)',
            data: r.xpTimeline.map((p) => p.daily),
            backgroundColor: 'rgba(139, 92, 246, 0.65)',
            borderRadius: 4,
            yAxisID: 'y',
          },
          {
            label: 'Celkové XP',
            type: 'line',
            data: r.xpTimeline.map((p) => p.cumulative),
            borderColor: '#00f0ff',
            backgroundColor: '#00f0ff',
            borderWidth: 2.2,
            pointRadius: 0,
            tension: 0.3,
            yAxisID: 'y1',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: '#94a3b8', boxWidth: 12, font: { size: 11 } } },
        },
        scales: {
          x: { ticks: { color: '#94a3b8', maxTicksLimit: 8 }, grid: { color: 'rgba(255,255,255,0.04)' } },
          y: { position: 'left', ticks: { color: '#c4b5fd' }, grid: { color: 'rgba(255,255,255,0.05)' } },
          y1: { position: 'right', ticks: { color: '#67e8f9' }, grid: { drawOnChartArea: false } },
        },
      },
    });
  }

  function bindEvents() {
    if (initializedListeners) return;
    initializedListeners = true;

    el.achCatBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        achCatFilter = btn.dataset.achCat;
        el.achCatBtns.forEach((b) => b.classList.toggle('active', b === btn));
        renderAchievements();
      });
    });

    el.achStatusBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        achStatusFilter = btn.dataset.achStatus;
        el.achStatusBtns.forEach((b) => b.classList.toggle('active', b === btn));
        renderAchievements();
      });
    });

    if (el.ranksPrevBtn) {
      el.ranksPrevBtn.addEventListener('click', () => {
        if (viewedPrestige > 0) {
          viewedPrestige--;
          renderRanksCatalog();
        }
      });
    }
    if (el.ranksCurrBtn) {
      el.ranksCurrBtn.addEventListener('click', () => {
        viewedPrestige = lastComputed?.levelInfo?.rank?.prestige || 0;
        renderRanksCatalog();
      });
    }
    if (el.ranksNextBtn) {
      el.ranksNextBtn.addEventListener('click', () => {
        viewedPrestige++;
        renderRanksCatalog();
      });
    }

    if (el.photoForm) {
      el.photoForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const file = el.photoFile.files?.[0];
        if (!file || !user) {
          window.appShowError('Vyber nejdřív obrázek.');
          return;
        }

        el.photoSubmitBtn.disabled = true;
        el.photoSubmitBtn.textContent = 'Ukládám...';

        try {
          const imageData = await compressImage(file, 900, 0.72);
          const { error } = await db.from('user_photos').insert([
            {
              user_id: user.id,
              photo_date: el.photoDate.value || toDateStr(new Date()),
              category: el.photoCategory.value,
              caption: el.photoCaption.value.trim() || null,
              image_data: imageData,
            },
          ]);

          if (error) throw error;

          el.photoFile.value = '';
          el.photoCaption.value = '';
          window.appShowToast('Fotka nahrána (max 1× za týden +15 XP).');
          await loadAll();
          window.CalendarModule?.refresh();
        } catch (err) {
          window.appShowError(`Chyba nahrávání: ${err.message}`);
        } finally {
          el.photoSubmitBtn.disabled = false;
          el.photoSubmitBtn.textContent = 'Nahrát fotku';
        }
      });
    }

    el.photoFilterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        photoFilter = btn.dataset.cat;
        el.photoFilterBtns.forEach((b) => b.classList.toggle('active', b === btn));
        renderPhotos();
      });
    });

    if (el.photoGallery) {
      el.photoGallery.addEventListener('click', async (e) => {
        const delBtn = e.target.closest('[data-del-photo]');
        if (delBtn) {
          e.stopPropagation();
          if (!confirm('Smazat tuto fotku?')) return;
          const { error } = await db.from('user_photos').delete().eq('id', delBtn.dataset.delPhoto);
          if (error) {
            window.appShowError(`Chyba mazání fotky: ${error.message}`);
            return;
          }
          window.appShowToast('Fotka smazána.');
          await loadAll();
          window.CalendarModule?.refresh();
          return;
        }

        const card = e.target.closest('.photo-card');
        if (card) {
          const photo = dataCache.photos.find((p) => p.id === card.dataset.photoId);
          if (photo && window.openPhotoLightbox) {
            window.openPhotoLightbox(
              photo.image_data,
              `${photo.photo_date} · ${PHOTO_CAT_LABEL[photo.category] || photo.category}${photo.caption ? ' — ' + photo.caption : ''}`
            );
          }
        }
      });
    }
  }

  return {
    init(supabaseClient, currentUser) {
      db = supabaseClient;
      user = currentUser;
      cacheElements();
      bindEvents();
      if (el.photoDate && !el.photoDate.value) {
        el.photoDate.value = toDateStr(new Date());
      }
      loadAll();
    },
    refresh() {
      loadAll();
    },
    onShow() {
      loadAll();
    },
    onShowRanks() {
      if (lastComputed) {
        viewedPrestige = lastComputed.levelInfo.rank.prestige;
        renderRanksCatalog();
      } else {
        loadAll();
      }
    },
    reset() {
      user = null;
      lastComputed = null;
      if (el.reminderBanner) el.reminderBanner.classList.add('hidden');
      dataCache = {
        todos: [],
        logs: [],
        workouts: [],
        sets: [],
        profile: null,
        photos: [],
        focusSkills: [],
        focusSessions: [],
        focusPlans: [],
        tutoring: [],
        cleanTrackers: [],
        cleanRelapses: [],
        reminderLogs: [],
        chessSessions: [],
        chessLogs: [],
      };
    },
  };
})();