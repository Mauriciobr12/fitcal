// Cálculos de nutrición y actividad. Todas las unidades: kg, cm, km/h, kcal, ml.

export const KCAL_PER_KG = 7700;

export const ACTIVITY = {
  sedentario: { f: 1.2, label: 'Sedentario', desc: 'Trabajo de escritorio, poco movimiento' },
  ligero: { f: 1.375, label: 'Ligero', desc: 'Entrenas 1–3 días por semana' },
  moderado: { f: 1.55, label: 'Moderado', desc: 'Entrenas 3–5 días por semana' },
  activo: { f: 1.725, label: 'Muy activo', desc: 'Entrenas 6–7 días o trabajo físico' },
};

export const PACES = [
  { v: 0.25, label: 'Suave', desc: '0,25 % de tu peso por semana' },
  { v: 0.5, label: 'Recomendado', desc: '0,5 % de tu peso por semana' },
  { v: 0.75, label: 'Rápido', desc: '0,75 % de tu peso por semana' },
  { v: 1, label: 'Agresivo', desc: '1 % de tu peso por semana' },
];

export const r0 = (n) => Math.round(n || 0);
export const r1 = (n) => Math.round((n || 0) * 10) / 10;

export function pad(n) { return String(n).padStart(2, '0'); }
export function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(k, n) { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); }
export function daysBetween(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 86400000); }

export function age(profile) { return new Date().getFullYear() - (profile.birthYear || 1990); }

export function latestWeight(state) {
  const w = [...state.weights].sort((a, b) => a.date.localeCompare(b.date));
  return w.length ? w[w.length - 1].kg : state.profile.startWeight;
}

// Mifflin-St Jeor
export function bmr(profile, kg) {
  const base = 10 * kg + 6.25 * profile.heightCm - 5 * age(profile);
  return profile.sex === 'm' ? base + 5 : base - 161;
}

export function strideM(profile) {
  return (profile.heightCm * (profile.sex === 'm' ? 0.415 : 0.413)) / 100;
}

// ACSM: caminar (<8 km/h) y correr. Devuelve kcal netas (sin el gasto en reposo, que ya cuenta el metabolismo basal).
export function cardioKcal({ speed, incline = 0, min }, kg) {
  if (!speed || !min || !kg) return 0;
  const S = (speed * 1000) / 60; // m/min
  const G = (incline || 0) / 100;
  const vo2 = speed < 8 ? 0.1 * S + 1.8 * S * G + 3.5 : 0.2 * S + 0.9 * S * G + 3.5;
  return Math.max(0, ((vo2 - 3.5) * kg / 1000) * 5 * min);
}

// Actividades por intensidad (METs del Compendium of Physical Activities)
export const MET_ACTIVITIES = {
  bici_estatica: { suave: 3.5, moderada: 6.8, intensa: 8.8 },
  bici_exterior: { suave: 4.0, moderada: 8.0, intensa: 10.0 },
  escaleras: { suave: 4.0, moderada: 6.0, intensa: 8.8 },
  sexo: { suave: 1.3, moderada: 1.8, intensa: 2.8 },
};
// kcal netas (se resta el gasto en reposo, que ya cuenta el metabolismo basal)
export function metKcal(met, min, kg) {
  if (!met || !min || !kg) return 0;
  return Math.max(0, (met - 1) * kg * (min / 60));
}
const STAIR_SPM = { suave: 60, moderada: 80, intensa: 100 };

export function sessionSteps(ex, profile) {
  if (ex.type === 'escaleras' && ex.min) return ex.min * (STAIR_SPM[ex.intensity] || 80);
  if (!['caminadora', 'caminata', 'correr'].includes(ex.type) || !ex.speed || !ex.min) return 0;
  const meters = (ex.speed * 1000 / 60) * ex.min;
  const stride = ex.type === 'correr' ? strideM(profile) * 1.6 : strideM(profile);
  return meters / stride;
}

