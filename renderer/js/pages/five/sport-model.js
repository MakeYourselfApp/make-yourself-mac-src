// Spartan's arithmetic - a line-for-line port of the phone's SportMath, SportStats, SportDots and
// SportFormat (discipline/sport/*.kt). s.sport is the phone's SportLog verbatim, so every number
// here must come out the same as on the phone. Keep them in step.
import { calendarDow, sportDayKey } from './data.js';

export const DAY = 864e5;
export const sod = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
export const addDaysMs = (ms, n) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes()).getTime(); };
const nextDay = ms => addDaysMs(sod(ms), 1);
const daysBetween = (a, b) => Math.round((sod(b) - sod(a)) / DAY);
/** java.util.Calendar weekday of a moment: 1 = Sunday ... 7 = Saturday. */
export const calDow = ms => new Date(ms).getDay() + 1;
/** Monday-first order of Calendar weekdays (SportStats.WEEK_DAYS). */
export const WEEK_DAYS = [2, 3, 4, 5, 6, 7, 1];
const WD_SHORT = { 1: 'Sun', 2: 'Mon', 3: 'Tue', 4: 'Wed', 5: 'Thu', 6: 'Fri', 7: 'Sat' };
const WD_LONG = { 1: 'Sunday', 2: 'Monday', 3: 'Tuesday', 4: 'Wednesday', 5: 'Thursday', 6: 'Friday', 7: 'Saturday' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---------------------------------------------------------------- SportFormat
const group = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export const F = {
  int: v => group(Math.trunc(v)),
  kcal: v => `${group(Math.trunc(v))} kcal`,
  kg(grams, decimals = true) {
    const neg = grams < 0, m = Math.abs(grams), whole = Math.floor(m / 1000), tenth = Math.floor((m % 1000) / 100);
    return `${neg ? '-' : ''}${!decimals || tenth === 0 ? group(whole) : `${group(whole)},${tenth}`} kg`;
  },
  volume(grams) {
    const kg = Math.floor(grams / 1000);
    if (kg < 10000) return `${group(kg)} kg`;
    const t = Math.floor(kg / 1000), tenth = Math.floor((kg % 1000) / 100);
    return tenth === 0 ? `${t} t` : `${t},${tenth} t`;
  },
  distance(m) {
    if (m < 1000) return `${m} m`;
    const km = Math.floor(m / 1000), tenth = Math.floor((m % 1000) / 100);
    return tenth === 0 ? `${group(km)} km` : `${group(km)},${tenth} km`;
  },
  duration(sec) {
    if (sec <= 0) return '—';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), r = min % 60;
    return r === 0 ? `${h} h` : `${h} h ${r}`;
  },
  gramsBare(dg) { const w = Math.trunc(dg / 10), t = dg % 10; return w >= 10 || t === 0 ? group(w) : `${w},${t}`; },
  water(ml) { if (ml < 1000) return `${ml} ml`; const l = Math.floor(ml / 1000), t = Math.floor((ml % 1000) / 100); return t === 0 ? `${l} l` : `${l},${t} l`; },
  setsByReps: (s, r) => (s <= 0 ? '' : r <= 0 ? `${s}×` : `${s}×${r}`),
  shortDay: ms => { const d = new Date(ms); return `${d.getDate()} ${MON[d.getMonth()]}`; },
  longDay: ms => { const d = new Date(ms); return `${WD_LONG[d.getDay() + 1]}, ${d.getDate()} ${MONTH[d.getMonth()]}`; },
  month: ms => { const d = new Date(ms); return `${MONTH[d.getMonth()]} ${d.getFullYear()}`; },
  weekdayShort: dow => WD_SHORT[dow],
  weekdayLong: dow => WD_LONG[dow],
  relativeDay(ms, now = Date.now()) {
    const t = sod(now), d = sod(ms);
    if (d === t) return 'Today';
    if (d === addDaysMs(t, -1)) return 'Yesterday';
    if (d === addDaysMs(t, 1)) return 'Tomorrow';
    const x = new Date(ms);
    return `${WD_SHORT[x.getDay() + 1]}, ${x.getDate()} ${MON[x.getMonth()]}`;
  },
  parseInt: t => { const m = String(t || '').replace(/\s/g, '').match(/^-?\d+/); return m ? parseInt(m[0], 10) : 0; },
  parseKgToGrams(t) { const v = parseFloat(String(t || '').replace(/\s/g, '').replace(',', '.')); return isFinite(v) && v > 0 ? Math.round(v * 1000) : 0; },
  parseKmToMeters(t) { const v = parseFloat(String(t || '').replace(/\s/g, '').replace(',', '.')); return isFinite(v) && v > 0 ? Math.round(v * 1000) : 0; }
};

