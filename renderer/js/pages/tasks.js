import { getState, update, uid } from '../store.js';
import { requirePro, FREE } from '../pro.js';
import { esc, openSheet, confirmSheet, toast, toastAction, popMenu, MONTHS, DOW, dragToReorder, reordering } from '../ui.js';
import { taskDoneToday, isDueToday, isUpcoming, dayKey, startOfDay, addDays, fmtShortDuration, fmtHMS, taskSpentMs } from '../logic.js';
import { play } from '../sound.js';
import { popIn, spin, shake } from '../motion.js';
import { tombstone, newTaskId } from '../sync.js';
import { pulse, blobFrame } from '../brand.js';
import { motionOn } from '../motion.js';
import * as focus from './focus.js';
import { pickTime, pickDate } from '../pickers.js';
import { onTaskCompleted } from '../reminders.js';
import { openTimerSheet } from '../tasktimer.js';

const FILTERS = [['all', 'All'], ['task', 'Task'], ['habit', 'Habit'], ['daily', 'Daily'], ['extra', 'Extra 1%'], ['scheduled', 'Scheduled']];
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function toggleTask(id) {
  let nowDone = false, name = "";
  update(s => {
    const task = s.tasks.find(x => x.id === id);
    if (!task) return;
    name = task.name || "Task";
    const key = dayKey();
    if (task.isRecurring) {
      const i = s.completions.findIndex(c => c.taskId === id && c.completionDate === key);
      if (i >= 0) { s.completions.splice(i, 1); tombstone(s, 'completions', `${id}@${key}`); }
      else { s.completions.push({ id: uid(), taskId: id, completionDate: key, completedAt: Date.now() }); nowDone = true; }
    } else {
      task.isCompleted = !task.isCompleted;
      task.completedAt = task.isCompleted ? Date.now() : null;
      nowDone = task.isCompleted;
    }
    // Finishing a task stops its timer; the time already counted stays.
    if (nowDone && task.timerStartedAt) stopTaskTimer(s, task);
    task.lastModified = Date.now();
  });
  play(nowDone ? 'check' : 'tap');
  if (nowDone) {
    pulse("done"); onTaskCompleted();
    // The phone's UNDO pill: a mis-tick (a stray click, the hand-tracking mouse) is one click back,
    // not a missed day. Same 5 s as the phone.
    toastAction(`${name}  ·  UNDO`, () => toggleTask(id));
  }
  return nowDone;
}

// A stopped task timer is also a focus session under the task's name (source "task"), like the
// phone's FocusSessionLog - that is what puts it on the Statistics Focus page's days and hours.
// "laptop" marks it as already counted in timerMs, so focusTotals does not count it twice.
// [endAt] = a timer with a set length stops exactly at its goal, even if the laptop noticed late.
export function stopTaskTimer(s, task, endAt = Date.now()) {
  endAt = Math.max(task.timerStartedAt, Math.min(Date.now(), endAt));
  const ms = endAt - task.timerStartedAt;
  task.timerMs = taskSpentMs(task, endAt);
  task.timerAt = endAt;
  task.timerStartedAt = null;
  if (s.prefs.taskTimerGoal?.id === String(task.id)) s.prefs.taskTimerGoal = null;
  if (ms >= 1000) s.focus.sessions.push({ ms, endedAt: endAt, mode: task.name || 'Task', source: 'task', laptop: true });
}

export function toggleTimer(id) {
  update(s => {
    const task = s.tasks.find(x => x.id === id);
    if (!task) return;
    if (task.timerStartedAt) {
      stopTaskTimer(s, task);
    } else {
      // One timer at a time, like the phone's task-row timers.
      s.tasks.forEach(o => { if (o.timerStartedAt) stopTaskTimer(s, o); });
      task.timerStartedAt = Date.now();
      toast('Timer running. The time counts toward your Focus hours.');
    }
  });
  focus.syncPill();   // the title-bar pill appears or goes at once, not at the next second
}

