// Windows notifications - the phone's alerts, with the phone's own wording (strings_notif):
//   Task Deadline  - a task's reminder time             (prefs.reminders)
//   Streak Reminder - 20:00, today still under 100%     (prefs.notifStreak)
//   Daily Summary  - 21:30, time invested today         (prefs.notifSummary)
//   Missed Task    - 22:30, tasks still open            (prefs.notifMissed)
//   Postponed Task - 09:00, a one-time task left from an earlier day (prefs.notifPostponed)
// Nothing fires inside Silent hours. The window may sit hidden in the tray; the page still runs.
import { getState, update } from './store.js';
import { dayKey, isoDow, taskDoneToday, makeDayInfo, focusTotals, startOfDay, isDueToday } from './logic.js';
import { STR } from './ui.js';
import { translateString, localPlural } from './i18n.js';


const DAILY = { streak: [20, 0], summary: [21, 30], missed: [22, 30], postponed: [9, 0] };

function pool(prefix) {
  return Object.keys(STR.strings).filter(k => k.startsWith(prefix)).map(k => STR.strings[k]);
}
function pick(prefix, vars) {
  const list = pool(prefix);
  let t = translateString(list[Math.floor(Math.random() * list.length)] || '');
  for (const [k, v] of Object.entries(vars)) t = t.split(`{${k}}`).join(v);
  return t;
}
const plural = (n, one, many) => localPlural(n, one, one, many);
function fmtFocus(ms) {
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function inSilentHours(now = new Date()) {
  const { silentFrom, silentTo } = getState().prefs;
  if (!silentFrom || !silentTo) return false;
  const mins = now.getHours() * 60 + now.getMinutes();
  const [a, b] = [silentFrom, silentTo].map(t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; });
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b; // 22:00-07:00 wraps midnight
}

/** A notification under the same rules as every other (master switch, Silent hours, Silent Focus). */
export function notify(title, body, onClick) {
  if (inSilentHours()) return;
  show(title, body, { onClick });
}

function show(title, body, { test = false, onClick = null } = {}) {
  // The master switch (Notifications on/off, like the phone's) silences everything but a TEST.
  if (!test && getState().prefs.notifications === false) return;
  // Silent Focus: nothing interrupts a running session (the phone puts the phone on Do Not Disturb).
  const st = getState();
  if (!test && st.prefs.focusSilent && st.focus.running && !st.focus.running.pausedAt) return;
  const n = new Notification(translateString(title), { body, silent: false });
  n.onclick = () => { window.desktop?.show(); onClick?.(); };
}

/** Builds one daily alert, or null when there is nothing worth saying. */
function build(kind, s, { test = false } = {}) {
  const T = STR.strings;
  if (kind === 'streak') {
    const today = makeDayInfo(s)(new Date());
    if (!test && (today.totalTasks === 0 || today.percentage >= 100)) return null;
    // Today is not at 100% yet, so the streak on the line is the one that ended yesterday.
    const streak = Math.max(0, countUntilYesterday(s));
    if (!test && streak === 0) return null;
    return [T.notif_title_streak || 'Streak Reminder', pick('notif_streak_', { streak: String(streak), streak_days: translateString(plural(streak, 'day', 'days')) })];
  }
  if (kind === 'summary') {
    const ms = focusTotals(s).today;
    if (!test && ms < 60000) return null;
    return [T.notif_title_summary || 'Daily Summary', pick('notif_summary_', { focus_time: translateString(fmtFocus(ms)) })];
  }
  if (kind === 'missed') {
    const open = s.tasks.filter(t => isDueToday(t) && t.taskType !== 'EXTRA_1_PERCENT' && !taskDoneToday(s, t)).length;
    if (!test && !open) return null;
    return [T.notif_title_missed || 'Missed Task Alert', pick('notif_missed_', { tasks_left: translateString(plural(Math.max(open, 1), 'task', 'tasks')) })];
  }
  if (kind === 'postponed') {
    const old = s.tasks.filter(t => !t.isRecurring && !t.isCompleted && t.createdAt < startOfDay());
    if (!test && !old.length) return null;
    const t = old.sort((a, b) => a.createdAt - b.createdAt)[0];
    const days = t ? Math.max(1, Math.round((startOfDay() - startOfDay(new Date(t.createdAt))) / 864e5)) : 2;
    return ['Postponed Task Alert', pick('notif_stall_', { task_name: t ? t.name : T.notif_your_task || 'your task', stall_days: plural(days, 'day', 'days') })];
  }
  if (kind === 'deadline') {
    const t = s.tasks.find(x => !taskDoneToday(s, x));
    return [T.notif_title_deadline || 'Task Deadline', pick('notif_deadline_', { task_name: t ? t.name : T.notif_your_task || 'your task' })];
  }
  return null;
}

function countUntilYesterday(s) {
  const info = makeDayInfo(s);
  let n = 0;
  const d = new Date();
  for (let i = 1; i < 3650; i++) {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i);
    if (info(day).percentage >= 100) n++; else break;
  }
  return n;
}