// Calorías netas de los pasos, descontando los pasos que ya se registraron como cardio.
export function stepsKcal(day, profile, kg) {
  if (!day || !day.steps) return 0;
  const already = (day.exercises || []).reduce((s, e) => s + sessionSteps(e, profile), 0);
  const steps = Math.max(0, day.steps - already);
  const km = (steps * strideM(profile)) / 1000;
  return 0.5 * kg * km;
}

export function burned(day, profile, kg) {
  if (!day) return { steps: 0, exercise: 0, total: 0 };
  const steps = stepsKcal(day, profile, kg);
  const exercise = (day.exercises || []).reduce((s, e) => s + (e.kcal || 0), 0);
  return { steps, exercise, total: steps + exercise };
}

export function dayTotals(day) {
  const t = { kcal: 0, p: 0, c: 0, f: 0 };
  for (const it of (day && day.foods) || []) { t.kcal += it.kcal || 0; t.p += it.p || 0; t.c += it.c || 0; t.f += it.f || 0; }
  return t;
}

// Peso de tendencia (media móvil exponencial) por día
export function weightTrend(weights) {
  const w = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  if (!w.length) return [];
  const out = []; let t = w[0].kg;
  for (const x of w) { t = t + 0.25 * (x.kg - t); out.push({ date: x.date, kg: x.kg, trend: t }); }
  return out;
}

function trendAt(trend, key) {
  let v = null;
  for (const x of trend) { if (x.date <= key) v = x.trend; else break; }
  return v;
}

export function maintenance(state) {
  const { profile } = state;
  const kg = latestWeight(state);
  const B = bmr(profile, kg);
  const today = dateKey();

  // 1) Fórmula: metabolismo basal × 1,2 + actividad medida; si no hay datos de actividad, factor de actividad elegido.
  let activityDays = 0, burnedSum = 0;
  for (let i = 1; i <= 7; i++) {
    const d = state.days[addDays(today, -i)];
    if (d && (d.steps || (d.exercises && d.exercises.length))) { activityDays++; burnedSum += burned(d, profile, kg).total; }
  }
  const formula = activityDays >= 3
    ? B * 1.2 + burnedSum / activityDays
    : B * (ACTIVITY[profile.activity] || ACTIVITY.ligero).f;
  const formulaSource = activityDays >= 3 ? 'actividad' : 'factor';

  // 2) Adaptativo: lo que comes frente a cómo cambia tu peso (últimos 28 días)
  const trend = weightTrend(state.weights);
  let loggedDays = 0, intake = 0, first = null, burnedLogged = 0;
  for (let i = 28; i >= 1; i--) {
    const k = addDays(today, -i);
    const d = state.days[k];
    const t = dayTotals(d);
    if (d && d.foods && d.foods.length && t.kcal > 600) { loggedDays++; intake += t.kcal; burnedLogged += burned(d, profile, kg).total; if (!first) first = k; }
  }
  let adaptive = null, weight = 0;
  if (loggedDays >= 10 && first && trend.length >= 3) {
    const start = trendAt(trend, first) ?? trend[0].trend;
    const end = trendAt(trend, addDays(today, -1));
    const span = Math.max(7, daysBetween(first, today));
    if (start != null && end != null && daysBetween(trend[0].date, today) >= 14) {
      const tdee = intake / loggedDays - ((end - start) * KCAL_PER_KG) / span;
      adaptive = Math.min(Math.max(tdee, B * 1.1), B * 2.5);
      weight = Math.min(1, loggedDays / 28);
    }
  }
  const value = adaptive != null ? adaptive * weight + formula * (1 - weight) : formula;
  // Mantenimiento "sin ejercicio" (para el objetivo según actividad del día): al gasto real se le quita
  // lo que en promedio quemaste con pasos y entrenos, y luego cada día se suma lo quemado ese día.
  const restFormula = B * 1.2;
  let rest = restFormula;
  if (adaptive != null) {
    const adaptiveRest = Math.max(adaptive - burnedLogged / loggedDays, B * 1.1);
    rest = adaptiveRest * weight + restFormula * (1 - weight);
  }
  return { value: r0(value), rest: r0(rest), bmr: r0(B), formula: r0(formula), formulaSource, adaptive: adaptive && r0(adaptive), adaptiveWeight: weight, loggedDays };
}