function whenLabel(n) {
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  const d = addDays(new Date(), n);
  return `${DOW[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

function kindOf(task) {
  if (task.taskType === 'EXTRA_1_PERCENT') return 'extra';
  if (task.isRecurring) return task.taskType === 'DAILY' ? 'daily' : 'habit';
  return task.taskType === 'EXTRA_1_PERCENT' ? 'extra' : 'task';
}

// The four kinds the phone's add button walks through (TasksFragment currentAddButtonState 0..3).
// Extra 1% is its own kind, not a switch on a habit: a one-off for today that lifts the day past
// 100%, never recurring.
const KINDS = [['task', 'Task'], ['habit', 'Habit'], ['daily', 'Daily'], ['extra', 'Extra 1%']];

function dueLabel(task) {
  const d = new Date(task.createdAt);
  return `${DOW[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** Rows in the order the user dragged them into (prefs.taskOrder[kind]); new ones keep their place at the end. */
function ordered(list, kind) {
  const order = getState().prefs.taskOrder?.[kind] || [];
  const at = id => { const i = order.indexOf(String(id)); return i < 0 ? 1e9 : i; };
  return [...list].sort((a, b) => at(a.id) - at(b.id));
}

export function row(s, task, { upcoming = false } = {}) {
  const done = upcoming ? false : taskDoneToday(s, task);
  const running = !!task.timerStartedAt;
  const ms = taskSpentMs(task);
  const timer = upcoming ? '' : `<button class="task-timer ${running ? 'on' : ''}" data-timer="${task.id}" title="${running ? 'Pause timer' : 'Start timer'}">
      <canvas class="tball" width="56" height="56"></canvas><span class="tt" data-live="${running ? task.id : ''}">${ms ? (running ? fmtHMS(ms) : fmtShortDuration(ms)) : ''}</span></button>`;
  return `<div class="task-row ${done ? 'done' : ''} ${upcoming ? 'upcoming' : ''} ${task.taskType === 'EXTRA_1_PERCENT' ? 'extra' : ''}" data-id="${task.id}" data-kind="${kindOf(task)}" draggable="true">
      <button class="check ${done ? 'on' : ''}" data-check="${task.id}" aria-label="Toggle done" data-silent="1"></button>
      <button class="task-name press" data-open="${task.id}" title="Click: done · Double-click: details · Triple-click: delete · Drag: reorder">${esc(task.name)}${upcoming ? `<span class="due"> • ${dueLabel(task)}</span>` : ''}</button>
      ${timer}
    </div>`;
}

// One ticker for every running task timer on screen - Tasks, the Dashboard list, wherever row() is drawn.
setInterval(() => {
  const live = document.querySelectorAll('[data-live]:not([data-live=""])');
  if (!live.length) return;
  const st = getState();
  live.forEach(n => {
    const task = st.tasks.find(x => x.id === n.dataset.live);
    if (task && task.timerStartedAt) n.textContent = fmtHMS(taskSpentMs(task));
  });
}, 1000);
let leftHovered = false;

let thumbAt = null;   // where the white pill last stood, so it flies from there after a re-render
let lastSweep = 0;    // a two-finger sweep is walking the capsule: the resting pointer picks nothing

/** THE CAPSULE: the white pill flies to the filter under the pointer and back to the chosen one.
 *  LEFT / DONE is not a stop for it - that word lights its own pill (CSS). */
function wireCapsule(cap) {
  const thumb = cap.querySelector('.thumb');
  const home = cap.querySelector('[data-filter].on') || cap.querySelector('[data-filter]');
  const sweeping = () => performance.now() - lastSweep < 500;
  const place = (b, animate = true) => {
    cap.querySelectorAll('.lit').forEach(x => x.classList.remove('lit'));
    b.classList.add('lit');
    if (!animate) thumb.style.transition = 'none';
    thumb.style.left = '0';
    thumb.style.width = b.offsetWidth + 'px';
    thumb.style.transform = `translateX(${b.offsetLeft}px)`;
    thumbAt = { x: b.offsetLeft, w: b.offsetWidth };
    if (!animate) { void thumb.offsetWidth; thumb.style.transition = ''; }
  };
  const over = !sweeping() && cap.matches(':hover') && cap.querySelector('[data-filter]:hover');
  if (thumbAt) {
    thumb.style.transition = 'none';
    thumb.style.left = '0';
    thumb.style.width = thumbAt.w + 'px';
    thumb.style.transform = `translateX(${thumbAt.x}px)`;
    void thumb.offsetWidth;
    thumb.style.transition = '';
    place(over || home);
  } else place(over || home, false);
  cap.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('pointerenter', () => { if (!sweeping()) place(b); }));
  cap.querySelector('.tk-left').addEventListener('pointerenter', () => place(home));
  cap.addEventListener('pointerleave', () => place(home));
  cap.addEventListener('wheel', () => { lastSweep = performance.now(); }, { passive: true, capture: true });
  // The words change width when the page does (side panels, zoom): the pill is measured again.
  new ResizeObserver(() => place(cap.querySelector('.lit') || home, false)).observe(cap);
}

/** The capsule's words in the user's order; one missing from a stored order goes last. */
function barOrder(s) {
  const all = [...FILTERS.map(f => f[0]), 'left'];
  const saved = (s.prefs.tasksBar || []).filter(k => all.includes(k));
  return [...new Set([...saved, ...all])];
}

function dwell(b, may, act, left) {
  let t = 0;
  b.onpointerenter = () => {
    if (getState().prefs.navHover === false || !may() || reordering()) return;
    clearTimeout(t);
    t = setTimeout(() => { if (b.isConnected && may() && !reordering()) act(); }, 170);
  };
  b.onpointerleave = () => { clearTimeout(t); left?.(); };
}

export default {
  id: 'tasks',
  label: 'Tasks',
  render(el) {
    const s = getState();
    const filter = s.prefs.tasksFilter;
    // The phone's Left / Done switch (TasksFragment.showCompleted): Left lists what is still to do,
    // Done what is finished - never both, so a task you tick leaves the list you are looking at.
    const showDone = s.prefs.tasksShow === 'done';
    const all = [...s.tasks].sort((a, b) => a.createdAt - b.createdAt);
    const keep = t => !!taskDoneToday(s, t) === showDone;

    const habits = all.filter(t => t.isRecurring && t.taskType !== 'DAILY' && t.taskType !== 'EXTRA_1_PERCENT' && isDueToday(t)).filter(keep);
    const daily = all.filter(t => t.isRecurring && t.taskType === 'DAILY' && isDueToday(t)).filter(keep);
    // Done one-time tasks stay listed for the rest of the day they were done on.
    const todayAll = all.filter(t => !t.isRecurring && isDueToday(t) && (!t.isCompleted || t.completedAt >= startOfDay())).filter(keep);
    const today = todayAll.filter(t => t.taskType !== 'EXTRA_1_PERCENT');
    const extra = [...todayAll.filter(t => t.taskType === 'EXTRA_1_PERCENT'), ...all.filter(t => t.isRecurring && t.taskType === 'EXTRA_1_PERCENT' && isDueToday(t)).filter(keep)];
    const upcoming = showDone ? [] : all.filter(t => isUpcoming(t));
    const notToday = showDone ? [] : all.filter(t => t.isRecurring && !isDueToday(t));

    const sections = [];
    const show = k => filter === 'all' || filter === k;
    if (show('habit')) sections.push(['Habits', ordered(habits, 'habit').map(t => row(s, t)), 'habit']);
    if (show('daily') && (daily.length || filter === 'daily')) sections.push(['Daily', ordered(daily, 'daily').map(t => row(s, t)), 'daily']);
    if (show('task')) sections.push(['Tasks', ordered(today, 'task').map(t => row(s, t)), 'task']);
    if ((filter === 'all' || filter === 'task' || filter === 'extra') && (extra.length || filter === 'extra')) sections.push(['Extra 1%', ordered(extra, 'extra').map(t => row(s, t)), 'extra']);
    if ((show('scheduled') || filter === 'all') && !showDone) sections.push(['Upcoming', upcoming.map(t => row(s, t, { upcoming: true })), 'scheduled']);
    if (filter === 'habit' && notToday.length) sections.push(['Not today', notToday.map(t => row(s, t, { upcoming: true })), 'habit']);

    const empty = !s.tasks.length;

    el.innerHTML = `
      <div class="tasks">
        <div class="tasks-head">
          <div class="tabs tk-cap" data-no-swipe><div class="thumb"></div>${barOrder(s).map(k => k === 'left'
            ? `<button class="tk-left" data-act="left" title="${showDone ? 'Show what is left' : 'Show what is done'}">${showDone ? 'Done' : 'Left'}</button>`
            : `<button class="${k === filter ? 'on' : ''}" data-filter="${k}">${FILTERS.find(f => f[0] === k)[1]}</button>`).join('')}</div>
        </div>
        ${empty ? `<div class="tasks-empty" data-rise>
            <div class="t1">Start with one thing you will do today.</div>
            <div class="muted">Habits come back on the days you pick. Tasks are for one day.</div>
            <button class="add-plus" data-act="add" aria-label="Add">+</button>
          </div>` : `
        <div class="task-sections">
          ${sections.filter(([, rows]) => rows.length).map(([name, rows]) => `<section class="task-section ${name === 'Upcoming' ? 'is-upcoming' : ''}" data-rise>
              <h2>${name}</h2>
              ${rows.join('')}
            </section>`).join('')}
        </div>`}
        ${empty ? '' : '<div class="add-bar"><button class="add-plus" data-act="add" aria-label="Add">+</button></div>'}
      </div>`;

    el.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => update(st => { st.prefs.tasksFilter = b.dataset.filter; }));
    const leftBtn = el.querySelector('[data-act="left"]');
    leftBtn.onclick = () => update(st => { st.prefs.tasksShow = st.prefs.tasksShow === 'done' ? 'left' : 'done'; });
    // Resting the pointer picks, like the bottom bar (Settings > Behavior "Open pages on hover").
    // LEFT / DONE flips once per visit: the pointer has to leave before it may flip again.
    el.querySelectorAll('[data-filter]').forEach(b => dwell(b, () => !b.classList.contains('on') && performance.now() - lastSweep > 500, () => b.click()));
    dwell(leftBtn, () => !leftHovered, () => { leftHovered = true; leftBtn.click(); }, () => { leftHovered = false; });
    el.querySelector('[data-act="add"]').onclick = (e) => { spin(e.currentTarget); addTaskSheet(); };
    wireRows(el);
    wireCapsule(el.querySelector('.tk-cap'));
    // Drag a word sideways to put the capsule in your own order (prefs.tasksBar, ids + 'left').
    dragToReorder(el.querySelector('.tk-cap'), {
      onMove: (held, dx) => { const t = el.querySelector('.tk-cap .thumb'); t.style.transition = 'none'; t.style.width = held.offsetWidth + 'px'; t.style.transform = `translateX(${held.offsetLeft + dx}px)`; },
      done: ids => { thumbAt = null; update(st => { st.prefs.tasksBar = ids; }); }
    });

  }
};

// ---------- Add / edit ----------
/** Check, timer and open handlers for rows made by row() - the Tasks page and the Dashboard. */
/** Tick (or un-tick) a row the phone's way: the mark changes, the row slides out, then the list updates. */
function tick(el, id) {
  const r = el.querySelector(`.task-row[data-id="${id}"]`);
  if (!r) return toggleTask(id);
  if (r.classList.contains('leaving')) return;
  r.classList.toggle('done'); r.querySelector('.check')?.classList.toggle('on');
  r.classList.add('leaving');
  setTimeout(() => toggleTask(id), 430);
}

// THE TIMER'S BALL: the app's own blob instead of a ▶. Resting it turns slowly; while its task is
// being timed it spins fast and breathes. One loop draws every ball on screen and stops by itself
// when there are none (or the page is hidden, where no frames arrive anyway).
// SCROLL COST (2026-11-06): it used to repaint EVERY ball on EVERY frame - off-screen ones and the
// other pages' too - and each repaint is a texture upload, so 120 rows kept the GPU busy and
// scrolling Tasks stuttered (193 of 241 frames over 20 ms). Now only balls on screen are drawn, and
// a ball is drawn again only when its picture really changes: a resting ball (frame index + no
// breathing) about 9 times a second, a running or hovered one every frame.
let ballRaf = 0, ballLast = 0, ballSlow = 0, ballFast = 0;
const ballSeen = new WeakSet(), ballVisible = new Set();
const ballIO = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? ballVisible.add(e.target) : ballVisible.delete(e.target)));
function drawBalls(t) {
  const balls = document.querySelectorAll('canvas.tball');
  if (!balls.length) { ballRaf = 0; ballVisible.clear(); return; }
  balls.forEach(c => { if (!ballSeen.has(c)) { ballSeen.add(c); ballIO.observe(c); } });
  const dt = Math.min(0.05, (t - ballLast) / 1000 || 0);
  ballLast = t;
  const still = !motionOn();
  if (!still) { ballSlow = (ballSlow + 9 * dt) % 90; ballFast = (ballFast + 72 * dt) % 90; }
  for (const c of ballVisible) {
    if (!c.isConnected) { ballVisible.delete(c); continue; }
    const on = c.parentElement.classList.contains('on'), hover = !on && c.parentElement.matches(':hover');
    const live = !still && (on || hover);
    const angle = live ? ballFast : ballSlow;
    const img = blobFrame(angle);
    if (!img) continue;
    const s = still ? 1 : on ? 1 + .12 * Math.sin(t / 110) : 1;
    const key = live ? -1 : Math.floor(angle);   // a resting ball only changes when its frame does
    if (key !== -1 && c._k === key) continue;
    c._k = key;
    const ctx = c.getContext('2d'), w = c.width, size = w * 1.12 * s;
    ctx.clearRect(0, 0, w, w);
    ctx.drawImage(img, (w - size) / 2, (w - size) / 2, size, size);
  }
  ballRaf = requestAnimationFrame(drawBalls);
}

