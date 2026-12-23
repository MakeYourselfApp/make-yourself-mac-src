// SIDE PANELS - quick widgets in the empty space either side of the page, like the phone's home
// screen widget: what you reach for without opening a page.
//
//   day   - Today: the clock, what is done, how much of the day that is, what comes next
//   tasks - Tasks: today's habits and tasks, tick them off, + opens the Add Task window
//   focus - Focus: the session clock with RUN / BREAK, mode, reset / end, sound and silence
//   note  - Daedalus: a quick note, a voice note, or dictation - all into today's Daedalus page
//   month - Last 30 days: one dot per day, shaded by how full it was
//
// WHERE EACH ONE SITS is the user's: press and hold a panel and drag it - to the other side, above
// or below another one (Settings > Side panels shows the same thing in miniature). Saved as
// prefs.railLeft / prefs.railRight, each top to bottom; older data (prefs.sidePanels, dealt left
// first) is read once into that shape by placement(). A side with one panel centres it; a side
// with more splits the column between them.
//
// The page moves in by exactly the width of each rail that is showing, so nothing ever sits on top
// of the page. Too narrow a window for the page plus the rails hides the rails instead of
// squeezing the page - they come back as soon as there is room.
import { getState, update } from './store.js';
import { esc, toast, popMenu } from './ui.js';
import { openTimerSheet } from './tasktimer.js';
import { makeDayInfo, isDueToday, taskDoneToday, focusTotals, fmtHMS, fmtShortDuration, addDays, pad, startOfDay, taskSpentMs } from './logic.js';
import { play } from './sound.js';
import { requirePro, isPro, FREE } from './pro.js';
import * as focus from './pages/focus.js';
import { toggleTask, addTaskSheet, taskDetail, deleteWithUndo, clicks, toggleTimer, startBalls } from './pages/tasks.js';
import { spin } from './motion.js';
import { openFocusStats } from './pages/focusstats.js';
import { newTaskId } from './sync.js';
import { page as ideaPage, block as ideaBlock, T as IT } from './pages/five/ideas-model.js';
import { Wave, analyserForStream } from './wave.js';
import { F as SF, planFor, planItemDone, disciplineOf, trainingTasks, taskMatches } from './pages/five/sport-model.js';

// a plan line is done by a logged session, or by ticking a training task
const planDone = (s, p, ms) => planItemDone(s.sport, p, ms) || taskMatches(trainingTasks(s, s.sport), s.sport, p, ms);
import { recordAac, transcribe, canRecordAac, cloudDictationPossible, systemDictation } from './dictate.js';

export const PANELS = [
  ['day', 'Today', 'The clock, what is done today and what comes next.'],
  ['tasks', 'Tasks', 'Today\'s habits and tasks - tick them off, or add one.'],
  ['focus', 'Focus', 'The session clock with RUN / BREAK, mode and settings, without opening Focus.'],
  ['note', 'Daedalus', 'A quick note, a voice note or dictation - it lands in today\'s Daedalus page.'],
  ['month', 'Last 30 days', 'One dot per day - full days white, weak days grey.']
];
// One rail is 17% of the window, between 200 and 290 px (the app's own pixels, after zoom) - so a
// big zoom on a laptop screen still fits two rails beside a usable page.
const railWidth = () => Math.round(Math.max(190, Math.min(290, innerWidth * 0.17)));
const PAGE_MIN = 560;     // the narrowest the page may get before the rails step aside

let left = null, right = null, goTo = null, tick = 0, lastSig = '';
let hiddenForWidth = false;

/** True when panels are chosen but the window is too narrow to show them (Settings says so). */
export const railsHidden = () => hiddenForWidth;

export function mountRails({ go }) {
  goTo = go;
  left = document.createElement('aside');
  left.className = 'rail left';
  left.dataset.side = 'left';
  right = document.createElement('aside');
  right.className = 'rail right';
  right.dataset.side = 'right';
  document.body.append(left, right);
  addEventListener('resize', () => layout());
  clearInterval(tick);
  tick = setInterval(liveTick, 1000);
  installDrag();
  renderRails(true);
}

const VALID = id => PANELS.some(p => p[0] === id);

/** { left: [...], right: [...] } top to bottom - the saved layout, or the old dealt one. */
export function placement(prefs = getState().prefs) {
  if (Array.isArray(prefs.railLeft) || Array.isArray(prefs.railRight)) {
    const seen = new Set();
    const clean = a => (a || []).filter(id => VALID(id) && !seen.has(id) && seen.add(id));
    return { left: clean(prefs.railLeft), right: clean(prefs.railRight) };
  }
  const ids = (prefs.sidePanels || []).filter(VALID);
  const k = Math.ceil(ids.length / 2);
  return { left: ids.slice(0, k), right: ids.slice(k) };
}