export function plan(state, dayK = dateKey()) {
  const { profile } = state;
  const kg = latestWeight(state);
  const m = state._m || maintenance(state);
  const dynamic = profile.targetMode === 'actividad';
  const goal = profile.goalWeight || kg;
  const diff = kg - goal;
  let mode = 'mantener', daily = 0, weeklyKg = 0;
  if (diff > 0.5) {
    mode = 'perder';
    weeklyKg = (profile.pace || 0.5) / 100 * kg;
    daily = Math.min((weeklyKg * KCAL_PER_KG) / 7, 1000, m.value * 0.25);
    weeklyKg = (daily * 7) / KCAL_PER_KG;
  } else if (diff < -0.5) {
    mode = 'ganar';
    weeklyKg = 0.25 / 100 * kg;
    daily = -Math.min((weeklyKg * KCAL_PER_KG) / 7, 400);
  }
  const floor = profile.sex === 'm' ? 1500 : 1200;
  let floored = false;
  const burnedDay = dynamic ? burned(state.days[dayK], profile, kg).total : 0;
  let target, baseTarget;
  if (!dynamic) {
    target = m.value - daily;
    if (target < floor) { target = floor; floored = true; daily = m.value - target; weeklyKg = Math.max(0, (daily * 7) / KCAL_PER_KG); }
    baseTarget = target;
  } else {
    baseTarget = Math.max(floor, m.rest - daily);
    target = Math.max(floor, m.rest + burnedDay - daily);
    floored = m.rest - daily < floor;
  }
  target = Math.round(target / 10) * 10;
  baseTarget = Math.round(baseTarget / 10) * 10;

  const weeks = weeklyKg > 0 ? Math.abs(diff) / weeklyKg : null;
  const eta = weeks ? addDays(dateKey(), Math.ceil(weeks * 7)) : null;

  // Macros: proteína 1,8 g/kg (con tope), grasa 27 %, resto carbohidratos
  const pKg = Math.min(kg, goal + 15);
  const p = Math.min(1.8 * pKg, 220);
  const f = (target * 0.27) / 9;
  const c = Math.max(0, (target - p * 4 - f * 9) / 4);
  return {
    kg, goal, diff, mode, maintenance: m, target, baseTarget, burnedDay, dynamic, dailyDelta: r0(daily), weeklyDelta: r0(daily * 7),
    weeklyKg: r1(weeklyKg * 100) / 100, weeks, eta, floored,
    macros: { p: r0(p), c: r0(c), f: r0(f) },
  };
}

export function waterGoal(state, day) {
  if (state.profile.waterGoal) return state.profile.waterGoal;
  const kg = latestWeight(state);
  const exMin = ((day && day.exercises) || []).reduce((s, e) => s + (e.min || 0), 0);
  return Math.round((35 * kg + 12 * exMin) / 50) * 50;
}

// Método de la Marina de EE. UU. (cm)
export function bodyFat(profile, m) {
  if (!m || !m.waist || !m.neck) return null;
  const h = profile.heightCm;
  let v;
  if (profile.sex === 'm') {
    if (m.waist <= m.neck) return null;
    v = 495 / (1.0324 - 0.19077 * Math.log10(m.waist - m.neck) + 0.15456 * Math.log10(h)) - 450;
  } else {
    if (!m.hip || m.waist + m.hip <= m.neck) return null;
    v = 495 / (1.29579 - 0.35004 * Math.log10(m.waist + m.hip - m.neck) + 0.221 * Math.log10(h)) - 450;
  }
  return v > 2 && v < 70 ? r1(v) : null;
}

