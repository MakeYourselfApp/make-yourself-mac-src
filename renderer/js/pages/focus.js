// Focus mode - the phone's FocusModeActivity as a full-window layer. The timer lives in the
// data (startedAt/accumulated), not in the page, so it keeps counting while the window sits
// in the tray and survives a restart of the app.

import { getState, update } from '../store.js';
import { esc, openSheet, toast, listSheet, promptSheet } from '../ui.js';
import { fmtHMS, fmtShortDuration, focusTotals, startOfDay, taskSpentMs } from '../logic.js';
import { play } from '../sound.js';
import { requirePro, FREE } from '../pro.js';
import { guardMedia } from '../mediaguard.js';
import { hero, impact, motionOn, popIn } from '../motion.js';

const LINES = ['Win the day', 'Think less, do more', 'Stay hard', 'No zero days', 'Earn it', 'Be the one who finishes'];
const QUOTE = '"The effects of small habits compound over time. For example, if you can get just 1 percent better each day, you\'ll end up with results that are nearly 37 times better after one year." - Atomic Habits';

let layer = null;
let tick = null;
let openNow = false;
let lastReset = null;      // the session RESET threw away, for RETURN LAST RESET
const MAX_MODES = 16;      // FocusModeActivity.MAX_MODES
/** Pinned modes first (locked at the top, in their own order), then the rest. */
function orderedModes(f) {
  const pinned = f.pinned || [];
  return [...f.modes.filter(m => pinned.includes(m)), ...f.modes.filter(m => !pinned.includes(m))];
}

export const isOpen = () => openNow;
/** The running session's time, for the side panel. */
export const elapsedNow = () => elapsed(getState().focus.running);
/** RUN when stopped or on a break, BREAK while running - the side panel's one button. */
/** The modes in the order Focus shows them, and picking one - for the side panel. */
export const modeList = () => orderedModes(getState().focus);
export function setMode(m) {
  update(x => { x.focus.mode = m; if (x.focus.running) x.focus.running.mode = m; }, { silent: true });
  if (openNow) render();
}
/** RESET and ESCAPE FROM FLOW, from outside the Focus page. */
export const resetSession = () => reset();
export const endSession = () => escapeFromFlow();
/** The session changed on the phone (timersync.js): the pill and the open page follow. */
export function refresh() { syncPill(); if (openNow) render(); }
export function toggleRun() { const r = getState().focus.running; if (r && !r.pausedAt) pause(); else run(); }

function elapsed(r) {
  if (!r) return 0;
  return r.accumulated + (r.pausedAt ? 0 : Date.now() - r.startedAt);
}