/** The phone's gestures on one element: one click, two, three - each waits to see if more follow. */
export function clicks(b, { one, two, three }) {
  let n = 0, timer = 0;
  b.onclick = () => {
    n++;
    clearTimeout(timer);
    if (n >= 3) { n = 0; return three?.(); }
    timer = setTimeout(() => { const k = n; n = 0; (k === 2 ? two || one : one)?.(); }, 260);
  };
}

/** Start the balls' loop for timer balls drawn outside the Tasks page (the Tasks widget). */
export function startBalls() { if (!ballRaf) ballRaf = requestAnimationFrame(drawBalls); }

export function wireRows(el) {
  if (!ballRaf && el.querySelector('canvas.tball')) ballRaf = requestAnimationFrame(drawBalls);
  el.querySelectorAll('[data-check]').forEach(b => b.onclick = () => tick(el, b.dataset.check));
  el.querySelectorAll('[data-timer]').forEach(b => {
    b.onclick = () => toggleTimer(b.dataset.timer);
    // right-click the ball: a timer with a set length (tasktimer.js), the phone's long-press
    b.oncontextmenu = e => { e.preventDefault(); openTimerSheet(b.dataset.timer); };
    b.title += ' · Right-click: set a time';
  });
  // The phone's gestures on the words: one click = done, two = details, three = delete.
  el.querySelectorAll('[data-open]').forEach(b => {
    let clicks = 0, timer = 0;
    b.onclick = () => {
      const id = b.dataset.open;
      clicks++;
      clearTimeout(timer);
      if (clicks >= 3) { clicks = 0; return deleteWithUndo(id); }
      timer = setTimeout(() => {
        const n = clicks; clicks = 0;
        if (n === 2) return taskDetail(id);
        const task = getState().tasks.find(x => String(x.id) === String(id));
        if (!task) return;
        // Tomorrow's task cannot be done today - a stray click must not make it vanish before its day.
        if (!task.isRecurring && startOfDay(new Date(task.createdAt)) > startOfDay()) {
          const d = new Date(task.createdAt);
          return toast(`Scheduled for ${DOW[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`);
        }
        tick(el, id);
      }, 260);
    };
  });
  // Drag a row onto another of the same kind to reorder (the phone's hold-and-drag).
  let dragId = null;
  el.querySelectorAll('.task-row[draggable]').forEach(r => {
    r.ondragstart = e => { dragId = r.dataset.id; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; };
    r.ondragend = () => { r.classList.remove('dragging'); el.querySelectorAll('.drop-over').forEach(x => x.classList.remove('drop-over')); };
    r.ondragover = e => { const from = el.querySelector(`.task-row[data-id="${dragId}"]`); if (from && from.dataset.kind === r.dataset.kind) { e.preventDefault(); r.classList.add('drop-over'); } };
    r.ondragleave = () => r.classList.remove('drop-over');
    r.ondrop = e => {
      e.preventDefault();
      const kind = r.dataset.kind;
      const ids = [...r.parentElement.querySelectorAll(`.task-row[data-kind="${kind}"]`)].map(x => x.dataset.id);
      const from = ids.indexOf(dragId), to = ids.indexOf(r.dataset.id);
      if (from < 0 || to < 0 || from === to) return;
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      update(x => { x.prefs.taskOrder = { ...(x.prefs.taskOrder || {}), [kind]: ids }; });
      play('tap');
    };
  });
}