// Números que vienen de Atajos en formato local: "8.430", "1.320,5", "320.45"
export function parseLocaleNumber(s) {
  if (s == null) return null;
  const mm = String(s).match(/\d[\d.,\s]*/);
  if (!mm) return null;
  s = mm[0].replace(/\s/g, '').replace(/[.,]$/, '');
  if (!s) return null;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > -1 && ld > -1) {
    s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lc > -1) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (ld > -1) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

export function parseHealthClipboard(text) {
  if (!text) return null;
  // Formatos aceptados: FITCAL|pasos|kcal  o  FITCAL|fecha|pasos|kcal (si la fecha no es yyyy-MM-dd se usa hoy)
  const line = String(text).split('\n').find((l) => /FITCAL/i.test(l));
  if (!line) return null;
  const parts = line.slice(line.toUpperCase().indexOf('FITCAL') + 6).split('|').map((x) => x.trim());
  if (parts[0] === '') parts.shift();
  let date = dateKey(), stepsS, kcalS;
  if (parts.length >= 3) { const iso = parts[0].match(/\d{4}-\d{2}-\d{2}/); if (iso) date = iso[0]; [, stepsS, kcalS] = parts; }
  else [stepsS, kcalS] = parts;
  const steps = parseLocaleNumber(stepsS);
  const kcal = parseLocaleNumber(kcalS);
  if (steps == null && kcal == null) return null;
  return { date, steps: steps != null ? Math.round(steps) : null, hevyKcal: kcal != null ? Math.round(kcal) : null };
}

// Agua que aportan bebidas y líquidos (ml). Se usa cuando la IA no la indicó.
const WATER_RULES = [
  [/\bagua\b(?!\s*de\s*coco)|agua\s*con\s*gas|soda\b/i, 1],
  [/caf[eé]|tinto|espresso|americano|capuccino|cappuccino|latte|\bt[eé]\b|aromática|aromatica|infusi[oó]n|tisana|agua\s*de\s*panela|aguapanela/i, 0.97],
  [/caldo|consom[eé]|sopa|crema\s+de\b|sancocho|ajiaco|mazamorra/i, 0.88],
  [/gaseosa|refresco|cola\b|cerveza|bebida|electrolit|hidratante|gatorade|powerade|agua\s*de\s*coco/i, 0.92],
  [/jugo|zumo|limonada|naranjada|lulada|refajo/i, 0.88],
  [/leche|kumis|k[eé]fir|yogur(t)?\s*(bebible|l[ií]quido)|bebida\s*de\s*(almendra|avena|soya|soja)/i, 0.88],
  [/batido|smoothie|malteada|chocolate\s*(caliente|en\s*leche)|avena\s*(l[ií]quida|en\s*leche)|colada/i, 0.8],
];
export function guessWater(name, grams) {
  if (!name || !grams) return 0;
  for (const [re, f] of WATER_RULES) if (re.test(name)) return grams * f;
  return 0;
}
export function itemWater(it) { return it && it.w != null ? it.w : guessWater(it?.name, it?.grams); }
export function foodWater(f) {
  if (!f) return 0;
  if (f.water != null) return f.water;
  if (f.items && f.items.length) return f.items.reduce((s, it) => s + itemWater(it), 0) * (f.portion || 1);
  return guessWater(f.name, f.grams);
}
export function dayWater(day) {
  const manual = (day && day.water) || 0;
  const foods = ((day && day.foods) || []).reduce((s, f) => s + foodWater(f), 0);
  return { manual, foods: Math.round(foods), total: Math.round(manual + foods) };
}

export function mealForTime(d = new Date()) {
  const h = d.getHours();
  if (h < 11) return 'desayuno';
  if (h < 16) return 'almuerzo';
  if (h < 18) return 'snack';
  return 'cena';
}