/** "Send it to me now" from Settings - always shows something, even with no data. */
export function sendTest(kind) {
  const b = build(kind, getState(), { test: true });
  if (b) show(...b, { test: true });
}

function dueTaskReminder(task, now) {
  if (!task.reminderAt) return null;
  const r = new Date(task.reminderAt);
  if (task.isRecurring) {
    if (!(task.daysOfWeek || []).includes(isoDow(now))) return null;
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), r.getHours(), r.getMinutes()).getTime();
    return task.lastReminded === dayKey(now) ? null : at;
  }
  return task.reminderFired ? null : task.reminderAt;
}

function check() {
  const s = getState();
  const p = s.prefs;
  const now = new Date();
  const silent = inSilentHours(now);

  // Task reminders. Late by up to 10 minutes still counts (the laptop may have been asleep a
  // moment); older than that, or inside silent hours, is marked done without a notification.
  const fire = [];
  for (const task of s.tasks) {
    const at = dueTaskReminder(task, now);
    if (at && at <= now.getTime()) fire.push([task, p.reminders && !silent && now.getTime() - at < 10 * 60000 && !taskDoneToday(s, task)]);
  }
  if (fire.length) {
    update(st => {
      for (const [task] of fire) {
        const x = st.tasks.find(y => y.id === task.id);
        if (!x) continue;
        if (x.isRecurring) x.lastReminded = dayKey(now); else x.reminderFired = true;
      }
    }, { silent: true });
    for (const [task, ok] of fire) if (ok) show(STR.strings.notif_reminder_title || 'Task Reminder', task.name + (task.description ? ` - ${task.description}` : ''));
  }

  // The daily alerts: each once a day, in a one-hour window after its time.
  const enabled = { streak: p.notifStreak, summary: p.notifSummary, missed: p.notifMissed, postponed: p.notifPostponed };
  for (const [kind, [h, m]] of Object.entries(DAILY)) {
    const key = `${kind}:${dayKey(now)}`;
    if (!enabled[kind] || s.notified[key]) continue;
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).getTime();
    if (now.getTime() < at || now.getTime() > at + 3600e3) continue;
    update(st => { st.notified[key] = true; }, { silent: true });
    if (silent) continue;
    const b = build(kind, s);
    if (b) show(...b);
  }
  flushTaskDone(s, now.getTime(), silent);
  checkFocusProgress(getState(), now.getTime(), silent);
  // The weekly recap, Sunday 20:00 (FocusProgressNotifier.scheduleWeeklyRecap).
  if (now.getDay() === 0) {
    const key = `weekly:${dayKey(now)}`;
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20, 0).getTime();
    if (!s.notified[key] && now.getTime() >= at && now.getTime() < at + 3600e3) {
      update(st => { st.notified[key] = true; }, { silent: true });
      if (!silent && p.notifSummary !== false) show(...weeklyRecap(s));
    }
  }
  // Forget old "already sent" marks.
  const cutoff = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3));
  if (Object.keys(s.notified).some(k => k.split(':')[1] < cutoff)) {
    update(st => { for (const k of Object.keys(st.notified)) if (k.split(':')[1] < cutoff) delete st.notified[k]; }, { silent: true });
  }
}


// ---------- Task completion motivation (TaskCompletionNotificationHelper) ----------
// Completions inside a 10-minute window are gathered into one notification, at most one a day,
// never within 20 minutes of the last - so finishing five tasks in a row is one message.
const WINDOW_MS = 10 * 60000, COOLDOWN_MS = 20 * 60000;
let lastMsg = -1, lastSum = -1;
const pickNot = (n, last) => { let i = Math.floor(Math.random() * n); if (n > 1 && i === last) i = (i + 1) % n; return i; };
export function onTaskCompleted() {
  const s = getState();
  if (s.prefs.notifications === false || s.notified[`taskdone:${dayKey()}`]) return;
  const now = Date.now();
  update(st => {
    const w = st.prefs.taskDoneWindow || { count: 0, start: 0 };
    const inWindow = w.count > 0 && now < w.start + WINDOW_MS;
    st.prefs.taskDoneWindow = { count: inWindow ? w.count + 1 : 1, start: inWindow ? w.start : now };
  }, { silent: true });
}
function flushTaskDone(s, now, silent) {
  const w = s.prefs.taskDoneWindow;
  if (!w || !w.count || now < w.start + WINDOW_MS || silent) return;
  const key = `taskdone:${dayKey()}`;
  if (s.notified[key] || (s.prefs.taskDoneLastAt && now - s.prefs.taskDoneLastAt < COOLDOWN_MS)) return;
  const A = STR.arrays;
  let title, body;
  if (w.count > 1) { lastSum = pickNot((A.notif_task_summaries || []).length || 1, lastSum); title = STR.strings.notif_task_title_momentum || 'Momentum Update'; body = String((A.notif_task_summaries || ['%d tasks done. Keep the momentum.'])[lastSum] || '').replace(/%(1$)?d/, w.count); }
  else { lastMsg = pickNot((A.notif_task_messages || []).length || 1, lastMsg); title = STR.strings.notif_task_title_done || 'Task Completed'; body = (A.notif_task_messages || ['One more done.'])[lastMsg]; }
  update(st => { st.notified[key] = true; st.prefs.taskDoneLastAt = now; st.prefs.taskDoneWindow = { count: 0, start: 0 }; }, { silent: true });
  show(title, body);
}

