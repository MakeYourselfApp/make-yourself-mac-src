// The numbers - a line-for-line port of the phone's SuccessStatsCalculator and the Dashboard's
// streak, so the laptop and the phone agree on every percentage.
//
// Days are stepped with setDate(), never by adding 24 h: DST days are 23 or 25 hours long
// (the phone learnt that the hard way - see util/DayMath.kt).

export const pad = n => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
export const endOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - 1;
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** 1 = Monday ... 7 = Sunday, the phone's daysOfWeek convention. */
export const isoDow = d => (d.getDay() === 0 ? 7 : d.getDay());
export const fromKey = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };

export function rangeDays(range, previous = false, now = new Date()) {
  if (range === 'day') return [previous ? addDays(now, -1) : now];
  if (range === 'week') {
    const start = addDays(now, previous ? -13 : -6);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }
  // The Dashboard's "1 Month" is the phone's: as many days as this month has, ending today.
  if (range === 'lastmonth') {
    const len = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return Array.from({ length: len }, (_, i) => addDays(now, i + 1 - len * (previous ? 2 : 1)));
  }
  if (range === 'month') {
    const first = new Date(now.getFullYear(), now.getMonth() + (previous ? -1 : 0), 1);
    const len = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return Array.from({ length: len }, (_, i) => addDays(first, i));
  }
  if (range === 'year') {
    const first = new Date(now.getFullYear() - (previous ? 1 : 0), 0, 1);
    const len = Math.round((new Date(first.getFullYear() + 1, 0, 1) - first) / 864e5);
    return Array.from({ length: len }, (_, i) => addDays(first, i));
  }
  return [now];
}

function completionIndex(state) {
  const map = new Map();
  for (const c of state.completions) {
    if (!map.has(c.completionDate)) map.set(c.completionDate, new Set());
    map.get(c.completionDate).add(c.taskId);
  }
  return map;
}

export function makeDayInfo(state) {
  const completions = completionIndex(state);
  const progressByDate = new Map(state.progress.map(p => [p.date, p]));
  const today = dayKey();
  const recurring = state.tasks.filter(t => t.isRecurring);
  const oneTime = state.tasks.filter(t => !t.isRecurring);

  return function dayInfo(date) {
    const key = dayKey(date);
    const dayStart = startOfDay(date);
    const dayEnd = endOfDay(date);
    const dow = isoDow(date);
    const done = completions.get(key) || new Set();
    const isExtra = t => t.taskType === 'EXTRA_1_PERCENT';
    const onDay = t => (t.daysOfWeek || []).includes(dow) && t.createdAt <= dayEnd;
    const fallsOn = t => {
      const anchor = t.isCompleted ? (t.completedAt || t.createdAt) : t.createdAt;
      return anchor >= dayStart && anchor <= dayEnd;
    };
    const doneRecurring = t => done.has(t.id) || (t.isCompleted && t.completedAt >= dayStart && t.completedAt <= dayEnd);

    const habits = recurring.filter(t => !isExtra(t) && onDay(t));
    // TODAY = the phone's rule (DashboardFragment): every one-time task not dated forward that is
    // still open, plus those ticked today. Unfinished tasks carry over until they are done - the
    // Tasks page lists them, so the percentage must count them too. Laptop used to count only
    // tasks created today, so the two apps showed different numbers for the same day.
    const todayOnce = t => t.createdAt <= dayEnd && (!t.isCompleted || (t.completedAt >= dayStart && t.completedAt <= dayEnd));
    const forDay = key === today ? todayOnce : fallsOn;
    const regularOnce = oneTime.filter(t => !isExtra(t) && forDay(t));
    const extraOnce = oneTime.filter(t => isExtra(t) && forDay(t));
    const extraRecurring = recurring.filter(t => isExtra(t) && onDay(t));

    const total = habits.length + regularOnce.length;
    const completed = habits.filter(doneRecurring).length + regularOnce.filter(t => t.isCompleted).length;
    const hasExtra = extraOnce.some(t => t.isCompleted) || extraRecurring.some(doneRecurring) || !!state.extraOnePercent[key];

    let pct = total > 0 ? (completed / total) * 100 + (hasExtra ? 1 : 0) : (hasExtra ? 1 : 0);
    let totalTasks = total + extraOnce.length + extraRecurring.length;
    let completedTasks = completed + extraOnce.filter(t => t.isCompleted).length + extraRecurring.filter(doneRecurring).length;

    if (key !== today) {
      const p = progressByDate.get(key);
      if (p) {
        if (p.tasksTotal > 0) pct = (p.tasksCompleted / p.tasksTotal) * 100 + (p.extraTasksCompleted > 0 ? 1 : 0);
        else if (p.successPercentage > 0) pct = p.successPercentage;
        // The phone's saved day is the truth for that day - its counts too. Without them a day
        // known only from the phone's history had a percentage but "0 tasks", and Your History,
        // which skips days with no tasks, showed nothing at all.
        if (p.tasksTotal > totalTasks) {
          totalTasks = p.tasksTotal + (p.extraTasksCompleted || 0);
          completedTasks = p.tasksCompleted + (p.extraTasksCompleted || 0);
        }
      }
    }
    return { date, key, percentage: Math.max(0, pct), totalTasks, completedTasks };
  };
}

export function percentages(state, range, previous = false) {
  const info = makeDayInfo(state);
  return rangeDays(range, previous).map(d => info(d));
}

export function statsFor(state, range, previous = false) {
  const info = makeDayInfo(state);
  const todayStart = startOfDay();
  const days = rangeDays(range, previous).filter(d => startOfDay(d) <= todayStart).map(info);
  const avg = days.length ? days.reduce((s, d) => s + d.percentage, 0) / days.length : 0;
  const d101 = days.filter(d => d.percentage > 100).length;
  return {
    average: avg,
    days101: d101,
    daysCounted: days.length,
    timesBetter: Math.pow(1.01, d101),
    completed: days.reduce((s, d) => s + d.completedTasks, 0),
    missed: days.reduce((s, d) => s + Math.max(0, d.totalTasks - d.completedTasks), 0)
  };
}