/** Save a layout (inside an update()). sidePanels mirrors it, in reading order, for anything older. */
export function setPlacement(prefs, { left, right }) {
  prefs.railLeft = [...left];
  prefs.railRight = [...right];
  prefs.sidePanels = [...left, ...right];
}

/** Move panel id to side ('left' | 'right') at index (end when null), or take it off (side null). */
export function placePanel(id, side, index = null) {
  update(x => {
    const pl = placement(x.prefs);
    for (const k of ['left', 'right']) pl[k] = pl[k].filter(v => v !== id);
    if (side) pl[side].splice(index == null ? pl[side].length : Math.max(0, Math.min(index, pl[side].length)), 0, id);
    setPlacement(x.prefs, pl);
  });
}

function chosen() { const p = placement(); return [...p.left, ...p.right]; }

function layout() {
  const { left: l, right: r } = placement();
  const RAIL_W = railWidth();
  const room = innerWidth >= PAGE_MIN + RAIL_W * ((l.length ? 1 : 0) + (r.length ? 1 : 0));
  const showL = room && l.length > 0, showR = room && r.length > 0;
  hiddenForWidth = l.length + r.length > 0 && !room;
  left.classList.toggle('on', showL);
  right.classList.toggle('on', showR);
  left.dataset.count = l.length;
  right.dataset.count = r.length;
  const root = document.documentElement.style;
  root.setProperty('--rail-w', RAIL_W + 'px');
  root.setProperty('--rail-l', showL ? RAIL_W + 'px' : '0px');
  root.setProperty('--rail-r', showR ? RAIL_W + 'px' : '0px');
  window.dispatchEvent(new Event('rails'));
}

/** Redraw the panels (cheap - called on every store change, skipped when nothing they show moved). */
export function renderRails(force = false) {
  if (!left || dragging) return;
  const s = getState();
  const pl = placement();
  const info = makeDayInfo(s)(new Date());
  // What the panels depend on, so a keystroke elsewhere does not rebuild them.
  const sig = JSON.stringify([pl, info.percentage, info.completedTasks, info.totalTasks,
    s.tasks.map(t => t.id + (t.isCompleted ? 1 : 0) + t.name).join('|'), s.completions.length,
    !!s.focus.running, s.focus.running?.pausedAt, s.focus.mode, s.prefs.focusSilent, s.prefs.railClockRed, s.prefs.railFocusRed, s.focus.sessions.length, s.progress.length, planFor(s.sport, Date.now()).map(p => p.id + p.title + planDone(s, p, Date.now())).join('|'), rec?.kind, rec?.phase, new Date().toDateString()]);
  if (!force && sig === lastSig) return layout();
  lastSig = sig;
  // A panel you are typing in keeps its own node (caret, draft); every other one is drawn fresh.
  const ae = document.activeElement;
  const keep = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') ? ae.closest('.rail .rp') : null;
  for (const [rail, ids] of [[left, pl.left], [right, pl.right]]) {
    const frag = document.createDocumentFragment();
    for (const id of ids) {
      if (keep && keep.dataset.panel === id) { frag.appendChild(keep); if (id === 'tasks') drawTaskList(keep); continue; }
      const t = document.createElement('template');
      t.innerHTML = panel(id);
      const node = t.content.firstElementChild;
      wire(node);
      frag.appendChild(node);
    }
    rail.replaceChildren(frag);
  }
  layout();
  liveTick();
}

function panel(id) {
  return `<section class="rp rp-${id}" data-panel="${id}">${BODY[id](getState())}</section>`;
}

// ---------- The panels ----------
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function todayTasks(s) {
  const due = s.tasks.filter(t => isDueToday(t) && (!t.isCompleted || !t.completedAt || t.completedAt >= startOfDay() || t.isRecurring));
  return due.map(t => ({ t, done: taskDoneToday(s, t) }))
    .sort((a, b) => (a.done - b.done) || (b.t.isRecurring - a.t.isRecurring) || a.t.createdAt - b.t.createdAt);
}

const MIC = '<svg viewBox="0 0 24 24"><rect x="9" y="2.8" width="6" height="11.4" rx="3"/><path d="M6.2 11a5.8 5.8 0 0 0 11.6 0M12 16.8v4"/></svg>';
const DICTATE = '<svg viewBox="0 0 24 24"><path d="M4 7h9M4 12h6M4 17h9"/><path d="M16 9v6M19 7v10M22 10v4"/></svg>';