// ---------------------------------------------------------------- SportMath
const ACTIVITY = { SEDENTARY: 1200, LIGHT: 1375, MODERATE: 1550, HIGH: 1725 };
export const GOAL_DELTA = { LOSE: -550, LEAN: -275, MAINTAIN: 0, GAIN_SLOW: 275, GAIN: 550 };
const complete = p => p.heightCm > 0 && p.weightGrams > 0 && p.birthYear > 0;
export function bmrKcal(p, now = Date.now()) {
  if (!complete(p)) return 0;
  const age = Math.min(120, Math.max(0, new Date(now).getFullYear() - p.birthYear));
  return Math.max(0, Math.trunc(10 * (p.weightGrams / 1000) + 6.25 * p.heightCm - 5 * age + (p.sex === 'MALE' ? 5 : -161)));
}
export function maintenanceKcal(p, now = Date.now()) { const b = bmrKcal(p, now); return b ? Math.trunc(b * (ACTIVITY[p.activity] || 1200) / 1000) : 0; }
export function targetKcal(p, now = Date.now()) {
  if (p.customKcal > 0) return p.customKcal;
  const m = maintenanceKcal(p, now);
  return m ? Math.max(1200, m + (GOAL_DELTA[p.goal] || 0)) : 0;
}
export function burnKcal(metTenths, weightGrams, seconds) {
  if (weightGrams <= 0 || seconds <= 0 || metTenths <= 0) return 0;
  return Math.max(0, Math.trunc(metTenths / 10 * 3.5 * (weightGrams / 1000) / 200 * (seconds / 60)));
}
export const disciplineOf = (log, id) => log.disciplines.find(d => d.id === id) || null;
export function sessionKcal(s, log) {
  if (s.caloriesKcal > 0) return s.caloriesKcal;
  const d = disciplineOf(log, s.disciplineId);
  return d ? burnKcal(d.metTenths, log.profile.weightGrams, s.durationSeconds) : 0;
}
export function setVolumeGrams(set, bodyWeightGrams) {
  if (!set.done || set.reps <= 0) return 0;
  const load = set.loadGrams > 0 ? set.loadGrams : Math.trunc(bodyWeightGrams * 650 / 1000);
  return load > 0 ? load * set.reps : 0;
}
export function oneRepMaxGrams(load, reps) {
  if (load <= 0 || reps <= 0 || reps > 12) return 0;
  return reps === 1 ? load : load + Math.trunc(load * reps / 30);
}
export function macroTargetsDg(kcal, p) {
  if (kcal <= 0) return [0, 0, 0];
  return [Math.trunc(Math.trunc(kcal * p.proteinPercent / 100) * 10 / 4), Math.trunc(Math.trunc(kcal * p.carbsPercent / 100) * 10 / 4), Math.trunc(Math.trunc(kcal * p.fatPercent / 100) * 10 / 9)];
}
export function scaleFood(item, grams) {
  const g = Math.max(0, grams);
  return { name: item.brand ? `${item.name} · ${item.brand}` : item.name, grams: g, kcal: Math.trunc(item.kcalPer100 * g / 100),
    proteinDg: Math.trunc(item.proteinDgPer100 * g / 100), carbsDg: Math.trunc(item.carbsDgPer100 * g / 100), fatDg: Math.trunc(item.fatDgPer100 * g / 100), foodItemId: item.id };
}
export function weightTrendGramsPerWeek(weighIns) {
  if (weighIns.length < 3) return null;
  const s = [...weighIns].sort((a, b) => a.dateMillis - b.dateMillis);
  if ((s[s.length - 1].dateMillis - s[0].dateMillis) / DAY < 4) return null;
  const o = s[0].dateMillis;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  s.forEach(p => { const x = (p.dateMillis - o) / DAY, y = p.grams; sx += x; sy += y; sxy += x * y; sxx += x * x; });
  const n = s.length, den = n * sxx - sx * sx;
  if (!den) return null;
  return Math.trunc(((n * sxy - sx * sy) / den) * 7);
}

// ---------------------------------------------------------------- SportStats
export function rangeFor(period, anchor = Date.now(), offset = 0) {
  const d = new Date(sod(anchor));
  if (period === 'WEEK') {
    const mon = addDaysMs(d.getTime(), -((d.getDay() + 6) % 7) + offset * 7);
    return { start: mon, end: addDaysMs(mon, 7), label: `${F.shortDay(mon)} – ${F.shortDay(addDaysMs(mon, 6))}` };
  }
  if (period === 'MONTH') { const s = new Date(d.getFullYear(), d.getMonth() + offset, 1); return { start: s.getTime(), end: new Date(s.getFullYear(), s.getMonth() + 1, 1).getTime(), label: F.month(s.getTime()) }; }
  if (period === 'YEAR') { const y = d.getFullYear() + offset; return { start: new Date(y, 0, 1).getTime(), end: new Date(y + 1, 0, 1).getTime(), label: String(y) }; }
  return { start: 0, end: Number.MAX_SAFE_INTEGER, label: '' };
}
export const PERIOD_LABEL = { WEEK: 'Week', MONTH: 'Month', YEAR: 'Year', ALL: 'All time' };