/**
 * FREEZE DAYS - the phone's util/StreakFreezes.kt, line for line; keep the two in step.
 * [past] = percent of every day before today, oldest first. Everybody starts with 1; days in a row
 * with at least one task ticked earn more (7, 14, 30, then every 100). A missed day inside a live
 * run spends one. `streak` is strict about today (0 until it is done), `run` is what is at stake.
 */
export function analyzeFreezes(past, today) {
  const LAST = 15000;
  let run = 0, best = 0, active = 0, left = 1, earned = 1, used = 0;
  const frozen = new Set();
  const day = p => {
    if (!(p > 0)) { active = 0; return; }
    active++;
    if (active === 7 || active === 14 || active === 30 || (active >= 100 && active % 100 === 0 && active <= LAST)) { left++; earned++; }
  };
  past.forEach((p, i) => {
    day(p);
    if (p >= 100) best = Math.max(best, ++run);
    else if (run > 0 && left > 0) { left--; used++; frozen.add(i); }
    else run = 0;
  });
  day(today);
  const done = today >= 100;
  if (done) best = Math.max(best, ++run);
  const nextAt = active < 7 ? 7 : active < 14 ? 14 : active < 30 ? 30 : active < LAST ? (Math.floor(active / 100) + 1) * 100 : null;
  return { streak: done ? run : 0, run, best, left, earned, used, frozen, daysToNext: nextAt == null ? null : nextAt - active };
}

/** The last year walked once, the same window as the phone's Dashboard. */
export function streakInfo(state) {
  const info = makeDayInfo(state), now = new Date();
  return analyzeFreezes(Array.from({ length: 365 }, (_, i) => info(addDays(now, i - 365)).percentage), info(now).percentage);
}

/** Strict, like the phone: today below 100% means 0. Freeze days keep the run alive. */
export const currentStreak = state => streakInfo(state).streak;

export function streakStats(state) {
  const info = makeDayInfo(state);
  const now = new Date();
  const first = Math.min(state.createdAt, ...state.tasks.map(t => t.createdAt), ...state.progress.map(p => fromKey(p.date).getTime()));
  const span = Math.min(365 * 5, Math.max(0, Math.round((startOfDay(now) - startOfDay(new Date(first))) / 864e5)));
  let lastBreak = null;
  const dots = [], pcts = [];
  for (let i = span; i >= 0; i--) {
    const p = info(addDays(now, -i)).percentage;
    if (i < 7) dots.push(p >= 100);
    pcts.push(p);
  }
  const past = pcts.slice(0, -1), f = analyzeFreezes(past, pcts[pcts.length - 1]);
  past.forEach((p, i) => { if (p < 100 && !f.frozen.has(i)) lastBreak = dayKey(addDays(now, i - span)); });   // a frozen day broke nothing
  return { current: currentStreak(state), best: f.best, lastBreak, dots };
}

export function streakTitle(strings, streak, variant = 'man') {
  const days = strings.arrays.streak_milestone_days || [];
  const titles = strings.arrays[variant === 'woman' ? 'streak_titles_woman' : 'streak_titles_man'] || [];
  const i = days.indexOf(streak);
  return i >= 0 && titles[i] ? titles[i] : strings.strings.streak_fallback;
}

// ---------- Tasks as the Tasks page sees them ----------
export function taskDoneToday(state, task, now = new Date()) {
  if (!task.isRecurring) return !!task.isCompleted;
  const key = dayKey(now);
  return state.completions.some(c => c.taskId === task.id && c.completionDate === key);
}

export function isDueToday(task, now = new Date()) {
  if (task.isRecurring) return (task.daysOfWeek || []).includes(isoDow(now)) && task.createdAt <= endOfDay(now);
  return task.createdAt <= endOfDay(now);
}

export function isUpcoming(task, now = new Date()) {
  return !task.isRecurring && task.createdAt > endOfDay(now);
}

export function focusTotals(state) {
  const now = Date.now();
  const running = state.focus.running;
  const live = running && !running.pausedAt ? now - running.startedAt : 0;
  // The synced session log is the one truth, the same sum the phone's Boost hours counter is
  // (FocusSessionLog.save): every ended session from both devices, task timers included, plus the
  // phone's one "Earlier" entry (t = 1) for time from before the log. Only running clocks add on.
  const liveTasks = state.tasks.reduce((s, t) => s + (t.timerStartedAt ? now - t.timerStartedAt : 0), 0);
  const runMs = (running ? running.accumulated + live : 0) + liveTasks;
  const all = state.focus.sessions.reduce((s, x) => s + x.ms, 0) + runMs;
  const todayStart = startOfDay();
  const today = state.focus.sessions.filter(s => s.endedAt >= todayStart).reduce((s, x) => s + x.ms, 0) + runMs;
  return { all, today };
}

export function fmtHMS(ms, sep = ':') {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(pad).join(sep);
}

export function fmtShortDuration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/** A task timer's time as shown. A repeating task starts each day at 0: time from an earlier day
 *  (last timed or last completed before today) belongs to that day, not to today's copy. */
export function taskSpentMs(task, now = Date.now()) {
  const running = task.timerStartedAt ? now - task.timerStartedAt : 0;
  // No timerAt = time from before the laptop kept the day, so not today's either.
  const stale = task.isRecurring && !((task.timerAt || 0) >= startOfDay(new Date(now)));
  return (stale ? 0 : task.timerMs || 0) + running;
}