// hours and minutes carry the clock; the seconds tick beside them a size down, so the whole
// thing still fits a slim panel
const clockText = d => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
// PLAIN TEXT, THE FONT'S OWN SPACING. The digits are not all one width (a 1 is narrower than an 8).
// Fixed cells kept the size still but left crooked gaps - a 1 swam in its cell, the colon sat near
// one digit and far from the next. So the clock is set as ordinary tight text, and the SIZE is
// fitted to the widest time there is (CLOCK_WIDEST), never to the time on screen: it cannot change
// from one second to the next.
const CLOCK_WIDEST = '00:00:00';   // 0 is the widest digit in Make Yourself Sans Bold
const clockHtml = d => `<span class="rc">${clockText(d)}</span>`;
function clockTick(n, d) {
  const rc = n.querySelector('.rc'), t = clockText(d);
  if (!rc) { n.innerHTML = clockHtml(d); return; }
  if (rc.textContent !== t) rc.textContent = t;
}
/**
 * THE CLOCK FILLS ITS PANEL. Hours, minutes and seconds are one size, and that size is whatever
 * makes the eight characters exactly as wide as the panel - measured, because the panel's width
 * depends on the window, the zoom and which side it sits on. In a short panel (two or three
 * stacked) the height sets the limit instead, so nothing below it is pushed out.
 */
const CLOCK_TALL = 1;      // the digits are drawn at their natural height
const clockWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fitClocks()) : null;
function fitClocks() {
  const want = [];
  document.querySelectorAll('.rail .rp-clock, .rail .rp-fclock').forEach(el => {
    const text = el.querySelector('.rc'), panel = el.closest('.rp');
    if (!text || !panel) return;
    clockWatch?.observe(el);            // the panel slides open and the window is resized: fit again then
    if (!el.clientWidth) return;
    const now = parseFloat(getComputedStyle(el).fontSize) || 100;
    // measured on the widest time, then put back - nothing is painted in between
    const shown = text.textContent;
    text.textContent = CLOCK_WIDEST;
    const w = text.getBoundingClientRect().width;
    text.textContent = shown;
    // both widths from the same ruler: the app is zoomed (prefs.zoom), and clientWidth is not
    const box = el.getBoundingClientRect().width;
    if (!w || !box) return;
    // a short panel (three stacked) has to keep its numbers on screen: the clock takes less of it
    // the Focus panel carries more under its clock (state, RUN, the two numbers), so less of the height is the clock's
    const byHeight = panel.clientHeight * (el.classList.contains('rp-fclock') ? .24 : panel.clientHeight < 220 ? .3 : .4);
    const fill = w / box;
    // THE FRAME IS THE LIMIT: 97% of it. The measured width is always CLOCK_WIDEST's, so this only
    // changes when the panel does.
    const size = Math.max(20, Math.floor(Math.min(now * .97 / fill, byHeight)));
    want.push([el, size, now]);
  });
  // Today's clock and the Focus clock are ONE size when both are showing (the smaller of the two
  // fits), so the two panels read as a pair
  const pair = want.filter(([el]) => el.closest('.rp-day, .rp-focus'));
  const both = pair.some(([el]) => el.closest('.rp-day')) && pair.some(([el]) => el.closest('.rp-focus')) ? Math.min(...pair.map(w => w[1])) : 0;
  for (const [el, size, now] of want) { const s2 = both && pair.some(w => w[0] === el) ? both : size; if (Math.abs(s2 - now) >= 2) el.style.fontSize = s2 + 'px'; }
}
// a timer, not a frame: a window that is not being drawn gets no frames, and the clock would stay unfitted
const fitSoon = () => setTimeout(fitClocks, 0);
window.addEventListener('rails', fitSoon);
window.addEventListener('resize', fitSoon);
document.fonts?.ready.then(fitClocks);