export function setName(set, log) {
  if (set.exerciseId) { const e = log.exercises.find(x => x.id === set.exerciseId); if (e) return e.name; }
  return set.exerciseName || null;
}
export function sessionTotals(s, log) {
  const bw = log.profile.weightGrams;
  let reps = 0, vol = 0, hold = 0;
  (s.sets || []).forEach(x => { if (!x.done) return; reps += x.reps; hold += x.holdSeconds || 0; vol += setVolumeGrams(x, bw); });
  return { setsDone: (s.sets || []).filter(x => x.done).length, setsPlanned: (s.sets || []).length, reps, volumeGrams: vol, kcal: sessionKcal(s, log), holdSeconds: hold };
}
export function dayTotals(log, dayMs, now = Date.now()) {
  const start = sod(dayMs), end = nextDay(start);
  const entries = log.foodEntries.filter(e => e.dateMillis >= start && e.dateMillis < end);
  const sessions = log.sessions.filter(s => s.dateMillis >= start && s.dateMillis < end).sort((a, b) => (a.dateMillis - b.dateMillis) || (a.createdAt - b.createdAt));
  const budget = targetKcal(log.profile, now);
  const [pt, ct, ft] = macroTargetsDg(budget, log.profile);
  const t = {
    dayMillis: start, budgetKcal: budget, eatenKcal: entries.reduce((a, e) => a + e.kcal, 0), burnedKcal: sessions.reduce((a, s) => a + sessionTotals(s, log).kcal, 0),
    proteinDg: entries.reduce((a, e) => a + (e.proteinDg || 0), 0), carbsDg: entries.reduce((a, e) => a + (e.carbsDg || 0), 0), fatDg: entries.reduce((a, e) => a + (e.fatDg || 0), 0),
    proteinTargetDg: pt, carbsTargetDg: ct, fatTargetDg: ft, waterMl: log.waterByDay[sportDayKey(start)] || 0, waterTargetMl: log.profile.waterTargetMl,
    sessions, entries, addsWorkout: !!log.profile.addWorkoutCalories
  };
  t.allowanceKcal = t.budgetKcal + (t.addsWorkout ? t.burnedKcal : 0);
  t.remainingKcal = t.allowanceKcal - t.eatenKcal;
  t.hasBudget = t.budgetKcal > 0;
  t.trainedMinutes = Math.floor(sessions.reduce((a, s) => a + s.durationSeconds, 0) / 60);
  return t;
}
export function summarise(log, r) {
  const inR = log.sessions.filter(s => s.dateMillis >= r.start && s.dateMillis < r.end);
  if (!inR.length) return { sessions: 0, activeDays: 0, seconds: 0, volumeGrams: 0, meters: 0, kcal: 0, setsDone: 0, reps: 0, slices: [], avgRpeTenths: 0 };
  let seconds = 0, vol = 0, meters = 0, kcal = 0, setsDone = 0, reps = 0, rpeSum = 0, rpeN = 0;
  const by = new Map();
  inR.forEach(s => {
    const t = sessionTotals(s, log);
    seconds += s.durationSeconds; vol += t.volumeGrams; meters += s.distanceMeters || 0; kcal += t.kcal; setsDone += t.setsDone; reps += t.reps;
    if (s.rpe > 0) { rpeSum += s.rpe; rpeN++; }
    if (!by.has(s.disciplineId)) by.set(s.disciplineId, []);
    by.get(s.disciplineId).push(s);
  });
  const slices = [...by.entries()].map(([id, ss]) => {
    const d = disciplineOf(log, id);
    return d ? { discipline: d, sessions: ss.length, seconds: ss.reduce((a, s) => a + s.durationSeconds, 0), volumeGrams: ss.reduce((a, s) => a + sessionTotals(s, log).volumeGrams, 0),
      meters: ss.reduce((a, s) => a + (s.distanceMeters || 0), 0), kcal: ss.reduce((a, s) => a + sessionTotals(s, log).kcal, 0) } : null;
  }).filter(Boolean).sort((a, b) => b.seconds - a.seconds);
  return { sessions: inR.length, activeDays: new Set(inR.map(s => sod(s.dateMillis))).size, seconds, volumeGrams: vol, meters, kcal, setsDone, reps, slices, avgRpeTenths: rpeN ? Math.trunc(rpeSum * 10 / rpeN) : 0 };
}
export function streakDays(log, now = Date.now()) {
  if (!log.sessions.length) return 0;
  const days = new Set(log.sessions.map(s => sod(s.dateMillis)));
  const today = sod(now);
  let c = days.has(today) ? today : addDaysMs(today, -1);
  if (!days.has(c)) return 0;
  let n = 0;
  while (days.has(c)) { n++; c = addDaysMs(c, -1); }
  return n;
}
export function consistencyPercent(log, r, now = Date.now()) {
  const end = Math.min(r.end, nextDay(now));
  if (end <= r.start) return 0;
  const days = Math.max(1, daysBetween(r.start, end));
  const active = new Set(log.sessions.filter(s => s.dateMillis >= r.start && s.dateMillis < end).map(s => sod(s.dateMillis))).size;
  return Math.max(0, Math.min(100, Math.trunc(active * 100 / days)));
}
// The week plan is hour by hour: a line with a time stands at that time, lines without one follow
// in their own order. Lines with no sport (work, a meal, sleep) are part of the day, not training.
const byTime = (a, b) => ((a.startMinute ?? -1) < 0 ? 1e4 : a.startMinute) - ((b.startMinute ?? -1) < 0 ? 1e4 : b.startMinute) || (a.sortOrder || 0) - (b.sortOrder || 0);
export const planFor = (log, ms) => log.plan.filter(p => p.active !== false && p.disciplineId && p.dayOfWeek === calDow(ms)).sort(byTime);
export const planForWeekday = (log, dow) => log.plan.filter(p => p.dayOfWeek === dow).sort(byTime);
// A ticked task that names a training is that training done (phone twin: util/TrainingTasks.kt).
export const TRAINING_WORDS = ['trening', 'training', 'workout', 'gym', 'siłown', 'silown'];
export function trainingTasks(s, log) {
  const planNames = new Set((log.plan || []).filter(p => p.disciplineId).flatMap(p => planNamesOf(log, p)));
  const names = new Map(s.tasks.map(t => [t.id, (t.name || '').trim().toLowerCase()]));
  const rep = s.completions.filter(c => names.has(c.taskId)).map(c => { const [y, m, d] = c.completionDate.split('-').map(Number); return [new Date(y, m - 1, d).getTime(), names.get(c.taskId)]; });
  const once = s.tasks.filter(t => !t.isRecurring && t.isCompleted && t.completedAt).map(t => [t.completedAt, names.get(t.id)]);
  return [...rep, ...once].filter(([, n]) => planNames.has(n) || TRAINING_WORDS.some(w => n.includes(w)));
}
const planNamesOf = (log, p) => [p.title, (log.disciplines || []).find(d => d.id === p.disciplineId)?.name].map(x => (x || '').trim().toLowerCase()).filter(Boolean);
export function taskMatches(done, log, item, ms) {
  const names = planNamesOf(log, item), day = new Date(ms).toDateString();
  return done.some(([t, n]) => new Date(t).toDateString() === day && (names.includes(n) || TRAINING_WORDS.some(w => n.includes(w))));
}