/** Triple-click deletes, like the phone's triple-tap - with a moment to take it back. */
export function deleteWithUndo(id) {
  const st = getState();
  const task = st.tasks.find(x => String(x.id) === String(id));
  if (!task) return;
  const copy = JSON.parse(JSON.stringify(task));
  const done = st.completions.filter(c => String(c.taskId) === String(id)).map(c => ({ ...c }));
  update(x => { x.tasks = x.tasks.filter(t => t.id !== task.id); x.completions = x.completions.filter(c => String(c.taskId) !== String(id)); });
  play('whoosh_back');
  let undone = false;
  toastAction(`Deleted "${copy.name}" · Undo`, () => { undone = true; update(x => { x.tasks.push(copy); x.completions.push(...done); }); });
  // The delete only leaves for the phone once the Undo has had its chance.
  setTimeout(() => { if (!undone) update(x => tombstone(x, 'tasks', String(copy.id)), { silent: true }); }, 5200);
}

export function addTaskSheet(existing = null) {
  const s = getState();
  if (!existing && s.tasks.length >= FREE.tasks && !requirePro(`Free keeps ${FREE.tasks} tasks and habits.`)) return Promise.resolve();
  const tk = existing ? { ...existing } : { name: '', description: '', kind: 'task', days: [1, 2, 3, 4, 5, 6, 7], when: 0, remind: '', category: 'OTHER' };
  if (existing) {
    tk.kind = kindOf(existing);
    tk.days = existing.daysOfWeek?.length ? [...existing.daysOfWeek] : [1, 2, 3, 4, 5, 6, 7];
    tk.when = Math.max(0, Math.round((startOfDay(new Date(existing.createdAt)) - startOfDay()) / 864e5));
    tk.remind = existing.reminderAt ? new Date(existing.reminderAt).toTimeString().slice(0, 5) : '';
  }
  return openSheet((el, close) => {
    // The phone's AddTaskDialog: no card - a title you click to walk Task > Habit > Daily >
    // Extra 1%, then the name and the description, straight on the blurred page.
    const draw = () => {
      el.innerHTML = `
        <div class="at">
          <div class="at-head">
            <button class="at-title" data-act="kind" title="Click to change the kind">${existing ? 'Edit' : 'Add'} ${KINDS.find(k => k[0] === tk.kind)[1]}</button>
            <span class="at-opts">
              <button class="at-opt ${tk.remind ? 'set' : ''}" data-act="remind" title="Remind me at...">${tk.remind ? esc(tk.remind) : 'Remind'}</button>
              ${tk.kind === 'task' ? `<button class="at-opt set" data-act="when" title="Which day">${whenLabel(tk.when)}</button>` : ''}
            </span>
          </div>
          ${tk.kind === 'extra' ? '<div class="at-hint">Beyond your list, on the days you pick. Done, it takes the day past 100%.</div>' : ''}
          ${tk.kind === 'habit' || tk.kind === 'extra' ? `<div class="days">${DAY_LETTERS.map((l, i) =>
            `<button class="${tk.days.includes(i + 1) ? 'on' : ''}" data-day="${i + 1}">${l}</button>`).join('')}</div>` : ''}
          <input class="at-in" id="tn" placeholder="NAME" value="${esc(tk.name)}" autofocus maxlength="120">
          <textarea class="at-in" id="td" placeholder="DESCRIPTION" rows="2">${esc(tk.description)}</textarea>
          <div class="at-actions">
            <button class="at-save" data-act="save">${existing ? 'Save' : 'Create'}</button>
            ${existing ? '<button class="textbtn" data-act="delete">Delete</button>' : ''}
          </div>
        </div>`;
      const sync = () => { tk.name = el.querySelector('#tn').value; tk.description = el.querySelector('#td').value; };
      el.querySelector('[data-act="kind"]').onclick = () => {
        sync();
        tk.kind = KINDS[(KINDS.findIndex(k => k[0] === tk.kind) + 1) % KINDS.length][0];
        draw();
        popIn(el.querySelector('.at-title'));
        play('tap');
        el.querySelector('#tn').focus();
      };
      el.querySelectorAll('[data-day]').forEach(b => b.onclick = () => {
        const d = +b.dataset.day;
        tk.days = tk.days.includes(d) ? tk.days.filter(x => x !== d) : [...tk.days, d].sort();
        b.classList.toggle('on');
      });
      // REMIND opens the phone's clock, the day opens its calendar (js/pickers.js).
      el.querySelector('[data-act="remind"]').onclick = async () => {
        sync();
        const cur = tk.remind ? +tk.remind.slice(0, 2) * 60 + +tk.remind.slice(3) : null;
        const r = await pickTime(cur);
        if (!r) return;
        tk.remind = r.minute == null ? '' : `${String(Math.floor(r.minute / 60)).padStart(2, '0')}:${String(r.minute % 60).padStart(2, '0')}`;
        draw(); el.querySelector('#tn').focus();
      };
      const whenBtn = el.querySelector('[data-act="when"]');
      if (whenBtn) whenBtn.onclick = async () => {
        sync();
        const d = await pickDate(addDays(new Date(), tk.when));
        if (!d) return;
        tk.when = Math.max(0, Math.round((d.getTime() - startOfDay()) / 864e5));
        draw(); el.querySelector('#tn').focus();
      };
      const date = el.querySelector('#tdate');
      if (date) date.onchange = () => {
        const [y, m, d] = date.value.split('-').map(Number);
        tk.when = Math.max(0, Math.round((new Date(y, m - 1, d) - startOfDay()) / 864e5));
        sync(); draw();
      };
      const del = el.querySelector('[data-act="delete"]');
      if (del) del.onclick = async () => {
        close();
        if (await confirmSheet('Delete this?', `"${existing.name}" and its history on this laptop will be removed.`)) {
          update(st => { st.tasks = st.tasks.filter(x => x.id !== existing.id); st.completions = st.completions.filter(c => c.taskId !== existing.id); tombstone(st, 'tasks', String(existing.id)); });
          toast('Deleted');
        }
      };
      const save = () => {
        sync();
        if (!tk.name.trim()) { shake(el.querySelector('#tn')); el.querySelector('#tn').focus(); return; }
        if ((tk.kind === 'habit' || tk.kind === 'extra') && !tk.days.length) { shake(el.querySelector('.days')); return; }
        const day = addDays(new Date(), tk.kind === 'task' ? tk.when : 0);
        let reminderAt = null;
        if (tk.remind) {
          const [h, m] = tk.remind.split(':').map(Number);
          reminderAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
        }
        update(st => {
          const base = existing ? st.tasks.find(x => x.id === existing.id) : { id: newTaskId(), createdAt: Date.now(), isCompleted: false, completedAt: null, points: 10, timerMs: 0 };
          Object.assign(base, {
            name: tk.name.trim(),
            description: tk.description.trim(),
            category: tk.category || base.category || 'OTHER',
            isRecurring: tk.kind !== 'task',
            daysOfWeek: tk.kind === 'habit' || tk.kind === 'extra' ? tk.days : tk.kind === 'daily' ? [1, 2, 3, 4, 5, 6, 7] : [],
            taskType: tk.kind === 'extra' ? 'EXTRA_1_PERCENT' : tk.kind === 'habit' ? 'HABIT' : tk.kind === 'daily' ? 'DAILY' : 'TASK',
            reminderAt,
            reminderFired: false,
            lastModified: Date.now()
          });
          // A task's day is its createdAt (the phone's rule for scheduled tasks).
          if (tk.kind === 'task' && (!existing || tk.when !== Math.round((startOfDay(new Date(existing.createdAt)) - startOfDay()) / 864e5))) {
            base.createdAt = tk.when === 0 ? Math.min(Date.now(), base.createdAt) : startOfDay(day) + 60000;
            if (tk.when === 0 && base.createdAt < startOfDay()) base.createdAt = Date.now();
            if (existing && existing.timerStartedAt) stopTaskTimer(st, existing); // moved day = timer ends
          }
          if (!existing) st.tasks.push(base);
        });
        play('pop');
        close(true);
      };
      el.querySelector('[data-act="save"]').onclick = save;
      el.querySelectorAll('#tn').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') save(); }));
    };
    draw();
  }, { bare: true, width: 620 });
}