const BODY = {
  day(s) {
    const d = new Date();
    const info = makeDayInfo(s)(d);
    const pct = Math.round(info.percentage);
    const left = Math.max(0, info.totalTasks - info.completedTasks);
    // THE DAY'S PLAN is Spartan's (Discipline > Spartan > PLAN), not the task list - the Tasks panel
    // already shows the tasks. Every line planned for this weekday, ticked once it is logged; the
    // fewer there are, the bigger they are set (data-n), and a long day scrolls.
    const plan = planFor(s.sport, d.getTime());
    const size = plan.length <= 2 ? 'l' : plan.length <= 4 ? 'm' : plan.length <= 6 ? 's' : 'xs';
    const sub = p => [p.targetSets > 0 ? `${SF.setsByReps(p.targetSets, p.targetReps)} sets` : '', p.targetMinutes > 0 ? `${p.targetMinutes} min` : '', p.targetMeters > 0 ? SF.distance(p.targetMeters) : '', p.note || ''].filter(Boolean).join(' · ');
    const planHtml = plan.length ? `<div class="rd-plan" data-n="${size}">${plan.map(p => {
      const done = planDone(s, p, d.getTime()), t = sub(p);
      return `<button class="rd-pi ${done ? 'done' : ''}" data-act="plan" title="Open the plan in Spartan"><i class="rt-box"></i><span class="rd-pt"><b>${esc(p.title || disciplineOf(s.sport, p.disciplineId)?.name || '')}</b>${t ? `<small>${esc(t)}</small>` : ''}</span></button>`;
    }).join('')}</div>` : '<button class="rd-state" data-act="plan" title="Plan your day in Spartan">Nothing planned today.</button>';
    return `<div class="rd-top"><div class="rd-when"><span class="rp-eyebrow">TODAY</span><span class="rd-date">${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}</span></div><div class="rd-ink" role="group" aria-label="Clock colour"><button class="${s.prefs.railClockRed ? '' : 'on'}" data-act="clock-bone" title="White clock">CALM</button><button class="red ${s.prefs.railClockRed ? 'on' : ''}" data-act="clock-blood" title="Red clock">ALERT</button></div></div>
      <div class="rp-clock ${s.prefs.railClockRed ? 'red' : ''}" data-live="clock">${clockHtml(d)}</div>
      ${planHtml}
      <div class="rd-meter"><i style="width:${Math.min(100, pct)}%"></i></div>
      <div class="rd-nums"><span><b>${pct}%</b></span><span><b>${info.completedTasks}</b> done</span><span><b>${left}</b> left</span></div>`;
  },
  tasks() {
    return `<div class="rp-eyebrow rt-head" data-act="tasks">TASKS · <span class="rt-count"></span></div>
      <div class="rt-list"></div>
      <button class="rt-add" data-act="add-task"><b>+</b> Add a task</button>`;
  },
  focus(s) {
    const r = s.focus.running;
    const running = !!r && !r.pausedAt;
    // Set like the Today panel: left, the mode as a name you can read, the clock as wide as the panel
    // (fitClocks). A session that is running counts as one of today's sessions - it has begun.
    return `<div class="rd-top rf-head"><span class="rp-eyebrow">FOCUS</span><div class="rd-ink" role="group" aria-label="Clock colour"><button class="${s.prefs.railFocusRed ? '' : 'on'}" data-act="fclock-bone" title="White clock">CALM</button><button class="red ${s.prefs.railFocusRed ? 'on' : ''}" data-act="fclock-blood" title="Red clock">ALERT</button></div>
        <div class="rd-date rf-line"><button class="rf-mode" data-act="mode" title="Choose your mode"><span>${esc(r?.mode || s.focus.mode)}</span><i>▾</i></button><button class="rf-more" data-act="fset" title="Focus settings">⋯</button></div></div>
      <button class="rp-fclock ${running ? 'running' : ''} ${s.prefs.railFocusRed ? 'red' : ''}" data-act="open-focus" title="Open Focus"><span class="rc" data-live="focus">${fmtHMS(focus.elapsedNow())}</span></button>
      <div class="rp-fstate ${running ? 'on' : ''}"><i></i>${running ? 'In flow' : r ? 'On a break' : 'Ready'}</div>
      <button class="rp-run ${running ? 'on' : ''}" data-act="run">${running ? 'BREAK' : 'RUN'}</button>
      ${r ? '<div class="rf-row"><button data-act="freset" title="Throw this session away">RESET</button><button data-act="fend" title="End the session and keep the time">END</button></div>' : ''}
      <div class="rp-split"><div><b data-live="ftoday">${fmtShortDuration(focusTotals(s).today)}</b><span>today</span></div>
        <div><b>${s.focus.sessions.filter(x => x.endedAt >= startOfDay()).length + (r ? 1 : 0)}</b><span>sessions</span></div></div>`;
  },
  month(s) {
    const info = makeDayInfo(s);
    const today = new Date();
    // Free keeps the last 7 days in every chart - this one too.
    const n = isPro() ? 30 : FREE.historyDays;
    const days = Array.from({ length: n }, (_, i) => addDays(today, i - n + 1)).map(d => ({ d, p: info(d).percentage }));
    const full = days.filter(x => x.p >= 100).length;
    const avg = Math.round(days.reduce((a, x) => a + x.p, 0) / days.length);
    const lvl = p => (p >= 100 ? 5 : p >= 75 ? 4 : p >= 50 ? 3 : p >= 25 ? 2 : p > 0 ? 1 : 0);
    return `<div class="rp-eyebrow">LAST ${n} DAYS</div>
      <div class="rp-dots"${n === 7 ? ' style="grid-template-columns:repeat(7,1fr)"' : ''}>${days.map((x, i) => `<i class="l${lvl(x.p)} ${i === n - 1 ? 'today' : ''}" title="${x.d.getDate()} ${MONTHS[x.d.getMonth()]} - ${Math.round(x.p)}%" style="--i:${i}"></i>`).join('')}</div>
      <div class="rp-split"><div><b>${full}</b><span>full days</span></div><div><b>${avg}%</b><span>average</span></div></div>`;
  },
  note() {
    // the recorder: what it is doing with a light and the time on one line, the meter under it,
    // and how to stop under that
    const sending = rec?.phase === 'sending';
    const busy = rec ? `<span class="rr-top"><i class="rr-dot"></i><span class="rr-label">${sending ? 'WRITING…' : rec.kind === 'voice' ? 'REC' : 'LISTENING'}</span>${sending ? '' : '<b data-live="rec">0:00</b>'}</span><canvas class="rp-wave"></canvas>${sending ? '' : '<span class="rr-hint">Click to finish</span>'}` : '';
    return `<div class="rp-eyebrow" data-act="ideas">DAEDALUS</div>
      <textarea class="rp-notefield" placeholder="A thought, before it goes…" rows="4" maxlength="2000"></textarea>
      ${rec ? `<button class="rp-rec ${rec.phase}" data-act="rec-stop">${busy}</button>` : ''}
      <div class="rp-note-foot">
        <button class="rp-ic" data-act="voice" title="Voice note - saved to today's page">${MIC}</button>
        <button class="rp-ic" data-act="dictate" title="Dictate - your words appear as text">${DICTATE}</button>
        <button class="rp-save" data-act="note">SAVE</button>
      </div>`;
  }
};