export function planItemDone(log, item, ms) {
  const start = sod(ms), end = nextDay(start);
  return log.sessions.some(s => s.dateMillis >= start && s.dateMillis < end && (s.planItemId === item.id || s.disciplineId === item.disciplineId));
}
export function weekBars(log, anchor = Date.now()) {
  const d = new Date(sod(anchor));
  const mon = addDaysMs(d.getTime(), -((d.getDay() + 6) % 7));
  const today = sod(Date.now());
  return Array.from({ length: 7 }, (_, i) => {
    const start = addDaysMs(mon, i), end = nextDay(start);
    const ss = log.sessions.filter(s => s.dateMillis >= start && s.dateMillis < end);
    const discs = [...new Map(ss.map(s => [s.disciplineId, disciplineOf(log, s.disciplineId)])).values()].filter(Boolean);
    return { dayMillis: start, label: WD_SHORT[calDow(start)], seconds: ss.reduce((a, s) => a + s.durationSeconds, 0), planned: planFor(log, start).length > 0, isToday: start === today, glyphs: discs.map(x => x.glyph).filter(Boolean) };
  });
}
export function records(log, limit = 8) {
  const best = new Map();
  log.sessions.forEach(s => (s.sets || []).forEach(x => {
    if (!x.done || x.loadGrams <= 0 || x.reps <= 0) return;
    const name = setName(x, log); if (!name) return;
    const e = oneRepMaxGrams(x.loadGrams, x.reps); if (e <= 0) return;
    const cur = best.get(name);
    if (!cur || e > cur.oneRepMaxGrams) best.set(name, { exerciseName: name, oneRepMaxGrams: e, bestSetLoadGrams: x.loadGrams, bestSetReps: x.reps, dateMillis: s.dateMillis });
  }));
  return [...best.values()].sort((a, b) => b.oneRepMaxGrams - a.oneRepMaxGrams).slice(0, limit);
}
export function lastSetFor(log, exerciseId, exerciseName, before) {
  let best = null, date = 0;
  log.sessions.forEach(s => {
    if (s.dateMillis >= before) return;
    (s.sets || []).forEach(x => {
      if (!x.done) return;
      const m = (exerciseId && x.exerciseId === exerciseId) || (!exerciseId && (x.exerciseName || '').toLowerCase() === (exerciseName || '').toLowerCase() && exerciseName);
      if (m && s.dateMillis > date) { date = s.dateMillis; best = x; }
    });
  });
  return best ? [best, date] : null;
}
export function fuelSummary(log, r, now = Date.now()) {
  const inR = log.foodEntries.filter(e => e.dateMillis >= r.start && e.dateMillis < r.end);
  const target = targetKcal(log.profile, now);
  if (!inR.length) return { daysLogged: 0, avgKcal: 0, avgProteinDg: 0, avgCarbsDg: 0, avgFatDg: 0, targetKcal: target, onTargetDays: 0, avgWaterMl: 0, isEmpty: true };
  const by = new Map();
  inR.forEach(e => { const k = sod(e.dateMillis); if (!by.has(k)) by.set(k, []); by.get(k).push(e); });
  let kcal = 0, p = 0, c = 0, f = 0, on = 0;
  by.forEach(list => { const k = list.reduce((a, e) => a + e.kcal, 0); kcal += k; p += list.reduce((a, e) => a + (e.proteinDg || 0), 0); c += list.reduce((a, e) => a + (e.carbsDg || 0), 0); f += list.reduce((a, e) => a + (e.fatDg || 0), 0); if (target > 0 && Math.abs(k - target) <= target / 10) on++; });
  const lo = +sportDayKey(r.start), hi = r.end === Number.MAX_SAFE_INTEGER ? Infinity : +sportDayKey(r.end);
  const water = Object.entries(log.waterByDay).filter(([k]) => +k >= lo && +k < hi).map(([, v]) => v);
  const n = by.size;
  return { daysLogged: n, avgKcal: Math.trunc(kcal / n), avgProteinDg: Math.trunc(p / n), avgCarbsDg: Math.trunc(c / n), avgFatDg: Math.trunc(f / n), targetKcal: target, onTargetDays: on,
    avgWaterMl: water.length ? Math.trunc(water.reduce((a, v) => a + v, 0) / water.length) : 0, isEmpty: false };
}
const sessionLoad = s => { const m = Math.floor(s.durationSeconds / 60); return m <= 0 ? 0 : m * (s.rpe > 0 ? s.rpe : 5); };
export function acwrHundredths(log, now = Date.now()) {
  if (!log.sessions.length) return null;
  const today = nextDay(now);
  if (daysBetween(Math.min(...log.sessions.map(s => s.dateMillis)), today) < 14) return null;
  const load = days => { const from = addDaysMs(today, -days); return log.sessions.filter(s => s.dateMillis >= from && s.dateMillis < today).reduce((a, s) => a + sessionLoad(s), 0); };
  const acute = load(7), chronic = Math.trunc(load(28) / 4);
  return chronic <= 0 ? null : Math.trunc(acute * 100 / chronic);
}
export function acwrVerdict(h) {
  return h < 80 ? 'Backing off. Fine for a deload, a slide if it was not meant to be one.'
    : h <= 130 ? 'In the sweet spot. This is the load your body is keeping up with.'
    : h <= 150 ? 'Ramping. Watch it - this is the week that feels great and costs later.'
    : 'A big jump. Most soft-tissue injuries are booked in a week that looked like this.';
}
export function race(log, period, offset, now = Date.now()) {
  const series = r => {
    const start = r.start === 0 ? (log.sessions.length ? Math.min(...log.sessions.map(s => sod(s.dateMillis))) : sod(now)) : r.start;
    const end = Math.min(r.end === Number.MAX_SAFE_INTEGER ? nextDay(now) : r.end, nextDay(now));
    if (end <= start) return [[], []];
    const days = Math.max(1, daysBetween(start, end));
    const bd = days <= 31 ? 1 : days <= 120 ? 7 : 30;
    const n = Math.max(1, Math.ceil(days / bd));
    const vals = [], labels = [];
    let run = 0;
    for (let i = 0; i < n; i++) {
      const from = addDaysMs(start, i * bd), to = Math.min(addDaysMs(from, bd), end);
      run += log.sessions.filter(s => s.dateMillis >= from && s.dateMillis < to).reduce((a, s) => a + s.durationSeconds, 0) / 60;
      vals.push(run);
      labels.push(bd === 1 ? WD_SHORT[calDow(from)] : String(new Date(from).getDate()));
    }
    return [vals, labels];
  };
  const [nowV, labels] = series(rangeFor(period, now, offset));
  const [before] = series(rangeFor(period, now, offset - 1));
  return { now: nowV, before, labels, nowTotalMinutes: Math.trunc(nowV[nowV.length - 1] || 0), beforeTotalMinutes: Math.trunc(before[nowV.length - 1] ?? before[before.length - 1] ?? 0) };
}
export function energyBalance(log, r, now = Date.now()) {
  const m = maintenanceKcal(log.profile, now);
  if (m <= 0) return null;
  const by = new Map();
  log.foodEntries.filter(e => e.dateMillis >= r.start && e.dateMillis < r.end).forEach(e => { const k = sod(e.dateMillis); by.set(k, (by.get(k) || 0) + e.kcal); });
  if (by.size < 3) return null;
  const intake = Math.trunc([...by.values()].reduce((a, v) => a + v, 0) / by.size);
  const burn = Math.trunc([...by.keys()].reduce((a, d) => a + log.sessions.filter(s => sod(s.dateMillis) === d).reduce((x, s) => x + sessionTotals(s, log).kcal, 0), 0) / by.size);
  const balance = intake - (m + burn);
  return { daysLogged: by.size, avgIntakeKcal: intake, avgBurnKcal: burn, maintenanceKcal: m, balanceKcal: balance, predictedGramsPerWeek: Math.trunc(balance * 7 * 1000 / 7700), measuredGramsPerWeek: weightTrendGramsPerWeek(log.weighIns) };
}
export function consistencyDays(log, r, now = Date.now()) {
  const start = r.start === 0 ? (log.sessions.length ? Math.min(...log.sessions.map(s => sod(s.dateMillis))) : sod(now)) : r.start;
  const end = Math.min(r.end === Number.MAX_SAFE_INTEGER ? nextDay(now) : r.end, nextDay(now));
  if (end <= start) return [];
  const days = Math.min(370, Math.max(1, daysBetween(start, end)));
  const secs = Array.from({ length: days }, (_, i) => { const d = addDaysMs(start, i); return log.sessions.filter(s => s.dateMillis >= d && s.dateMillis < nextDay(d)).reduce((a, s) => a + s.durationSeconds, 0); });
  const longest = Math.max(1, ...secs);
  return secs.map((sec, i) => { const d = addDaysMs(start, i); return { day: d, pct: sec * 100 / longest, trained: sec > 0, planned: planFor(log, d).length > 0 }; });
}
export function insight(log, summary, fuel, streak) {
  if (streak >= 7) return `${streak} days in a row. That is the streak worth protecting.`;
  if (summary.sessions >= 2 && summary.slices.length === 1) return `Everything this period was ${summary.slices[0].discipline.name.toLowerCase()}. One more sport would spread the load.`;
  if (fuel.daysLogged >= 3 && fuel.targetKcal > 0 && fuel.avgKcal < fuel.targetKcal - 400) return `Averaging ${F.int(fuel.targetKcal - fuel.avgKcal)} kcal under target. That is a fast cut, not a sustainable one.`;
  if (fuel.daysLogged >= 3 && fuel.avgProteinDg > 0 && log.profile.weightGrams > 0) {
    const perKg = Math.trunc(fuel.avgProteinDg * 100 / Math.trunc(log.profile.weightGrams / 1000));
    if (perKg >= 1 && perKg <= 119) return `About ${Math.trunc(perKg / 10)},${perKg % 10} g of protein per kg. Under 1,6 g is where strength work stops paying you back.`;
  }
  if (summary.sessions >= 4 && summary.avgRpeTenths >= 85) return `Average effort ${Math.trunc(summary.avgRpeTenths / 10)},${summary.avgRpeTenths % 10} of 10. Every session at that level is how a plan ends in a deload nobody chose.`;
  return null;
}