function sessionStats(s) {
  const done = s.focus.sessions;
  const last = done.length ? done[done.length - 1].ms : 0;
  const avg = days => {
    const from = startOfDay() - days * 864e5;
    const inRange = done.filter(x => x.endedAt >= from);
    // Average per day that had any focus, so one long day does not vanish into thirty empty ones.
    const byDay = new Map();
    inRange.forEach(x => { const k = new Date(x.endedAt).toDateString(); byDay.set(k, (byDay.get(k) || 0) + x.ms); });
    return byDay.size ? [...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size : 0;
  };
  return { last, d7: avg(7), d30: avg(30) };
}

export function mount(el) {
  layer = el;
  document.getElementById('focus-pill').onclick = () => open();
  document.getElementById('task-pill').onclick = () => document.querySelectorAll('#nav button')[1]?.click();
  // Keep the title-bar pill and the tray tooltip in step with a running session.
  setInterval(syncPill, 1000);
  syncPill();
}

export function syncPill() {
  const r = getState().focus.running;
  // A task being timed (the ball on its row) gets its own pill beside the Focus one, as the phone
  // floats a pill for it: the task's name and how long it has been running.
  const timed = getState().tasks.find(t => t.timerStartedAt);
  const tp = document.getElementById('task-pill');
  tp.classList.toggle('on', !!timed);
  // the name and the time are separate pieces, the time in a box of fixed width: the pill is the
  // same size at 00:11:11 as at 00:08:08
  if (timed) { tp.querySelector('.t').textContent = timed.name.length > 26 ? timed.name.slice(0, 25) + '…' : timed.name; tp.querySelector('.tm').textContent = fmtHMS(taskSpentMs(timed)); }
  const pill = document.getElementById('focus-pill');
  // Only while the clock is really counting: on a break (or with nothing running) it is gone.
  const on = !!r && !r.pausedAt && !openNow;
  pill.classList.toggle('on', on);
  if (r) {
    pill.querySelector('.t').textContent = r.pausedAt ? 'Paused' : 'Focus';
    pill.querySelector('.tm').textContent = fmtHMS(elapsed(r));
    window.desktop?.setTrayTitle(`${r.pausedAt ? 'Paused' : 'Focus'} ${fmtHMS(elapsed(r))}`);
  } else if (!timed) {
    window.desktop?.setTrayTitle('');   // a running task timer owns the tooltip then (tasktimer.js)
  }
}

export function open() {
  if (openNow) return;
  openNow = true;
  layer.classList.add('on');
  guardMedia();
  render(true);
  play('focus_open');
  clearInterval(tick);
  tick = setInterval(() => live(), 250);
}

function close() {
  openNow = false;
  layer.classList.add('closing');
  play('whoosh_back');
  setTimeout(() => { layer.classList.remove('on', 'closing'); layer.innerHTML = ''; guardMedia(); }, motionOn() ? 420 : 0);
  clearInterval(tick);
  syncPill();
}

// Under a minute a bar counts in seconds - "0s" for the whole first minute read as a bar that
// was not counting at all.
const barTime = ms => (ms < 60000 ? `${Math.floor((ms || 0) / 1000)}s` : fmtShortDuration(ms));

function live() {
  const s = getState();
  const r = s.focus.running;
  const clock = layer.querySelector('.f-clock');
  if (clock) clock.textContent = fmtHMS(elapsed(r));
  const total = layer.querySelector('.f-total');
  if (total) total.textContent = fmtHMS(focusTotals(s).all);
  const st = sessionStats(s);
  const today = focusTotals(s).today;
  const max = Math.max(elapsed(r), today, st.last, st.d7, st.d30, 60000);
  const tb = layer.querySelector('[data-bar="today"]');
  if (tb) { tb.style.setProperty('--h', `${Math.max(8, today / max * 100)}%`); tb.closest('.f-bar').querySelector('.v').textContent = barTime(today); }
  const now = layer.querySelector('[data-bar="now"]');
  if (now) {
    now.style.setProperty('--h', `${Math.max(8, elapsed(r) / max * 100)}%`);
    now.closest('.f-bar').querySelector('.v').textContent = barTime(elapsed(r));
  }
  const beat = layer.querySelector('.f-beat');
  if (beat) {
    const gap = st.last - elapsed(r);
    beat.textContent = st.last ? (gap > 0 ? `${fmtShortDuration(gap)} to beat last session` : 'Last session beaten') : 'First session - set the bar';
  }
}

function render(entering = false) {
  const s = getState();
  const r = s.focus.running;
  const st = sessionStats(s);
  const e = elapsed(r);
  // TODAY is the whole day so far (every session of today plus the one running) - NOW is only the
  // session on the clock, and LAST SESSION the one before it; he read LAST as "yesterday".
  const today = focusTotals(s).today;
  const max = Math.max(e, today, st.last, st.d7, st.d30, 60000);
  const bar = (key, label, ms) => `<div class="f-bar"><span class="v">${barTime(ms)}</span>
      <div class="cap"><i data-bar="${key}" style="--h:${Math.max(8, ms / max * 100)}%"></i></div><span class="eyebrow">${label}</span></div>`;
  const line = LINES[new Date().getDate() % LINES.length];

  layer.innerHTML = `
    <div class="f-inner">
      <div class="f-top" data-rise>
        <button class="textbtn f-back" data-act="close">←</button>
        <span class="f-total">${fmtHMS(focusTotals(s).all)}</span><span class="muted">Boost hours u invest in yourself.</span>
        <span class="f-mode-tag">${esc(s.focus.mode.toUpperCase())}</span>
        <button class="chip f-silent ${s.prefs.focusSilent ? 'on' : ''}" data-act="silent" title="While Focus runs, nothing arrives on this laptop: Windows goes to Do not disturb">${s.prefs.focusSilent ? 'SILENT' : 'SOUND ON'}</button>
      </div>
      <div class="f-grid">
        <div class="f-left">
          <div class="f-clock ${r && !r.pausedAt ? 'running' : ''}">${fmtHMS(e)}</div>
          <div class="f-buttons" data-rise>
            <button class="btn f-btn ${r && !r.pausedAt ? 'solid' : ''}" data-act="run">RUN</button>
            <button class="btn f-btn ${r && r.pausedAt ? 'solid' : ''}" data-act="break">BREAK</button>
            <button class="btn f-btn" data-act="reset">RESET</button>
          </div>
          ${lastReset ? '<button class="textbtn f-undo" data-act="undo">RETURN LAST RESET</button>' : ''}
          <div class="f-line" data-rise>${esc(line)}</div>
        </div>
        <div class="f-right">
          <div class="card pad f-session" data-rise>
            <div class="row-between"><span class="eyebrow">THIS SESSION</span><span class="muted small f-beat"></span></div>
            <div class="f-bars">${bar('now', 'NOW', e)}${bar('today', 'TODAY', today)}${bar('last', 'LAST SESSION', st.last)}${bar('d7', '7-DAY AVG', st.d7)}${bar('d30', '30-DAY AVG', st.d30)}</div>
          </div>
          <div class="f-modes" data-rise>
            <div class="row-between"><h3>Choose your mode</h3><button class="textbtn f-add" data-act="add-mode" title="Add focus mode">+</button></div>
            ${orderedModes(s.focus).map(m => `<button class="f-mode ${m === s.focus.mode ? 'on' : ''} ${(s.focus.pinned || []).includes(m) ? 'pinned' : ''}" data-mode="${esc(m)}" draggable="true" title="Drag to reorder">${(s.focus.pinned || []).includes(m) ? '<span class="f-pin">●</span>' : ''}<span class="f-mode-name">${esc(m)}</span><span class="f-mode-more" data-more title="Rename, remove or pin this mode">⋯</span></button>`).join('')}
          </div>
          <p class="f-quote" data-rise>${esc(QUOTE)}</p>
        </div>
      </div>
      <button class="btn big f-escape" data-act="escape" data-rise>ESCAPE FROM FLOW</button>
    </div>`;

  layer.querySelectorAll('[data-act="close"]').forEach(b => b.onclick = close);
  layer.querySelector('[data-act="escape"]').onclick = escapeFromFlow;
  layer.querySelector('[data-act="run"]').onclick = run;
  layer.querySelector('[data-act="break"]').onclick = pause;
  layer.querySelector('[data-act="reset"]').onclick = reset;
  layer.querySelector('[data-act="undo"]')?.addEventListener('click', undoReset);
  layer.querySelector('[data-act="silent"]')?.addEventListener('click', toggleSilent);
  layer.querySelectorAll('[data-mode]').forEach(b => b.onclick = e => {
    if (e.target.closest('[data-more]')) { play('tap'); return modeActions(b.dataset.mode); }
    update(x => { x.focus.mode = b.dataset.mode; if (x.focus.running) x.focus.running.mode = b.dataset.mode; }, { silent: true });
    render();
    play('tap');
  });
  layer.querySelector('[data-act="add-mode"]').onclick = addMode;
  let dragFrom = null;
  layer.querySelectorAll('[data-mode]').forEach(b => {
    b.oncontextmenu = e => { e.preventDefault(); modeActions(b.dataset.mode); };
    b.ondragstart = () => { dragFrom = b.dataset.mode; };
    b.ondragover = e => e.preventDefault();
    b.ondrop = e => {
      e.preventDefault();
      const to = b.dataset.mode;
      if (!dragFrom || dragFrom === to) return;
      const pinned = getState().focus.pinned || [];
      if (pinned.includes(dragFrom) !== pinned.includes(to)) return toast('Pinned mode is locked at the top.');
      update(x => { const list = x.focus.modes; const i = list.indexOf(dragFrom), j = list.indexOf(to); list.splice(i, 1); list.splice(j, 0, dragFrom); }, { silent: true });
      render();
    };
  });
  live();

  if (entering && motionOn()) {
    layer.querySelector('.f-inner').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
    hero(layer.querySelector('.f-clock'), 80);
    layer.querySelectorAll('.f-btn').forEach((b, i) => b.animate([
      { opacity: 0, transform: `scale(.5) rotate(${i === 1 ? 0 : i ? 8 : -8}deg)` },
      { opacity: 1, transform: 'scale(1.08) rotate(0)', offset: .7 }, { opacity: 1, transform: 'none' }
    ], { duration: 560, delay: 240 + i * 90, easing: 'ease-out', fill: 'backwards' }));
    [...layer.querySelectorAll('[data-rise]')].filter(x => !x.classList.contains('f-buttons')).forEach((x, i) => x.animate([
      { opacity: 0, transform: 'translateY(30px)', filter: 'blur(8px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }
    ], { duration: 700, delay: 300 + i * 70, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }));
  }
}

function run() {
  const r = getState().focus.running;
  if (r && !r.pausedAt) return;
  lastReset = null;
  update(s => {
    if (!s.focus.running) s.focus.running = { startedAt: Date.now(), accumulated: 0, pausedAt: null, mode: s.focus.mode };
    else { s.focus.running.startedAt = Date.now(); s.focus.running.pausedAt = null; }
  }, { silent: true });
  if (getState().prefs.focusStartSound) play('focus_start', { force: true });
  if (!openNow) return syncPill();
  render();
  impact(layer.querySelector('.f-clock'));
}

function pause() {
  const r = getState().focus.running;
  if (!r || r.pausedAt) return;
  update(s => {
    const x = s.focus.running;
    x.accumulated += Date.now() - x.startedAt;
    x.pausedAt = Date.now();
  }, { silent: true });
  play('hit');
  syncPill();
  if (openNow) render();
}

// RESET throws the current session away (the phone's resetSessionTimer) - it is not banked; the
// time you keep is what ESCAPE FROM FLOW ends. RETURN LAST RESET brings it back, as it was.
function reset() {
  const r = getState().focus.running;
  lastReset = r ? { ...r } : null;
  update(s => { s.focus.running = null; });
  play('whoosh_back');
  if (!openNow) return syncPill();
  render();
  popIn(layer.querySelector('.f-clock'));
}

function undoReset() {
  if (!lastReset) return;
  const r = lastReset;
  lastReset = null;
  update(s => { s.focus.running = r; }, { silent: true });
  play('pop');
  render();
}

// ESCAPE FROM FLOW ENDS THE SESSION - the phone's escapeFromFlow. The time is banked into your
// Boost hours and the session log, the clock goes back to zero, the floating timer disappears and
// Focus closes. The ← and Esc only step out of the page and leave the session running (the phone's
// Back), which is why this button used to look like it did nothing: it was only a second ←.
function escapeFromFlow() {
  const r = getState().focus.running;
  const ms = elapsed(r);
  if (r) {
    update(s => {
      if (ms >= 1000) s.focus.sessions.push({ ms, endedAt: Date.now(), mode: s.focus.running.mode || s.focus.mode });
      s.focus.running = null;
    });
    if (ms >= 1000 && getState().prefs.focusEndSound) play('ding', { force: true });
    if (ms >= 60000) toast(`${fmtShortDuration(ms)} invested in yourself`);
  }
  if (!openNow) return syncPill();
  close();
}

function addMode() {
  const f = getState().focus;
  if (f.modes.length >= FREE.focusModes && !requirePro(`Free keeps ${FREE.focusModes} focus modes.`)) return;
  openSheet((el, closeSheet) => {
    let shown = true;
    el.innerHTML = `<h2>Add focus mode</h2>
      <p class="muted f-mode-help">A feature allows you to activate a mode for what you are currently doing. When a mode is active, the time you spend is tracked both in your total self-improvement time and within that specific mode.<br><br>For example, if you choose modes like Learning, Sport, Work, Research, or Skill Upgrade, the app will track exactly how much time you invest in each of them. Over time, it builds statistics showing where your hours went and how much time you truly invested in improving yourself.</p>
      <button class="textbtn" data-v="hide">Hide text</button>
      <input class="field" id="mn" placeholder="Mode name" autofocus maxlength="40" style="margin-top:10px">
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Create mode</button></div>`;
    el.querySelector('[data-v="hide"]').onclick = e => { shown = !shown; el.querySelector('.f-mode-help').hidden = !shown; e.currentTarget.textContent = shown ? 'Hide text' : 'Show text'; };
    const ok = () => {
      const v = el.querySelector('#mn').value.trim().replace(/\s+/g, ' ');
      if (!v) return closeSheet();
      const cur = getState().focus;
      if (!cur.modes.includes(v) && cur.modes.length >= MAX_MODES) return toast(`You can add up to ${MAX_MODES} modes.`);
      update(x => { if (!x.focus.modes.includes(v)) x.focus.modes.push(v); x.focus.mode = v; if (x.focus.running) x.focus.running.mode = v; }, { silent: true });
      closeSheet();
      render();
    };
    el.querySelector('[data-v="0"]').onclick = () => closeSheet();
    el.querySelector('[data-v="1"]').onclick = ok;
    el.querySelector('#mn').onkeydown = e => { if (e.key === 'Enter') ok(); };
  }, { width: 520 });
}

/** Mode options - the phone's long-press on a mode: Remove, Edit mode name, Pin / Unpin. */
async function modeActions(mode) {
  const pinned = (getState().focus.pinned || []).includes(mode);
  const k = await listSheet('Mode options', ['Remove mode', 'Edit mode name', pinned ? 'Unpin mode' : 'Pin mode']);
  if (k === 0) {
    if (getState().focus.modes.length <= 1) return toast('At least one mode must remain.');
    update(x => {
      x.focus.modes = x.focus.modes.filter(m => m !== mode);
      x.focus.pinned = (x.focus.pinned || []).filter(m => m !== mode);
      if (x.focus.mode === mode) x.focus.mode = orderedModes(x.focus)[0];
    }, { silent: true });
    toast(`${mode} removed`);
  }
  if (k === 1) {
    const v = await promptSheet('Edit mode name', { value: mode, placeholder: 'Mode name' });
    const name = (v || '').trim().replace(/\s+/g, ' ');
    if (!name || name === mode) return render();
    if (getState().focus.modes.includes(name)) { toast('This mode name already exists.'); return render(); }
    // The session log keeps the old name on past sessions; they are counted under the new one.
    update(x => {
      x.focus.modes = x.focus.modes.map(m => (m === mode ? name : m));
      x.focus.pinned = (x.focus.pinned || []).map(m => (m === mode ? name : m));
      x.focus.sessions.forEach(ss => { if (ss.mode === mode) ss.mode = name; });
      if (x.focus.mode === mode) x.focus.mode = name;
      if (x.focus.running?.mode === mode) x.focus.running.mode = name;
    });
  }
  if (k === 2) update(x => { const p = new Set(x.focus.pinned || []); if (p.has(mode)) p.delete(mode); else p.add(mode); x.focus.pinned = [...p]; }, { silent: true });
  render();
}

/** Silent Focus: while a session runs, this app sends no notifications (the phone uses Do Not Disturb). */
function toggleSilent() {
  update(x => { x.prefs.focusSilent = !x.prefs.focusSilent; }, { silent: true });
  toast(getState().prefs.focusSilent ? 'Silent while Focus runs - Windows goes to Do not disturb' : 'Notifications back on during Focus');
  render();
}

document.addEventListener('keydown', e => {
  if (!openNow || document.getElementById('sheet-layer').classList.contains('on')) return;
  if (e.key === 'Escape') close();
  if (e.key === ' ') { e.preventDefault(); const r = getState().focus.running; (r && !r.pausedAt) ? pause() : run(); }
});