function wire(root) {
  const act = (k, fn) => root.querySelectorAll(`[data-act="${k}"]`).forEach(b => { b.onclick = fn; });
  act('tasks', () => goTo?.('tasks'));
  act('plan', () => { update(x => { x.prefs.fiveTab = 'spartan'; }, { silent: true }); goTo?.('discipline'); });
  // the clock's colour, set right where the clock is: CALM (white) or ALERT (red)
  act('clock-bone', () => { update(x => { x.prefs.railClockRed = false; }); play('tap'); });
  act('clock-blood', () => { update(x => { x.prefs.railClockRed = true; }); play('tap'); });
  act('fclock-bone', () => { update(x => { x.prefs.railFocusRed = false; }); play('tap'); });
  act('fclock-blood', () => { update(x => { x.prefs.railFocusRed = true; }); play('tap'); });
  act('open-focus', () => focus.open());
  act('run', () => { focus.toggleRun(); renderRails(true); });
  act('freset', () => { focus.resetSession(); renderRails(true); });
  act('fend', () => { focus.endSession(); renderRails(true); });
  act('mode', e => focusModes(e.currentTarget));
  act('fset', e => focusSettings(e.currentTarget));
  act('add-task', e => { spin(e.currentTarget.querySelector('b')); addTaskSheet(); });
  act('ideas', () => goTo?.('discipline'));
  const ta = root.querySelector('.rp-notefield');
  if (ta) {
    ta.value = noteDraft;
    ta.addEventListener('input', () => { noteDraft = ta.value; });
    act('note', () => saveNote(ta));
    act('voice', () => startRec('voice'));
    act('dictate', () => startRec('dictate', ta));
    act('rec-stop', () => stopRec());
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveNote(ta); } });
    ta.addEventListener('blur', () => setTimeout(() => renderRails(), 50));
    const cv = root.querySelector('.rp-wave');
    if (cv && rec?.stream) { const w = new Wave(cv, { compact: true, stroke: 7 }); try { w.follow(analyserForStream(rec.stream)); } catch (_) { w.start(); } rec.wave = w; }
  }
  if (root.dataset.panel === 'tasks') {
    drawTaskList(root);
  }
}