// ---------------------------------------------------------------- SportDots
export const DOTS_TIERS = [[0, 'Beginner'], [150, 'Novice'], [250, 'Intermediate'], [325, 'Advanced'], [400, 'Elite'], [475, 'World class']];
export const DOTS_MAX = 600;
function dotsCoefficient(kg, sex) {
  if (sex === 'FEMALE') { const x = Math.min(150, Math.max(40, kg)); return 500 / (-0.0000010706 * x ** 4 + 0.0005158568 * x ** 3 - 0.1126655495 * x * x + 13.6175032 * x - 57.96288); }
  const x = Math.min(210, Math.max(40, kg));
  return 500 / (-0.000001093 * x ** 4 + 0.0007391293 * x ** 3 - 0.1918759221 * x * x + 24.0900756 * x - 307.75076);
}
const norm = v => v.toLowerCase().normalize('NFD').replace(/\p{Mn}+/gu, '').replace(/ł/g, 'l').replace(/[^a-z0-9 ]/g, ' ').replace(/ +/g, ' ').trim();
export function liftOf(raw) {
  const n = norm(raw), has = (...w) => w.some(x => n.includes(x));
  if (has('squat', 'przysiad', 'kniebeuge', 'drep', 'sentadilla', 'accosciata') && !has('front', 'przedni', 'split', 'bulgar', 'goblet', 'jump', 'pistol', 'hack', 'sissy', 'overhead', 'zercher', 'wykrok', 'frontal', 'anteriore', 'avant', 'bulgaro', 'bulgare')) return 'SQUAT';
  if (has('bench', 'wyciskanie sztangi lezac', 'wyciskanie lezac', 'bankdrucken', 'banca', 'panca piana', 'developpe couche', 'tlak na lavic', 'tlak v lahu') && !has('incline', 'decline', 'dumbbell', 'hantl', 'skos', 'close', 'schrag', 'inclin', 'declin', 'manubri', 'halter', 'jednoruc', 'machine', 'maszyn')) return 'BENCH';
  if (has('deadlift', 'martwy ciag', 'kreuzheben', 'mrtvy tah', 'peso muerto', 'stacco', 'souleve de terre') && !has('romanian', 'rdl', 'stiff', 'single', 'rumun', 'ruman', 'rumano', 'rumeno', 'roumain', 'trap', 'hex', 'prostych', 'jednonoz', 'gestreckt')) return 'DEADLIFT';
  return null;
}
export function dots(log, now = Date.now()) {
  const since = now - 180 * DAY;
  const best = {};
  log.sessions.forEach(s => {
    if (s.dateMillis < since || s.dateMillis > now + DAY) return;
    (s.sets || []).forEach(x => {
      if (!x.done || x.loadGrams <= 0 || x.reps <= 0) return;
      const name = setName(x, log); if (!name) return;
      const lift = liftOf(name); if (!lift) return;
      const e = oneRepMaxGrams(x.loadGrams, x.reps); if (e <= 0) return;
      if (!best[lift] || e > best[lift].oneRepMaxGrams) best[lift] = { oneRepMaxGrams: e, name, dateMillis: s.dateMillis };
    });
  });
  const newest = [...log.weighIns].sort((a, b) => b.dateMillis - a.dateMillis)[0];
  const bw = newest?.grams > 0 ? newest.grams : log.profile.weightGrams;
  const total = Object.values(best).reduce((a, b) => a + b.oneRepMaxGrams, 0);
  const coef = bw > 0 ? dotsCoefficient(bw / 1000, log.profile.sex) : 0;
  const score = bw > 0 && total > 0 ? total / 1000 * coef : null;
  const tierIdx = score == null ? -1 : DOTS_TIERS.reduce((k, t, i) => (score >= t[0] ? i : k), 0);
  const n = Object.keys(best).length;
  const next = tierIdx >= 0 && tierIdx < DOTS_TIERS.length - 1 ? [DOTS_TIERS[tierIdx + 1], Math.max(0, Math.trunc(DOTS_TIERS[tierIdx + 1][0] / coef * 1000) - total)] : null;
  return { lifts: best, bodyWeightGrams: bw, score, totalGrams: total, tier: tierIdx >= 0 ? DOTS_TIERS[tierIdx][1] : null, partial: n >= 1 && n <= 2,
    missing: ['SQUAT', 'BENCH', 'DEADLIFT'].filter(l => !best[l]), next };
}