// ---------- Focus progress (FocusProgressNotifier) ----------
const LIFETIME_H = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
const DAY_H = [2, 4, 6, 8];
function checkFocusProgress(s, now, silent) {
  const t = focusTotals(s);
  const life = Math.floor(t.all / 36e5);
  const reached = [...LIFETIME_H].reverse().find(h => h <= life) || 0;
  const announced = s.prefs.focusMilestoneH ?? -1;
  if (reached !== announced && reached > announced) {
    update(st => { st.prefs.focusMilestoneH = reached; }, { silent: true });
    // The first run only records where the counter already is - no burst of old milestones.
    if (announced >= 0 && !silent) {
      const T = STR.strings;
      const body = reached <= 1 ? T.notif_focus_life_1 : (reached <= 10 ? T.notif_focus_life_10 : reached <= 50 ? T.notif_focus_life_50 : reached <= 250 ? T.notif_focus_life_250 : T.notif_focus_life_more || '').replace(/%(1$)?d/, reached);
      show(`${reached} ${reached === 1 ? 'hour' : 'hours'} invested in yourself`, body);
    }
    return;
  }
  const dayH = Math.floor(t.today / 36e5);
  const dayReached = [...DAY_H].reverse().find(h => h <= dayH);
  if (!dayReached) return;
  const key = `focusday:${dayKey()}`;
  const done = s.prefs.focusDayMilestone?.day === dayKey() ? s.prefs.focusDayMilestone.h : 0;
  if (dayReached <= done) return;
  update(st => { st.prefs.focusDayMilestone = { day: dayKey(), h: dayReached }; }, { silent: true });
  if (silent) return;
  const T = STR.strings;
  const body = ({ 2: T.notif_focus_day_2, 4: T.notif_focus_day_4, 6: T.notif_focus_day_6 }[dayReached] || (T.notif_focus_day_more || '').replace(/%(1$)?d/, dayReached));
  void key;
  show(`${dayReached} hours of focus today`, body);
}

/** Sunday 20:00: the week's time invested against last week's, and where most of it went. */
function weeklyRecap(s) {
  const T = STR.strings;
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime();
  const lastMonday = monday - 7 * 864e5;
  const inRange = (a, b) => s.focus.sessions.filter(x => x.endedAt >= a && x.endedAt < b);
  const r = s.focus.running;
  const live = r ? r.accumulated + (r.pausedAt ? 0 : Date.now() - r.startedAt) : 0;
  const thisWeek = inRange(monday, Date.now() + 1).reduce((a, x) => a + x.ms, 0) + live;
  const lastWeek = inRange(lastMonday, monday).reduce((a, x) => a + x.ms, 0);
  const byMode = new Map();
  inRange(monday, Date.now() + 1).forEach(x => byMode.set(x.mode || 'Focus', (byMode.get(x.mode || 'Focus') || 0) + x.ms));
  const top = [...byMode.entries()].sort((a, b) => b[1] - a[1])[0];
  const f = fmtFocus;
  // Android keeps a leading space by quoting the whole string - the quotes are not part of the text.
  const uq = x => ' ' + String(x || '').replace(/^"([\s\S]*)"$/, '$1').trim();
  if (thisWeek < 60000) return [T.notif_week_zero_title || 'Zero hours on yourself this week', T.notif_week_zero_body || ''];
  if (thisWeek < 36e5) return [(T.notif_week_low_title || 'Only %1$s this week').replace('%1$s', f(thisWeek)), (T.notif_week_low_body || '').replace('%1$s', f(thisWeek))];
  let body = (T.notif_week_body || 'This week you spent %1$s improving yourself.').replace('%1$s', f(thisWeek));
  if (lastWeek >= 60000) {
    const d = thisWeek - lastWeek;
    body += d >= 60000 ? uq(T.notif_week_more).replace('%1$s', f(d)) : d <= -60000 ? uq(T.notif_week_less).replace('%1$s', f(-d)) : uq(T.notif_week_same);
  }
  if (top && top[1] >= 30 * 60000) body += uq(T.notif_week_top_mode).replace('%1$s', top[0]);
  return [(T.notif_week_title || 'Your week: %1$s').replace('%1$s', f(thisWeek)), body];
}

export function startReminders() {
  check();
  setInterval(check, 15000);
}
