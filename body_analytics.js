window.BodyAnalyticsModule = (() => {
  let db = null;
  let user = null;
  let logs = [];
  let profile = null;
  let initializedListeners = false;

  const charts = {
    regression: null,
    macrosStack: null,
    macroPie: null,
    weekly: null,
    balance: null,
    tdeeTrend: null,
    dow: null,
    residuals: null,
  };

  const el = {};

  function cacheElements() {
    el.statsGrid = document.getElementById('body-adv-stats-grid');
    el.regCanvas = document.getElementById('adv-regression-chart');
    el.macrosCanvas = document.getElementById('adv-macros-stack-chart');
    el.pieCanvas = document.getElementById('adv-macro-pie-chart');
    el.weeklyCanvas = document.getElementById('adv-weekly-chart');
    el.balanceCanvas = document.getElementById('adv-balance-chart');
    el.tdeeCanvas = document.getElementById('adv-tdee-chart');
    el.dowCanvas = document.getElementById('adv-dow-chart');
    el.residualsCanvas = document.getElementById('adv-residuals-chart');
  }

  function num(v) {
    return v != null && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : null;
  }

  function getKcal(l) {
    return num(l?.calories ?? l?.kcal);
  }

  function getTargetKcal(p) {
    return num(p?.target_calories ?? p?.target_kcal);
  }

  function getTargetProtein(p) {
    return num(p?.target_protein_g ?? p?.target_protein);
  }

  function getTargetSteps(p) {
    return num(p?.target_steps ?? p?.steps_target);
  }

  function mean(arr) {
    if (!arr.length) return null;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }

  function stdDev(arr) {
    if (arr.length < 2) return null;
    const m = mean(arr);
    const variance = arr.reduce((sum, x) => sum + Math.pow(x - m, 2), 0) / arr.length;
    return Math.sqrt(variance);
  }

  function pearsonR(xs, ys) {
    const n = Math.min(xs.length, ys.length);
    if (n < 5) return null;
    const mx = mean(xs.slice(0, n));
    const my = mean(ys.slice(0, n));
    let numSum = 0;
    let dx2 = 0;
    let dy2 = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - mx;
      const dy = ys[i] - my;
      numSum += dx * dy;
      dx2 += dx * dx;
      dy2 += dy * dy;
    }
    const den = Math.sqrt(dx2 * dy2);
    return den > 0 ? numSum / den : null;
  }

  function computeEWMA(values, alpha = 0.25) {
    if (!values.length) return [];
    const out = [values[0]];
    for (let i = 1; i < values.length; i++) {
      out.push(alpha * values[i] + (1 - alpha) * out[i - 1]);
    }
    return out;
  }

  function dayIndexFromDateStr(str) {
    const [y, m, d] = str.split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  }

  function getDayOfWeekMon0(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Ne..6=So
    return dow === 0 ? 6 : dow - 1; // 0=Po..6=Ne
  }

  function isWeekend(dateStr) {
    const idx = getDayOfWeekMon0(dateStr);
    return idx === 5 || idx === 6;
  }

  function formatDateCZ(dateObj) {
    return `${dateObj.getDate()}. ${dateObj.getMonth() + 1}. ${dateObj.getFullYear()}`;
  }

  function linearRegression(points) {
    const n = points.length;
    if (n < 2) return null;
    const meanX = mean(points.map((p) => p.x));
    const meanY = mean(points.map((p) => p.y));
    let numSum = 0;
    let denSum = 0;
    points.forEach((p) => {
      numSum += (p.x - meanX) * (p.y - meanY);
      denSum += Math.pow(p.x - meanX, 2);
    });
    if (denSum === 0) return null;
    const slope = numSum / denSum;
    const intercept = meanY - slope * meanX;

    let ssTot = 0;
    let ssRes = 0;
    points.forEach((p) => {
      const pred = intercept + slope * p.x;
      ssTot += Math.pow(p.y - meanY, 2);
      ssRes += Math.pow(p.y - pred, 2);
    });
    const r2 = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 0;
    return { slope, intercept, r2 };
  }

  function estimateTdeeForWindow(windowLogs, minWeights = 5) {
    const wPts = windowLogs
      .filter((l) => num(l.weight_kg) != null)
      .map((l) => ({ x: dayIndexFromDateStr(l.log_date), y: num(l.weight_kg) }));
    const kcals = windowLogs.map(getKcal).filter((v) => v != null);
    if (wPts.length < minWeights || kcals.length < minWeights) return null;
    const spanDays = wPts[wPts.length - 1].x - wPts[0].x;
    if (spanDays < 5) return null;
    const reg = linearRegression(wPts);
    if (!reg) return null;
    const avgKcal = mean(kcals);
    const raw = avgKcal - reg.slope * 7700;
    return raw > 1000 && raw < 6000 ? Math.round(raw) : null;
  }

  function getISOWeekLabel(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const tmp = new Date(Date.UTC(y, m - 1, d));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((tmp - yearStart) / 86400000 + 1) / 7);
    return `${tmp.getUTCFullYear()}-T${String(weekNo).padStart(2, '0')}`;
  }

  function shortDate(dateStr) {
    return dateStr.slice(5).split('-').reverse().join('.');
  }

  function describeCorr(r) {
    if (r == null) return 'Potřeba 5+ po sobě jdoucích dnů';
    const abs = Math.abs(r);
    const strength = abs >= 0.5 ? 'silná' : abs >= 0.25 ? 'střední' : 'slabá';
    const dir = r > 0.1 ? 'kladná' : r < -0.1 ? 'záporná' : 'téměř nulová';
    return `${dir}, ${strength} korelace`;
  }

  async function loadAll() {
    if (!db || !user) return;
    const [logsRes, profRes] = await Promise.all([
      db.from('daily_logs').select('*').order('log_date', { ascending: true }).limit(500),
      db.from('fitness_profile').select('*').eq('user_id', user.id).maybeSingle(),
    ]);

    if (logsRes.error) return;
    logs = logsRes.data || [];
    profile = profRes.data || null;
    renderAll();
  }

  function renderStats() {
    if (!el.statsGrid) return;

    const last30 = logs.slice(-30);
    const last14 = logs.slice(-14);
    const last7 = logs.slice(-7);

    // 1. Váha, OLS (30d & 14d) a EWMA + detekce vody
    const weightLogs30 = logs.filter((l) => num(l.weight_kg) != null).slice(-30);
    const weightLogs14 = weightLogs30.slice(-14);

    const wPoints30 = weightLogs30.map((l) => ({
      x: dayIndexFromDateStr(l.log_date),
      y: num(l.weight_kg),
    }));
    const wPoints14 = weightLogs14.map((l) => ({
      x: dayIndexFromDateStr(l.log_date),
      y: num(l.weight_kg),
    }));

    const reg30 = linearRegression(wPoints30);
    const reg14 = wPoints14.length >= 4 ? linearRegression(wPoints14) : null;
    const slopeWeek30 = reg30 ? reg30.slope * 7 : null;
    const slopeWeek14 = reg14 ? reg14.slope * 7 : null;

    const wVals30 = weightLogs30.map((l) => num(l.weight_kg));
    const wVals14 = last14.map((l) => num(l.weight_kg)).filter((v) => v != null);
    const ewma30 = computeEWMA(wVals30, 0.25);
    const latestWeight = wVals30.length ? wVals30[wVals30.length - 1] : null;
    const latestEwma = ewma30.length ? ewma30[ewma30.length - 1] : null;
    const waterDiff = latestWeight != null && latestEwma != null ? latestWeight - latestEwma : null;
    const ewmaResiduals = wVals30.map((v, i) => v - ewma30[i]);
    const resStd = stdDev(ewmaResiduals);
    const waterZ = waterDiff != null && resStd && resStd > 0.02 ? waterDiff / resStd : null;

    let waterLabel = 'Potřeba více vážení';
    if (waterDiff != null) {
      const zTxt = waterZ != null ? ` (z = ${waterZ >= 0 ? '+' : ''}${waterZ.toFixed(1)}σ)` : '';
      if (waterZ != null && waterZ >= 1.2) waterLabel = `Pravděpodobně voda${zTxt}`;
      else if (waterZ != null && waterZ <= -1.2) waterLabel = `Nízká voda / whoosh${zTxt}`;
      else waterLabel = `V normě kolem trendu${zTxt}`;
    }

    // Volatilita (σ & CV %)
    const wStd = stdDev(wVals14.length >= 4 ? wVals14 : wVals30);
    const wMean = mean(wVals14.length >= 4 ? wVals14 : wVals30);
    const wCv = wStd != null && wMean ? (wStd / wMean) * 100 : null;
    const wMin = wVals30.length ? Math.min(...wVals30) : null;
    const wMax = wVals30.length ? Math.max(...wVals30) : null;
    const avgWeight7 =
      mean(last7.map((l) => num(l.weight_kg)).filter((v) => v != null)) ?? latestWeight;

    // 2. Adaptivní TDEE (14d vs 30d) & kumulativní bilance
    const estTdee30 = estimateTdeeForWindow(last30, 5);
    const estTdee14 = estimateTdeeForWindow(last14, 4);
    const activeTdee = estTdee14 ?? estTdee30;
    const tdeeDelta = estTdee14 != null && estTdee30 != null ? estTdee14 - estTdee30 : null;

    const kcal30 = last30.map(getKcal).filter((v) => v != null);
    const avgKcal30 = mean(kcal30);
    const targetKcal = getTargetKcal(profile);
    const dailyBalance =
      avgKcal30 != null && estTdee30 != null
        ? Math.round(avgKcal30 - estTdee30)
        : avgKcal30 != null && targetKcal != null
        ? Math.round(avgKcal30 - targetKcal)
        : null;

    const cumBalance30 =
      dailyBalance != null && kcal30.length >= 5 ? Math.round(dailyBalance * kcal30.length) : null;
    const theoFatKg30 = cumBalance30 != null ? cumBalance30 / 7700 : null;

    // 3. BMI, Dynamické ETA & doporučená úprava kcal pro tempo 0.5 % váhy/týden
    const heightCm = num(profile?.height_cm);
    const targetWeight = num(profile?.target_weight_kg);
    const bmi =
      avgWeight7 != null && heightCm && heightCm > 100
        ? avgWeight7 / Math.pow(heightCm / 100, 2)
        : null;

    let etaVal = '—';
    let etaSub = 'Nastav cílovou váhu v profilu';
    if (targetWeight != null && latestEwma != null) {
      const diff = targetWeight - latestEwma;
      const activeSlope = slopeWeek14 ?? slopeWeek30;
      if (Math.abs(diff) < 0.25) {
        etaVal = 'Splněno!';
        etaSub = `EWMA ${latestEwma.toFixed(1)} kg vs. cíl ${targetWeight} kg`;
      } else {
        const idealWeeklyKg = Math.sign(diff) * latestEwma * 0.005;
        const idealDailyDelta = Math.round((idealWeeklyKg / 7) * 7700);
        const recKcal = activeTdee != null ? Math.round(activeTdee + idealDailyDelta) : null;

        if (activeSlope != null && Math.abs(activeSlope) >= 0.05 && Math.sign(diff) === Math.sign(activeSlope)) {
          const daysToGoal = Math.round((Math.abs(diff) / Math.abs(activeSlope)) * 7);
          if (daysToGoal <= 1095) {
            const etaDate = new Date();
            etaDate.setDate(etaDate.getDate() + daysToGoal);
            etaVal = formatDateCZ(etaDate);
            etaSub = `≈ ${Math.round(daysToGoal / 7)} týdnů · ${recKcal ? `0.5%/t ≈ ${recKcal} kcal` : `zbývá ${diff > 0 ? '+' : ''}${diff.toFixed(1)} kg`}`;
          } else {
            etaVal = `${diff > 0 ? '+' : ''}${diff.toFixed(1)} kg`;
            etaSub = recKcal ? `Pro 0.5 %/t jez ≈ ${recKcal} kcal/d` : 'Pomalé tempo';
          }
        } else {
          etaVal = `${diff > 0 ? '+' : ''}${diff.toFixed(1)} kg`;
          etaSub = recKcal
            ? `Pro 0.5 %/t jez ≈ ${recKcal.toLocaleString('cs-CZ')} kcal/d`
            : 'Aktuální trend nejde k cíli';
        }
      }
    }

    // 4. Bílkoviny na kg váhy
    const prot30 = last30.map((l) => num(l.protein_g)).filter((v) => v != null);
    const avgProt = mean(prot30);
    const protPerKg = avgProt != null && avgWeight7 ? avgProt / avgWeight7 : null;
    const protPerTargetKg = avgProt != null && targetWeight ? avgProt / targetWeight : null;

    // 5. Makro poměr (% kalorií)
    const macroDays = last30.filter(
      (l) => num(l.protein_g) != null || num(l.carbs_g) != null || num(l.fat_g) != null
    );
    const avgP = mean(macroDays.map((l) => num(l.protein_g) || 0)) || 0;
    const avgC = mean(macroDays.map((l) => num(l.carbs_g) || 0)) || 0;
    const avgF = mean(macroDays.map((l) => num(l.fat_g) || 0)) || 0;
    const macroKcalSum = avgP * 4 + avgC * 4 + avgF * 9;
    const pctP = macroKcalSum ? Math.round(((avgP * 4) / macroKcalSum) * 100) : 0;
    const pctC = macroKcalSum ? Math.round(((avgC * 4) / macroKcalSum) * 100) : 0;
    const pctF = macroKcalSum ? Math.max(0, 100 - pctP - pctC) : 0;

    // 6. Kalorická adherence (±100 kcal od cíle) & MAE
    let kcalAdhPct = null;
    let kcalMae = null;
    if (targetKcal != null && kcal30.length) {
      const inBand = kcal30.filter((k) => Math.abs(k - targetKcal) <= 100).length;
      kcalAdhPct = Math.round((inBand / kcal30.length) * 100);
      kcalMae = Math.round(mean(kcal30.map((k) => Math.abs(k - targetKcal))));
    }

    // 7. Adherence bílkovin & kroků (30d)
    const targetProt = getTargetProtein(profile);
    const targetSteps = getTargetSteps(profile);
    const steps30 = last30.map((l) => num(l.steps)).filter((v) => v != null);
    const protHitPct =
      targetProt != null && prot30.length
        ? Math.round((prot30.filter((p) => p >= targetProt).length / prot30.length) * 100)
        : null;
    const stepsHitPct =
      targetSteps != null && steps30.length
        ? Math.round((steps30.filter((s) => s >= targetSteps).length / steps30.length) * 100)
        : null;

    // 8. Gym den vs. Rest den
    const gymDays = last30.filter((l) => (l.day_type || 'gym') === 'gym');
    const restDays = last30.filter((l) => l.day_type === 'rest');
    const gymSteps = mean(gymDays.map((l) => num(l.steps)).filter((v) => v != null));
    const restSteps = mean(restDays.map((l) => num(l.steps)).filter((v) => v != null));
    const gymKcal = mean(gymDays.map(getKcal).filter((v) => v != null));
    const restKcal = mean(restDays.map(getKcal).filter((v) => v != null));

    // 9. Všední den vs. Víkend
    const weekdayLogs = last30.filter((l) => l.log_date && !isWeekend(l.log_date));
    const weekendLogs = last30.filter((l) => l.log_date && isWeekend(l.log_date));
    const wdKcal = mean(weekdayLogs.map(getKcal).filter((v) => v != null));
    const weKcal = mean(weekendLogs.map(getKcal).filter((v) => v != null));
    const wdSteps = mean(weekdayLogs.map((l) => num(l.steps)).filter((v) => v != null));
    const weSteps = mean(weekendLogs.map((l) => num(l.steps)).filter((v) => v != null));

    // 10. Energetická hustota dne & nachozené km (30d)
    const energyPer1kPairs = last30
      .map((l) => {
        const k = getKcal(l);
        const s = num(l.steps);
        return k != null && s != null && s >= 1000 ? k / (s / 1000) : null;
      })
      .filter((v) => v != null);
    const avgKcalPer1kSteps = mean(energyPer1kPairs);
    const totalSteps30 = steps30.reduce((a, b) => a + b, 0);
    const estKm30 = totalSteps30 > 0 ? (totalSteps30 * 0.76) / 1000 : null;

    // 11. Spánek
    const sleep30 = last30.map((l) => num(l.sleep_hours)).filter((v) => v != null);
    const sleep7 = last7.map((l) => num(l.sleep_hours)).filter((v) => v != null);
    const avgSleep30 = mean(sleep30);
    const avgSleep7 = mean(sleep7);
    const sleepStd = stdDev(sleep30);
    const goodSleepPct = sleep30.length
      ? Math.round((sleep30.filter((s) => s >= 7.5).length / sleep30.length) * 100)
      : null;

    // 12. Korelace (Pearsonovo r)
    const last60 = logs.slice(-60);
    const carbX = [];
    const carbNextDw = [];
    const sleepX = [];
    const sleepNextDw = [];

    for (let i = 0; i < last60.length - 1; i++) {
      const a = last60[i];
      const b = last60[i + 1];
      if (!a.log_date || !b.log_date) continue;
      if (dayIndexFromDateStr(b.log_date) - dayIndexFromDateStr(a.log_date) !== 1) continue;

      const wa = num(a.weight_kg);
      const wb = num(b.weight_kg);
      if (wa == null || wb == null) continue;
      const dw = wb - wa;

      const ca = num(a.carbs_g);
      if (ca != null) {
        carbX.push(ca);
        carbNextDw.push(dw);
      }
      const sa = num(b.sleep_hours);
      if (sa != null) {
        sleepX.push(sa);
        sleepNextDw.push(dw);
      }
    }
    const rCarbsWeight = pearsonR(carbX, carbNextDw);
    const rSleepWeight = pearsonR(sleepX, sleepNextDw);

    el.statsGrid.innerHTML = [
      `<div class="kpi-card kpi-glow">
        <span class="kpi-label">EWMA trend & voda</span>
        <span class="kpi-value kpi-accent mono">${latestEwma != null ? `${latestEwma.toFixed(2)} kg` : '—'}</span>
        <span class="kpi-sub">${waterDiff != null ? `Dnes ${waterDiff >= 0 ? '+' : ''}${waterDiff.toFixed(2)} kg · ${waterLabel}` : waterLabel}</span>
      </div>`,

      `<div class="kpi-card kpi-glow">
        <span class="kpi-label">Lineární trend (OLS)</span>
        <span class="kpi-value kpi-accent mono">${slopeWeek30 != null ? `${slopeWeek30 >= 0 ? '+' : ''}${slopeWeek30.toFixed(2)} kg/t` : '—'}</span>
        <span class="kpi-sub">${reg30 ? `R² = ${reg30.r2.toFixed(2)}${slopeWeek14 != null ? ` · 14d: ${slopeWeek14 >= 0 ? '+' : ''}${slopeWeek14.toFixed(2)} kg/t` : ''}` : 'Potřeba min. 2 měření'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Adaptivní TDEE (14d / 30d)</span>
        <span class="kpi-value mono">${activeTdee != null ? `${activeTdee.toLocaleString('cs-CZ')} kcal` : '—'}</span>
        <span class="kpi-sub">${tdeeDelta != null ? `14d vs 30d: ${tdeeDelta >= 0 ? '+' : ''}${tdeeDelta} kcal · Bilance ${dailyBalance >= 0 ? '+' : ''}${dailyBalance}` : dailyBalance != null ? `Bilance: ${dailyBalance > 0 ? '+' : ''}${dailyBalance} kcal/d` : 'Potřeba 5+ dnů váhy a kcal'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Dynamické ETA k cíli</span>
        <span class="kpi-value mono">${etaVal}</span>
        <span class="kpi-sub">${etaSub}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Kumulativní bilance (30d)</span>
        <span class="kpi-value mono">${cumBalance30 != null ? `${cumBalance30 > 0 ? '+' : ''}${cumBalance30.toLocaleString('cs-CZ')} kcal` : '—'}</span>
        <span class="kpi-sub">${theoFatKg30 != null ? `Teoreticky ${theoFatKg30 > 0 ? '+' : ''}${theoFatKg30.toFixed(2)} kg tuku (${kcal30.length}d)` : 'Potřeba 5+ dnů dat'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Volatilita váhy (σ & CV)</span>
        <span class="kpi-value mono">${wStd != null ? `±${wStd.toFixed(2)} kg` : '—'}</span>
        <span class="kpi-sub">${wMin != null ? `CV ${wCv.toFixed(2)} % · Rozpětí ${wMin.toFixed(1)}–${wMax.toFixed(1)} kg` : 'Zatím málo měření'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Kalorická adherence (±100)</span>
        <span class="kpi-value mono">${kcalAdhPct != null ? `${kcalAdhPct} %` : '—'}</span>
        <span class="kpi-sub">${kcalMae != null ? `Prům. odchylka (MAE): ±${kcalMae} kcal` : 'Nastav cíl kalorií v profilu'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Plnění bílkovin & kroků</span>
        <span class="kpi-value mono">${protHitPct != null || stepsHitPct != null ? `${protHitPct != null ? protHitPct + '%' : '—'} / ${stepsHitPct != null ? stepsHitPct + '%' : '—'}` : '—'}</span>
        <span class="kpi-sub">30d úspěšnost cíle B / Kroky</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Bílkoviny / kg váhy</span>
        <span class="kpi-value mono">${protPerKg != null ? `${protPerKg.toFixed(2)} g/kg` : '—'}</span>
        <span class="kpi-sub">${avgProt != null ? `Ø ${Math.round(avgProt)} g/d${protPerTargetKg ? ` · ${protPerTargetKg.toFixed(2)} g/kg cíle` : ''}` : 'Zapisuj bílkoviny'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Poměr maker (% kcal)</span>
        <span class="kpi-value mono">${macroKcalSum ? `${pctP}/${pctC}/${pctF}%` : '—'}</span>
        <span class="kpi-sub">${macroKcalSum ? `B ${Math.round(avgP)}g · S ${Math.round(avgC)}g · T ${Math.round(avgF)}g` : 'Zapisuj B / S / T'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Gym vs. Rest (kroky)</span>
        <span class="kpi-value mono">${gymSteps != null || restSteps != null ? `${gymSteps ? (gymSteps / 1000).toFixed(1) + 'k' : '—'} / ${restSteps ? (restSteps / 1000).toFixed(1) + 'k' : '—'}` : '—'}</span>
        <span class="kpi-sub">${gymKcal || restKcal ? `Kcal: ${gymKcal ? Math.round(gymKcal) : '—'} vs. ${restKcal ? Math.round(restKcal) : '—'}` : 'Porovnání dnů (30d)'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Po–Pá vs. Víkend (kcal)</span>
        <span class="kpi-value mono">${wdKcal != null || weKcal != null ? `${wdKcal ? Math.round(wdKcal) : '—'} / ${weKcal ? Math.round(weKcal) : '—'}` : '—'}</span>
        <span class="kpi-sub">${wdSteps || weSteps ? `Kroky: ${wdSteps ? (wdSteps / 1000).toFixed(1) + 'k' : '—'} vs. ${weSteps ? (weSteps / 1000).toFixed(1) + 'k' : '—'}` : 'Víkendový efekt (30d)'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Kvalita & stabilita spánku</span>
        <span class="kpi-value mono">${avgSleep7 != null ? `${avgSleep7.toFixed(1)}h` : avgSleep30 != null ? `${avgSleep30.toFixed(1)}h` : '—'}</span>
        <span class="kpi-sub">${goodSleepPct != null ? `${goodSleepPct} % ≥ 7.5h${sleepStd != null ? ` · σ ±${sleepStd.toFixed(1)}h` : ''}` : 'Zapisuj spánek'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Aktivita & hustota (30d)</span>
        <span class="kpi-value mono">${estKm30 != null ? `${Math.round(estKm30)} km` : '—'}</span>
        <span class="kpi-sub">${avgKcalPer1kSteps != null ? `${Math.round(avgKcalPer1kSteps)} kcal / 1k kroků · BMI ${bmi != null ? bmi.toFixed(1) : '—'}` : bmi != null ? `BMI: ${bmi.toFixed(1)}` : 'Zapisuj kroky'}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Sacharidy → Váha (+1d)</span>
        <span class="kpi-value mono">${rCarbsWeight != null ? `r = ${rCarbsWeight >= 0 ? '+' : ''}${rCarbsWeight.toFixed(2)}` : '—'}</span>
        <span class="kpi-sub">${describeCorr(rCarbsWeight)}</span>
      </div>`,

      `<div class="kpi-card">
        <span class="kpi-label">Spánek → Váha (+1d)</span>
        <span class="kpi-value mono">${rSleepWeight != null ? `r = ${rSleepWeight >= 0 ? '+' : ''}${rSleepWeight.toFixed(2)}` : '—'}</span>
        <span class="kpi-sub">${describeCorr(rSleepWeight)}</span>
      </div>`,
    ].join('');
  }

  function destroyChart(key) {
    if (charts[key]) {
      charts[key].destroy();
      charts[key] = null;
    }
  }

  function renderCharts() {
    if (typeof Chart === 'undefined') return;

    // GRAF 1: Denní váha + EWMA trend + Lineární regrese (OLS) + ±1σ pásmo + cíl (až 60 dní)
    if (el.regCanvas) {
      destroyChart('regression');
      const wLogs = logs.filter((l) => num(l.weight_kg) != null).slice(-60);
      const labels = wLogs.map((l) => shortDate(l.log_date));
      const vals = wLogs.map((l) => num(l.weight_kg));
      const ewmaVals = computeEWMA(vals, 0.25).map((v) => Number(v.toFixed(2)));
      const pts = wLogs.map((l) => ({ x: dayIndexFromDateStr(l.log_date), y: num(l.weight_kg) }));
      const reg = linearRegression(pts);
      const sigma = stdDev(vals) || 0;
      const targetWeight = num(profile?.target_weight_kg);

      const regLine = reg ? pts.map((p) => Number((reg.intercept + reg.slope * p.x).toFixed(2))) : [];
      const upperBand = reg ? regLine.map((v) => Number((v + sigma).toFixed(2))) : [];
      const lowerBand = reg ? regLine.map((v) => Number((v - sigma).toFixed(2))) : [];

      const datasets = [
        {
          label: 'Denní váha (kg)',
          data: vals,
          borderColor: 'rgba(0, 240, 255, 0.65)',
          backgroundColor: 'rgba(0, 240, 255, 0.2)',
          pointRadius: 2.3,
          borderWidth: 1.5,
          tension: 0.2,
        },
        {
          label: 'EWMA trend',
          data: ewmaVals,
          borderColor: '#f472b6',
          borderWidth: 2.4,
          pointRadius: 0,
          tension: 0.35,
          fill: false,
        },
      ];

      if (reg) {
        datasets.push(
          {
            label: 'Lineární trend (OLS)',
            data: regLine,
            borderColor: '#facc15',
            borderDash: [6, 4],
            borderWidth: 2.0,
            pointRadius: 0,
            fill: false,
          },
          {
            label: '+1σ pásmo',
            data: upperBand,
            borderColor: 'rgba(168, 85, 247, 0.35)',
            backgroundColor: 'rgba(168, 85, 247, 0.10)',
            borderWidth: 1,
            pointRadius: 0,
            fill: '+1',
          },
          {
            label: '-1σ pásmo',
            data: lowerBand,
            borderColor: 'rgba(168, 85, 247, 0.35)',
            borderWidth: 1,
            pointRadius: 0,
            fill: false,
          }
        );
      }

      if (targetWeight != null && labels.length) {
        datasets.push({
          label: `Cíl (${targetWeight} kg)`,
          data: labels.map(() => targetWeight),
          borderColor: '#10b981',
          borderDash: [3, 4],
          borderWidth: 1.6,
          pointRadius: 0,
        });
      }

      charts.regression = new Chart(el.regCanvas, {
        type: 'line',
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: '#94a3b8', boxWidth: 11, font: { size: 11 } } },
          },
          scales: {
            x: { ticks: { color: '#94a3b8', maxTicksLimit: 8 }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: { ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(255,255,255,0.05)' } },
          },
        },
      });
    }

    // GRAF 2: Makroživiny po dnech (stacked bar, posledních 21 dní)
    if (el.macrosCanvas) {
      destroyChart('macrosStack');
      const mLogs = logs
        .filter((l) => num(l.protein_g) != null || num(l.carbs_g) != null || num(l.fat_g) != null)
        .slice(-21);

      charts.macrosStack = new Chart(el.macrosCanvas, {
        type: 'bar',
        data: {
          labels: mLogs.map((l) => shortDate(l.log_date)),
          datasets: [
            {
              label: 'Bílkoviny (g)',
              data: mLogs.map((l) => num(l.protein_g) || 0),
              backgroundColor: 'rgba(0, 240, 255, 0.78)',
              borderRadius: 3,
            },
            {
              label: 'Sacharidy (g)',
              data: mLogs.map((l) => num(l.carbs_g) || 0),
              backgroundColor: 'rgba(139, 92, 246, 0.78)',
              borderRadius: 3,
            },
            {
              label: 'Tuky (g)',
              data: mLogs.map((l) => num(l.fat_g) || 0),
              backgroundColor: 'rgba(250, 204, 21, 0.78)',
              borderRadius: 3,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { labels: { color: '#94a3b8', boxWidth: 11, font: { size: 11 } } },
          },
          scales: {
            x: { stacked: true, ticks: { color: '#94a3b8', maxTicksLimit: 8 }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: { stacked: true, ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(255,255,255,0.05)' } },
          },
        },
      });
    }

    // GRAF 3: Průměrný kalorický podíl maker (30d doughnut)
    if (el.pieCanvas) {
      destroyChart('macroPie');
      const last30 = logs.slice(-30);
      const mDays = last30.filter(
        (l) => num(l.protein_g) != null || num(l.carbs_g) != null || num(l.fat_g) != null
      );
      const pKcal = Math.round((mean(mDays.map((l) => num(l.protein_g) || 0)) || 0) * 4);
      const cKcal = Math.round((mean(mDays.map((l) => num(l.carbs_g) || 0)) || 0) * 4);
      const fKcal = Math.round((mean(mDays.map((l) => num(l.fat_g) || 0)) || 0) * 9);
      const hasAny = pKcal + cKcal + fKcal > 0;

      charts.macroPie = new Chart(el.pieCanvas, {
        type: 'doughnut',
        data: {
          labels: hasAny
            ? [`Bílkoviny (${pKcal} kcal)`, `Sacharidy (${cKcal} kcal)`, `Tuky (${fKcal} kcal)`]
            : ['Zatím bez dat'],
          datasets: [
            {
              data: hasAny ? [pKcal, cKcal, fKcal] : [1],
              backgroundColor: hasAny
                ? ['rgba(0, 240, 255, 0.85)', 'rgba(139, 92, 246, 0.85)', 'rgba(250, 204, 21, 0.85)']
                : ['rgba(148, 163, 184, 0.2)'],
              borderColor: '#0c111d',
              borderWidth: 3,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '62%',
          plugins: {
            legend: {
              position: 'bottom',
              labels: { color: '#cbd5e1', boxWidth: 12, padding: 12, font: { size: 11 } },
            },
          },
        },
      });
    }

    // GRAF 4: Týdenní průměry (váha + kroky za posledních 12 týdnů)
    if (el.weeklyCanvas) {
      destroyChart('weekly');
      const byWeek = {};
      logs.forEach((l) => {
        if (!l.log_date) return;
        const wk = getISOWeekLabel(l.log_date);
        if (!byWeek[wk]) byWeek[wk] = { weights: [], steps: [], kcals: [] };
        const w = num(l.weight_kg);
        const s = num(l.steps);
        const k = getKcal(l);
        if (w != null) byWeek[wk].weights.push(w);
        if (s != null) byWeek[wk].steps.push(s);
        if (k != null) byWeek[wk].kcals.push(k);
      });

      const weekKeys = Object.keys(byWeek).sort().slice(-12);
      const wAvgs = weekKeys.map((wk) => {
        const m = mean(byWeek[wk].weights);
        return m != null ? Number(m.toFixed(2)) : null;
      });
      const stepAvgs = weekKeys.map((wk) => {
        const m = mean(byWeek[wk].steps);
        return m != null ? Math.round(m) : null;
      });

      charts.weekly = new Chart(el.weeklyCanvas, {
        type: 'bar',
        data: {
          labels: weekKeys.map((k) => k.split('-')[1]),
          datasets: [
            {
              label: 'Průměr kroků / den',
              data: stepAvgs,
              backgroundColor: 'rgba(16, 185, 129, 0.45)',
              borderColor: '#10b981',
              borderWidth: 1,
              borderRadius: 4,
              yAxisID: 'y1',
            },
            {
              label: 'Týdenní průměr váhy (kg)',
              type: 'line',
              data: wAvgs,
              borderColor: '#00f0ff',
              backgroundColor: '#00f0ff',
              borderWidth: 2.4,
              pointRadius: 3,
              spanGaps: true,
              tension: 0.25,
              yAxisID: 'y',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: '#94a3b8', boxWidth: 11, font: { size: 11 } } },
          },
          scales: {
            x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: { position: 'left', ticks: { color: '#67e8f9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
            y1: { position: 'right', ticks: { color: '#6ee7b7' }, grid: { drawOnChartArea: false } },
          },
        },
      });
    }

    // GRAF 5: Denní kalorická bilance + kumulativní součet (30 dní)
    if (el.balanceCanvas) {
      destroyChart('balance');
      const last30 = logs.slice(-30);
      const refKcal = estimateTdeeForWindow(last30, 5) ?? getTargetKcal(profile);
      const kLogs = last30.filter((l) => getKcal(l) != null);

      const labels = kLogs.map((l) => shortDate(l.log_date));
      const dailyDiffs = refKcal != null ? kLogs.map((l) => Math.round(getKcal(l) - refKcal)) : [];
      let running = 0;
      const cumDiffs = dailyDiffs.map((d) => {
        running += d;
        return running;
      });

      charts.balance = new Chart(el.balanceCanvas, {
        type: 'bar',
        data: {
          labels,
          datasets: [
            {
              label: refKcal != null ? `Denní bilance (vs. ${refKcal} kcal)` : 'Denní bilance',
              data: dailyDiffs,
              backgroundColor: dailyDiffs.map((v) =>
                v <= 0 ? 'rgba(16, 185, 129, 0.72)' : 'rgba(244, 63, 94, 0.72)'
              ),
              borderRadius: 3,
              yAxisID: 'y',
            },
            {
              label: 'Kumulativní bilance (kcal)',
              type: 'line',
              data: cumDiffs,
              borderColor: '#facc15',
              backgroundColor: '#facc15',
              borderWidth: 2.2,
              pointRadius: 2,
              tension: 0.25,
              yAxisID: 'y1',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: '#94a3b8', boxWidth: 11, font: { size: 11 } } },
          },
          scales: {
            x: { ticks: { color: '#94a3b8', maxTicksLimit: 8 }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: { position: 'left', ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(255,255,255,0.05)' } },
            y1: { position: 'right', ticks: { color: '#fde047' }, grid: { drawOnChartArea: false } },
          },
        },
      });
    }

    // GRAF 6: Klouzavé adaptivní TDEE vs. 14d průměr příjmu (posledních 60 dní)
    if (el.tdeeCanvas) {
      destroyChart('tdeeTrend');
      const startIdx = Math.max(0, logs.length - 60);
      const labels = [];
      const tdeeSeries = [];
      const intakeSeries = [];

      for (let i = startIdx; i < logs.length; i++) {
        const cur = logs[i];
        if (!cur?.log_date) continue;
        const winStart = Math.max(0, i - 13);
        const win = logs.slice(winStart, i + 1);
        const tdee = estimateTdeeForWindow(win, 5);
        const kcals = win.map(getKcal).filter((v) => v != null);
        const avgIn = kcals.length >= 4 ? Math.round(mean(kcals)) : null;

        if (tdee != null || avgIn != null) {
          labels.push(shortDate(cur.log_date));
          tdeeSeries.push(tdee);
          intakeSeries.push(avgIn);
        }
      }

      charts.tdeeTrend = new Chart(el.tdeeCanvas, {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: 'Odhad TDEE (14d okno)',
              data: tdeeSeries,
              borderColor: '#a855f7',
              backgroundColor: 'rgba(168, 85, 247, 0.14)',
              borderWidth: 2.3,
              pointRadius: 1.5,
              spanGaps: true,
              tension: 0.3,
              fill: false,
            },
            {
              label: 'Průměrný příjem (14d)',
              data: intakeSeries,
              borderColor: '#00f0ff',
              backgroundColor: 'rgba(0, 240, 255, 0.12)',
              borderWidth: 2,
              borderDash: [5, 4],
              pointRadius: 1.5,
              spanGaps: true,
              tension: 0.3,
              fill: false,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: '#94a3b8', boxWidth: 11, font: { size: 11 } } },
          },
          scales: {
            x: { ticks: { color: '#94a3b8', maxTicksLimit: 8 }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: { ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(255,255,255,0.05)' } },
          },
        },
      });
    }

    // GRAF 7: Profil dnů v týdnu (Po–Ne · Kalorie & Kroky za posledních 60 dní)
    if (el.dowCanvas) {
      destroyChart('dow');
      const dayNames = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
      const buckets = Array.from({ length: 7 }, () => ({ kcals: [], steps: [] }));

      logs.slice(-60).forEach((l) => {
        if (!l.log_date) return;
        const idx = getDayOfWeekMon0(l.log_date);
        const k = getKcal(l);
        const s = num(l.steps);
        if (k != null) buckets[idx].kcals.push(k);
        if (s != null) buckets[idx].steps.push(s);
      });

      const avgKcals = buckets.map((b) => (b.kcals.length ? Math.round(mean(b.kcals)) : null));
      const avgSteps = buckets.map((b) => (b.steps.length ? Math.round(mean(b.steps)) : null));

      charts.dow = new Chart(el.dowCanvas, {
        type: 'bar',
        data: {
          labels: dayNames,
          datasets: [
            {
              label: 'Průměr kcal',
              data: avgKcals,
              backgroundColor: dayNames.map((_, i) =>
                i >= 5 ? 'rgba(244, 114, 182, 0.72)' : 'rgba(59, 130, 246, 0.68)'
              ),
              borderRadius: 5,
              yAxisID: 'y',
            },
            {
              label: 'Průměr kroků',
              type: 'line',
              data: avgSteps,
              borderColor: '#10b981',
              backgroundColor: '#10b981',
              borderWidth: 2.4,
              pointRadius: 3.5,
              spanGaps: true,
              tension: 0.25,
              yAxisID: 'y1',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: '#94a3b8', boxWidth: 11, font: { size: 11 } } },
          },
          scales: {
            x: { ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: { position: 'left', ticks: { color: '#93c5fd' }, grid: { color: 'rgba(255,255,255,0.05)' } },
            y1: { position: 'right', ticks: { color: '#6ee7b7' }, grid: { drawOnChartArea: false } },
          },
        },
      });
    }

    // GRAF 8: Denní odchylky od EWMA trendu (voda / glykogen · posledních 30 vážení)
    if (el.residualsCanvas) {
      destroyChart('residuals');
      const wLogs60 = logs.filter((l) => num(l.weight_kg) != null).slice(-60);
      const vals60 = wLogs60.map((l) => num(l.weight_kg));
      const ewma60 = computeEWMA(vals60, 0.25);
      const allRes = vals60.map((v, i) => Number((v - ewma60[i]).toFixed(2)));

      const sliceStart = Math.max(0, wLogs60.length - 30);
      const labels = wLogs60.slice(sliceStart).map((l) => shortDate(l.log_date));
      const res30 = allRes.slice(sliceStart);
      const sigma = stdDev(res30) || 0;

      const datasets = [
        {
          label: 'Odchylka od EWMA (kg)',
          data: res30,
          backgroundColor: res30.map((v) =>
            v >= 0 ? 'rgba(244, 63, 94, 0.72)' : 'rgba(0, 240, 255, 0.72)'
          ),
          borderRadius: 3,
        },
      ];

      if (sigma > 0.02 && labels.length) {
        datasets.push(
          {
            label: `+1σ (+${sigma.toFixed(2)} kg)`,
            type: 'line',
            data: labels.map(() => Number(sigma.toFixed(2))),
            borderColor: 'rgba(250, 204, 21, 0.55)',
            borderDash: [4, 4],
            borderWidth: 1.3,
            pointRadius: 0,
          },
          {
            label: `-1σ (-${sigma.toFixed(2)} kg)`,
            type: 'line',
            data: labels.map(() => Number((-sigma).toFixed(2))),
            borderColor: 'rgba(250, 204, 21, 0.55)',
            borderDash: [4, 4],
            borderWidth: 1.3,
            pointRadius: 0,
          }
        );
      }

      charts.residuals = new Chart(el.residualsCanvas, {
        type: 'bar',
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: '#94a3b8', boxWidth: 11, font: { size: 11 } } },
          },
          scales: {
            x: { ticks: { color: '#94a3b8', maxTicksLimit: 8 }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: { ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(255,255,255,0.05)' } },
          },
        },
      });
    }
  }

  function renderAll() {
    renderStats();
    renderCharts();
  }

  function bindEvents() {
    if (initializedListeners) return;
    initializedListeners = true;

    const dailyForm = document.getElementById('daily-log-form');
    if (dailyForm) {
      dailyForm.addEventListener('submit', () => {
        setTimeout(() => loadAll(), 650);
      });
    }
    const profileForm = document.getElementById('profile-form');
    if (profileForm) {
      profileForm.addEventListener('submit', () => {
        setTimeout(() => loadAll(), 650);
      });
    }
  }

  return {
    init(supabaseClient, currentUser) {
      db = supabaseClient;
      user = currentUser;
      cacheElements();
      bindEvents();
      loadAll();
    },
    refresh() {
      loadAll();
    },
    onShow() {
      loadAll();
    },
    reset() {
      user = null;
      logs = [];
      profile = null;
      Object.keys(charts).forEach(destroyChart);
    },
  };
})();