// ---------------------------------------------------------------- defaults the phone seeds
const ex = (name, disc, muscle, i) => ({ id: 'se_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name, disciplineId: disc, muscle, builtIn: true, sortOrder: i });
export const EXERCISE_SEEDS = [
  ['Bench press', 'sd_gym', 'Chest'], ['Incline bench press', 'sd_gym', 'Chest'], ['Dumbbell press', 'sd_gym', 'Chest'], ['Cable fly', 'sd_gym', 'Chest'],
  ['Overhead press', 'sd_gym', 'Shoulders'], ['Lateral raise', 'sd_gym', 'Shoulders'], ['Face pull', 'sd_gym', 'Shoulders'], ['Deadlift', 'sd_gym', 'Back'],
  ['Barbell row', 'sd_gym', 'Back'], ['Lat pulldown', 'sd_gym', 'Back'], ['Seated row', 'sd_gym', 'Back'], ['Back squat', 'sd_gym', 'Legs'], ['Front squat', 'sd_gym', 'Legs'],
  ['Romanian deadlift', 'sd_gym', 'Legs'], ['Leg press', 'sd_gym', 'Legs'], ['Leg curl', 'sd_gym', 'Legs'], ['Calf raise', 'sd_gym', 'Legs'], ['Barbell curl', 'sd_gym', 'Arms'],
  ['Hammer curl', 'sd_gym', 'Arms'], ['Triceps pushdown', 'sd_gym', 'Arms'], ['Skull crusher', 'sd_gym', 'Arms'], ['Hanging leg raise', 'sd_gym', 'Core'], ['Cable crunch', 'sd_gym', 'Core'],
  ['Pull-up', 'sd_calisthenics', 'Back'], ['Chin-up', 'sd_calisthenics', 'Back'], ['Push-up', 'sd_calisthenics', 'Chest'], ['Diamond push-up', 'sd_calisthenics', 'Arms'],
  ['Dip', 'sd_calisthenics', 'Chest'], ['Pike push-up', 'sd_calisthenics', 'Shoulders'], ['Muscle-up', 'sd_calisthenics', 'Back'], ['Pistol squat', 'sd_calisthenics', 'Legs'],
  ['Nordic curl', 'sd_calisthenics', 'Legs'], ['L-sit', 'sd_calisthenics', 'Core'], ['Plank', 'sd_calisthenics', 'Core'], ['Hollow hold', 'sd_calisthenics', 'Core'],
  ['Dead hang', 'sd_calisthenics', 'Grip'], ['Hamstring stretch', 'sd_stretching', 'Legs'], ['Hip flexor stretch', 'sd_stretching', 'Hips'], ['Pigeon pose', 'sd_stretching', 'Hips'],
  ['Thoracic rotation', 'sd_stretching', 'Back'], ['Shoulder dislocate', 'sd_stretching', 'Shoulders'], ['Couch stretch', 'sd_stretching', 'Legs']
].map((e, i) => ex(e[0], e[1], e[2], i));
const fd = (name, kcal, p, c, fat, servingName = '', servingGrams = 0) => ({ id: 'sf_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name, brand: '', kcalPer100: kcal, proteinDgPer100: p, carbsDgPer100: c, fatDgPer100: fat, servingName, servingGrams, builtIn: true, useCount: 0, lastUsedAt: 0 });
export const FOOD_SEEDS = [
  fd('Chicken breast', 165, 310, 0, 36, 'fillet', 150), fd('Chicken thigh', 209, 260, 0, 109), fd('Beef mince 5%', 137, 214, 0, 50), fd('Beef steak', 271, 253, 0, 190),
  fd('Pork loin', 242, 276, 0, 140), fd('Turkey breast', 135, 300, 0, 7), fd('Salmon', 208, 200, 0, 130, 'fillet', 150), fd('Cod', 82, 179, 0, 7), fd('Tuna in water', 116, 260, 0, 10, 'tin', 120),
  fd('Egg', 143, 126, 7, 95, '1 egg', 50), fd('Egg white', 52, 109, 7, 2, '1 white', 33), fd('Whey protein', 400, 800, 80, 60, 'scoop', 30), fd('Cottage cheese', 98, 110, 34, 43, 'tub', 200),
  fd('Greek yoghurt 2%', 73, 100, 39, 19, 'tub', 150), fd('Skyr', 63, 110, 40, 2, 'tub', 150), fd('Tofu', 76, 81, 19, 48), fd('Lentils cooked', 116, 90, 200, 4), fd('Chickpeas cooked', 164, 89, 274, 26),
  fd('Black beans cooked', 132, 89, 239, 5), fd('White rice cooked', 130, 27, 280, 3), fd('Brown rice cooked', 123, 27, 257, 10), fd('Pasta cooked', 131, 50, 250, 11), fd('Potato boiled', 87, 20, 200, 1),
  fd('Sweet potato baked', 90, 20, 207, 2), fd('Oats', 389, 169, 663, 69, 'portion', 60), fd('Bread wholemeal', 247, 130, 411, 34, 'slice', 35), fd('Bread white', 265, 90, 490, 32, 'slice', 30),
  fd('Rice cake', 387, 82, 816, 28, '1 cake', 9), fd('Tortilla wrap', 310, 85, 500, 75, '1 wrap', 60), fd('Buckwheat cooked', 92, 34, 200, 6), fd('Couscous cooked', 112, 38, 232, 2), fd('Honey', 304, 3, 824, 0, 'tsp', 7),
  fd('Olive oil', 884, 0, 0, 1000, 'tbsp', 14), fd('Butter', 717, 9, 1, 810, 'tsp', 5), fd('Peanut butter', 588, 250, 200, 500, 'tbsp', 16), fd('Almonds', 579, 212, 217, 499, 'handful', 30),
  fd('Walnuts', 654, 152, 137, 654, 'handful', 30), fd('Avocado', 160, 20, 85, 147, 'half', 100), fd('Cheddar', 403, 250, 13, 331, 'slice', 25), fd('Mozzarella', 280, 280, 31, 170),
  fd('Milk 2%', 50, 34, 48, 20, 'glass', 250), fd('Milk skimmed', 34, 34, 50, 1, 'glass', 250), fd('Orange juice', 45, 7, 104, 2, 'glass', 250), fd('Beer', 43, 5, 36, 0, '500 ml', 500),
  fd('Banana', 89, 11, 228, 3, '1 medium', 120), fd('Apple', 52, 3, 138, 2, '1 medium', 180), fd('Blueberries', 57, 7, 145, 3, 'handful', 80), fd('Orange', 47, 9, 118, 1, '1 medium', 150),
  fd('Broccoli', 34, 28, 70, 4), fd('Spinach', 23, 29, 36, 4), fd('Tomato', 18, 9, 39, 2), fd('Cucumber', 15, 7, 36, 1), fd('Mixed salad', 17, 14, 30, 2), fd('Pizza', 266, 110, 330, 100, 'slice', 110),
  fd('Burger', 295, 170, 240, 140), fd('Fries', 312, 34, 411, 149, 'portion', 150), fd('Chocolate bar', 535, 78, 594, 300, 'bar', 45), fd('Ice cream', 207, 35, 240, 110, 'scoop', 60), fd('Crisps', 536, 65, 530, 348, 'small bag', 40)
];
export const GLYPH_CHOICES = ['🏋', '🤸', '🚴', '🏃', '🏊', '🧘', '🚶', '⚡', '🥊', '🚣', '⚽', '🏀', '🎾', '🏐', '🏓', '🧗', '⛷', '🛹', '🥋', '🤾', '🕉', '💪', '🦵', '🫀', '🔥', '⛰', '🏹', '🛶', '🏸'];
export { calendarDow };