/** Double click: the phone's details card (TasksFragment.showTaskDetailsPopup) - the name, the
 *  description, "TASK • one-time" / "HABIT • recurring", its days - and EDIT, which opens the form. */
export function taskDetail(id) {
  const task = getState().tasks.find(x => String(x.id) === String(id));
  if (!task) return;
  const type = { HABIT: 'HABIT', DAILY: 'DAILY', EXTRA_1_PERCENT: 'EXTRA 1%', TASK: 'TASK' }[task.taskType] || 'TASK';
  const days = task.isRecurring
    ? ((task.daysOfWeek || []).length ? 'Days: ' + [...task.daysOfWeek].sort().map(d => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d - 1]).filter(Boolean).join(' ') : 'Days: No days selected')
    : '';
  openSheet((el, close) => {
    el.innerHTML = `<div class="task-detail">
        <h2>${esc(task.name)}</h2>
        ${task.description ? `<p class="td-desc">${esc(task.description)}</p>` : ''}
        <div class="td-meta">${type} • ${task.isRecurring ? 'recurring' : 'one-time'}</div>
        ${days ? `<div class="td-meta">${days}</div>` : ''}
        <div class="actions">${task.isRecurring ? '<button class="textbtn" data-act="stats">STATS</button>' : ''}<button class="textbtn" data-act="edit">EDIT</button></div>
      </div>`;
    el.querySelector('[data-act="edit"]').onclick = () => { close(); addTaskSheet(task); };
    // STATS: this habit's record and its N-day challenge (2026-12-03, same as the phone).
    const st = el.querySelector('[data-act="stats"]');
    if (st) st.onclick = () => { close(); setTimeout(() => import('../habitstats.js').then(m => m.openHabitStats(task.id)), 60); };
  }, { width: 520 });
}