// ---------- Tasks widget ----------
function drawTaskList(root) {
  const s = getState();
  const items = todayTasks(s);
  const list = root.querySelector('.rt-list');
  if (!list) return;
  root.querySelector('.rt-count').textContent = `${items.filter(x => x.done).length}/${items.length}`;
  // Like the phone's widget on "Left": only what is still to do; a ticked row leaves.
  const left = items.filter(x => !x.done);
  const spent = t => taskSpentMs(t);
  const clock = ms => { const x = fmtHMS(ms); return x.startsWith('00:') ? x.slice(3) : x; };   // 04:12, not 00:04:12 - the panel is narrow
  // The task's own timer, as on the Tasks page: a small capsule at the row's end; pressed, it opens
  // and the time runs in it. One timer at a time.
  list.innerHTML = left.length ? left.map(({ t }) => `<div class="rt-row" role="button" data-tt="${esc(t.id)}" title="${esc(t.name)}${t.description ? ' - ' + esc(t.description) : ''}&#10;&#10;Click: done · Double-click: read it all · Triple-click: delete">
      <i class="rt-box"></i><span>${esc(t.name)}</span>${t.isRecurring ? (t.taskType === 'DAILY' ? '<em>daily</em>' : '<em>habit</em>') : ''}<button class="task-timer rt-tm ${t.timerStartedAt ? 'on' : ''}" data-tm="${esc(t.id)}" title="${t.timerStartedAt ? 'Pause the timer' : 'Start a timer for this'}"><canvas class="tball" width="56" height="56"></canvas><span class="tt" data-rlive="${t.timerStartedAt ? esc(t.id) : ''}">${t.timerStartedAt ? clock(spent(t)) : spent(t) ? fmtShortDuration(spent(t)) : ''}</span></button></div>`).join('')
    : `<div class="rt-empty">${items.length ? 'All done.' : 'Nothing for today yet.'}</div>`;
  startBalls();
  list.querySelectorAll('[data-tm]').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); toggleTimer(b.dataset.tm); play('tap'); drawTaskList(root); }, true));
  list.querySelectorAll('[data-tm]').forEach(b => b.addEventListener('contextmenu', ev => { ev.preventDefault(); ev.stopPropagation(); openTimerSheet(b.dataset.tm); }));
  clearInterval(root._tick);
  if (left.some(({ t }) => t.timerStartedAt)) root._tick = setInterval(() => {
    if (!root.isConnected) return clearInterval(root._tick);
    root.querySelectorAll('[data-rlive]').forEach(n => { const t = getState().tasks.find(x => x.id === n.dataset.rlive); if (t?.timerStartedAt) n.textContent = clock(spent(t)); });
  }, 1000);
  // The Tasks page's gestures: one click = done, two = the whole name and description (a name cut
  // short by the panel can be read), three = delete (with Undo).
  list.querySelectorAll('[data-tt]').forEach(b => clicks(b, {
    one() {
      if (b.classList.contains('done')) return;
      b.classList.add('done', 'leaving');
      setTimeout(() => { toggleTask(b.dataset.tt); drawTaskList(root); }, 430);
    },
    two: () => taskDetail(b.dataset.tt),
    three: () => deleteWithUndo(b.dataset.tt)
  }));
}

// ---------- Focus widget: mode and settings ----------
function focusModes(anchor) {
  const cur = getState().focus.running?.mode || getState().focus.mode;
  popMenu(anchor, focus.modeList().map(m => `<button class="dp-row ${m === cur ? 'on' : ''}" data-m="${esc(m)}">${esc(m)}</button>`).join(''), (m, close) => {
    m.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { close(); focus.setMode(b.dataset.m); play('tap'); renderRails(true); });
  });
}

function focusSettings(anchor) {
  const p = getState().prefs;
  const sw = (k, label) => `<button class="dp-row rf-set" data-k="${k}"><span>${label}</span><i class="switch ${p[k] ? 'on' : ''}"></i></button>`;
  popMenu(anchor, sw('focusSilent', 'Silent Focus') + sw('focusStartSound', 'Start sound') + sw('focusEndSound', 'End sound')
    + '<button class="dp-row" data-o="stats">Focus statistics</button><button class="dp-row" data-o="open">Open Focus</button>', (m, close) => {
    m.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
      update(x => { x.prefs[b.dataset.k] = !x.prefs[b.dataset.k]; });
      b.querySelector('.switch').classList.toggle('on');
    });
    m.querySelector('[data-o="open"]').onclick = () => { close(); focus.open(); };
    m.querySelector('[data-o="stats"]').onclick = () => { close(); openFocusStats({ openFocus: focus.open }); };
  });
}

/** A task for today, as the Tasks widget and the island add it. False when nothing was added. */
export function addTodayTask(text) {
  const name = (text || '').trim();
  if (!name) return false;
  if (getState().tasks.length >= FREE.tasks && !requirePro(`Free keeps ${FREE.tasks} tasks and habits.`)) return false;
  update(st => {
    st.tasks.push({ id: newTaskId(), name, description: '', category: 'OTHER', createdAt: Date.now(), isCompleted: false, completedAt: null,
      points: 10, timerMs: 0, isRecurring: false, daysOfWeek: [], taskType: 'TASK', reminderAt: null, reminderFired: false, lastModified: Date.now() });
  });
  play('pop');
  return true;
}

// ---------- Daedalus widget: note, voice note, dictation ----------
let noteDraft = '';
let rec = null;   // { kind: 'voice' | 'dictate', phase: 'rec' | 'sending', started, stream, stop(), wave }

/**
 * The phone widget's DaedalusInbox rule: ONE PAGE PER DAY. The first note of a day creates that
 * day's page ("Monday, 21 September 2026", marked with inboxDay so a rename does not lose it) and
 * everything lands in it - the same page the phone's quick capture writes to.
 */
export function toInbox(blocks) {
  const d = new Date();
  const key = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const s = getState();
  if (!s.ideas.some(i => i.inboxDay === key) && s.ideas.length >= FREE.ideaPages && !requirePro(`Free keeps ${FREE.ideaPages} idea pages.`)) return false;
  update(x => {
    let p = x.ideas.find(i => i.inboxDay === key);
    if (!p) { p = ideaPage({ title: `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`, inboxDay: key }); x.ideas.push(p); }
    p.blocks.push(...blocks);
    p.updatedAt = Date.now();
  });
  return true;
}

/** Lines of text into today's Daedalus page, one to-do each. */
export function saveNoteText(text) {
  const lines = (text || '').split('\n').map(x => x.trim()).filter(Boolean);
  return lines.length > 0 && toInbox(lines.map(t => ideaBlock(IT.TODO, { text: t })));
}

/** A recorded voice note (webm bytes) into today's Daedalus page. */
export async function saveVoiceBytes(bytes, ms) {
  if (!window.desktop?.saveMedia) return false;
  const uri = await window.desktop.saveMedia(bytes, '.webm');
  const sec = Math.round(ms / 1000);
  return toInbox([ideaBlock(IT.VOICE, { mediaUri: uri, text: 'Voice note', description: `${Math.floor(sec / 60)}:${pad(sec % 60)}` })]);
}

function saveNote(ta) {
  if (!saveNoteText(ta.value)) return;
  ta.value = ''; noteDraft = '';
  play('pop');
  toast('Saved to Daedalus');
}

async function startRec(kind, ta) {
  if (rec) return stopRec();
  if (kind === 'dictate' && !(cloudDictationPossible() && await canRecordAac())) return systemDictation(ta);
  try {
    if (kind === 'dictate') {
      const h = await recordAac();
      rec = { kind, phase: 'rec', started: Date.now(), stream: h.stream, stop: h.stop, cancel: h.cancel };
    } else {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? { mimeType: 'audio/webm;codecs=opus' } : undefined);
      const chunks = [];
      mr.ondataavailable = e => e.data.size && chunks.push(e.data);
      mr.start(250);
      rec = {
        kind, phase: 'rec', started: Date.now(), stream,
        stop: () => new Promise(res => { mr.onstop = () => { stream.getTracks().forEach(t => t.stop()); res(new Blob(chunks, { type: 'audio/webm' })); }; mr.stop(); })
      };
    }
    play('tap');
  } catch (_) {
    rec = null;
    return toast('No microphone access');
  }
  renderRails(true);
}

async function stopRec() {
  if (!rec || rec.phase !== 'rec') return;
  const r = rec;
  const ms = Date.now() - r.started;
  r.phase = 'sending';
  r.wave?.stop();
  renderRails(true);
  try {
    if (r.kind === 'voice') {
      const blob = await r.stop();
      if (ms < 700) return;
      if (!window.desktop?.saveMedia) return toast('Voice notes work in the installed app');
      const uri = await window.desktop.saveMedia(new Uint8Array(await blob.arrayBuffer()), '.webm');
      const sec = Math.round(ms / 1000);
      if (toInbox([ideaBlock(IT.VOICE, { mediaUri: uri, text: 'Voice note', description: `${Math.floor(sec / 60)}:${pad(sec % 60)}` })])) {
        play('pop'); toast('Voice note saved to Daedalus');
      }
    } else {
      const { files } = await r.stop();
      const text = await transcribe(files);
      if (!text) { toast('Nothing was heard'); return; }
      noteDraft = (noteDraft ? noteDraft.replace(/\s*$/, ' ') : '') + text;
      play('shimmer');
    }
  } catch (e) {
    const reason = e?.details?.reason || e?.reason || '';
    const why = { not_pro: 'Cloud dictation needs Pro active on your phone - using Windows voice typing.',
      signed_out: 'Sign in to use cloud dictation - using Windows voice typing.',
      quota: 'Today\'s dictation minutes are used up - using Windows voice typing.' }[reason];
    toast(why || 'Dictation did not work - using Windows voice typing.');
    if (r.kind === 'dictate') { rec = null; renderRails(true); return systemDictation(document.querySelector('.rail .rp-notefield')); }
  } finally {
    rec = null;
    renderRails(true);
  }
  if (r.kind === 'dictate') {
    const ta = document.querySelector('.rail .rp-notefield');
    if (ta) { ta.value = noteDraft; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
}

function liveTick() {
  const d = new Date();
  document.querySelectorAll('.rail [data-live="clock"]').forEach(n => { clockTick(n, d); });
  document.querySelectorAll('.rail [data-live="focus"]').forEach(n => { n.textContent = fmtHMS(focus.elapsedNow()); });
  document.querySelectorAll('.rail [data-live="ftoday"]').forEach(n => { n.textContent = fmtShortDuration(focusTotals(getState()).today); });
  if (rec) {
    const sec = Math.floor((Date.now() - rec.started) / 1000);
    document.querySelectorAll('.rail [data-live="rec"]').forEach(n => { n.textContent = `${Math.floor(sec / 60)}:${pad(sec % 60)}`; });
  }
  // A session started or stopped somewhere else (Focus, the pill, the phone) - catch up.
  const r = getState().focus.running;
  const btn = document.querySelector('.rail .rp-run');
  if (btn && btn.classList.contains('on') !== (!!r && !r.pausedAt)) renderRails(true);
}

// ---------- Press, hold and drag a panel anywhere ----------
// Hold the mouse on a panel (not on its buttons or fields) for a moment, or just start moving it:
// the panel lifts and follows the pointer. Both sides light up as places to drop - even a side
// that has nothing yet - and a gap opens where it will land. Let go to put it there; Esc puts it back.
let dragging = null;
function installDrag() {
  const INTERACTIVE = 'button, input, textarea, a, select, [contenteditable], .rt-list';
  document.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const card = e.target.closest?.('.rail .rp');
    if (!card || e.target.closest(INTERACTIVE)) return;
    const sx = e.clientX, sy = e.clientY;
    let started = false;
    const hold = setTimeout(() => begin(), 260);
    const move = ev => {
      if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) begin();
      if (started) follow(ev);
    };
    const up = ev => { clearTimeout(hold); cleanup(); if (started) drop(ev); };
    const key = ev => { if (ev.key === 'Escape' && started) { cleanup(); cancel(); } };
    function cleanup() { removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); removeEventListener('keydown', key, true); }
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
    addEventListener('keydown', key, true);
    function begin() {
      if (started) return;
      started = true;
      clearTimeout(hold);
      const r = card.getBoundingClientRect();
      const ghost = card.cloneNode(true);
      ghost.classList.add('rp-ghost');
      Object.assign(ghost.style, { width: r.width + 'px', height: r.height + 'px', left: r.left + 'px', top: r.top + 'px' });
      document.body.appendChild(ghost);
      const gap = document.createElement('div');
      gap.className = 'rp-gap';
      gap.style.height = Math.min(r.height, 160) + 'px';
      card.classList.add('rp-lifted');
      dragging = { card, ghost, gap, dx: sx - r.left, dy: sy - r.top, id: card.dataset.panel };
      document.body.classList.add('rails-dragging');
      for (const rail of [left, right]) rail.classList.add('drop-zone');
      play('tap');
      follow(e);
    }
  }, true);
}

function target(ev) {
  const side = ev.clientX < innerWidth / 2 ? 'left' : 'right';
  const rail = side === 'left' ? left : right;
  const cards = [...rail.querySelectorAll('.rp:not(.rp-lifted)')];
  let i = cards.findIndex(c => { const r = c.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
  if (i < 0) i = cards.length;
  return { side, rail, cards, i };
}

function follow(ev) {
  const d = dragging;
  if (!d) return;
  d.ghost.style.transform = `translate(${ev.clientX - d.dx - parseFloat(d.ghost.style.left)}px, ${ev.clientY - d.dy - parseFloat(d.ghost.style.top)}px) rotate(${ev.clientX < innerWidth / 2 ? -1.2 : 1.2}deg)`;
  const t = target(ev);
  for (const rail of [left, right]) rail.classList.toggle('drop-here', rail === t.rail);
  if (t.i < t.cards.length) t.rail.insertBefore(d.gap, t.cards[t.i]); else t.rail.appendChild(d.gap);
}

function finish() {
  const d = dragging;
  dragging = null;
  d.ghost.remove(); d.gap.remove();
  d.card.classList.remove('rp-lifted');
  document.body.classList.remove('rails-dragging');
  for (const rail of [left, right]) rail.classList.remove('drop-zone', 'drop-here');
}

function drop(ev) {
  const d = dragging;
  if (!d) return;
  const t = target(ev);
  finish();
  placePanel(d.id, t.side, t.i);
  play('pop');
  renderRails(true);
}

function cancel() { if (dragging) { finish(); renderRails(true); } }
