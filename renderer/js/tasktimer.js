// A TASK TIMER WITH A SET LENGTH - the laptop's half of the phone's TaskTimerActivity.
// Right-click a task's ball: a ring, presets (15 min .. 2 h, or your own), Start. While it runs the
// ring empties toward the goal; at the goal the timer stops by itself at exactly the set length,
// the time goes to Focus like any task timer, and a "Time's up" notification comes.
// Outside the app: the taskbar icon fills as a progress bar and the tray tooltip shows the time left.
// The goal is this laptop's own (prefs.taskTimerGoal = { id, ms }), like the phone keeps its own.
import { getState, update } from './store.js';
import { openSheet, toast, promptSheet, esc } from './ui.js';
import { fmtHMS, taskSpentMs } from './logic.js';
import { tf } from './i18n.js';
import { play } from './sound.js';
import { stopTaskTimer } from './pages/tasks.js';
import * as focus from './pages/focus.js';

const PRESETS = [15, 25, 45, 60, 90, 120];
const goalOf = (s = getState()) => s.prefs.taskTimerGoal || null;
const running = (s = getState()) => s.tasks.find(t => t.timerStartedAt) || null;
const label = m => m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60}` : `${m / 60} h`;

/** For a running timer with a goal: how long is left (ms) and how far along (0..1); null otherwise. */
export function goalState(s = getState()) {
  const t = running(s), g = goalOf(s);
  if (!t || !g || g.id !== String(t.id)) return null;
  const done = Date.now() - t.timerStartedAt;
  return { task: t, left: Math.max(0, g.ms - done), frac: Math.min(1, done / g.ms), ms: g.ms };
}

function start(id, ms) {
  update(s => {
    const task = s.tasks.find(x => String(x.id) === String(id));
    if (!task) return;
    s.tasks.forEach(o => { if (o.timerStartedAt && o !== task) stopTaskTimer(s, o); });
    if (!task.timerStartedAt) task.timerStartedAt = Date.now();
    s.prefs.taskTimerGoal = ms ? { id: String(task.id), ms: ms + (Date.now() - task.timerStartedAt) } : null;
  });
  focus.syncPill();
}
function stop(id) {
  update(s => { const t = s.tasks.find(x => String(x.id) === String(id)); if (t?.timerStartedAt) stopTaskTimer(s, t); });
  focus.syncPill();
}

// ------------------------------------------------------------------ every second, app open or not
let lastTitle = null;
setInterval(() => {
  const g = goalState();
  if (g && g.left <= 0) {
    const name = g.task.name || 'Task';
    update(s => { const t = s.tasks.find(x => x.id === g.task.id); if (t?.timerStartedAt) stopTaskTimer(s, t, t.timerStartedAt + g.ms); });
    focus.syncPill();
    play('check');
    if (getState().prefs.notifications !== false) {
      const n = new Notification(tf("Time's up"), { body: tf('%s on %s - added to your Focus hours', label(Math.round(g.ms / 60000)), name), silent: false });
      n.onclick = () => window.desktop?.show();
    }
    toast(`${name}  ·  ${tf("Time's up")}`);
  }
  // the taskbar icon fills while a goal runs; nothing there otherwise
  const p = goalState();
  window.desktop?.setProgress?.(p ? p.frac : -1);
  // the tray tooltip: Focus owns it while Focus runs (focus.js), else the task timer
  if (!getState().focus.running) {
    const t = running();
    const title = !t ? '' : p ? `${t.name} · ${fmtHMS(p.left)}` : `${t.name} ${fmtHMS(taskSpentMs(t))}`;
    if (title !== lastTitle) { lastTitle = title; window.desktop?.setTrayTitle(title); }
  } else lastTitle = null;
}, 1000);

// ------------------------------------------------------------------ the sheet
/** Right-click on a task's ball. */
export function openTimerSheet(id) {
  const task = getState().tasks.find(t => String(t.id) === String(id));
  if (!task) return;
  let pick = 60;   // minutes
  let raf = 0;
  return openSheet((el, close) => {
    const draw = () => {
      const on = !!getState().tasks.find(t => t.id === task.id)?.timerStartedAt;
      el.innerHTML = `<div class="tt-wrap">
        <div class="tt-name">${esc(task.name || 'Task')}</div>
        <div class="tt-ring"><canvas width="560" height="560"></canvas><div class="tt-mid"><b data-big></b><span data-sub></span></div></div>
        ${on ? '' : `<div class="tt-chips">${PRESETS.map(m => `<button class="tt-chip ${m === pick ? 'on' : ''}" data-m="${m}">${label(m)}</button>`).join('')}<button class="tt-chip" data-custom>${esc(tf('Custom'))}</button></div>`}
        <div class="actions">${on
          ? `<button class="btn ghost" data-plus>+15 min</button><button class="btn solid" data-stop>${esc(tf('Stop'))}</button>`
          : `<button class="btn ghost" data-free>${esc(tf('No limit'))}</button><button class="btn solid" data-go>Start</button>`}</div></div>`;
      const q = s => el.querySelector(s);
      el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { pick = +b.dataset.m; play('tap'); draw(); });
      q('[data-custom]')?.addEventListener('click', async () => {
        const v = await promptSheet(tf('Minutes'), { value: String(pick), body: tf('How many minutes? 90 = 1 h 30.'), ok: 'Start', type: 'number' });
        const n = parseInt(v, 10);
        if (n > 0 && n <= 24 * 60) { start(task.id, n * 60000); }
        openTimerSheet(task.id);
      });
      q('[data-go]')?.addEventListener('click', () => { start(task.id, pick * 60000); play('focus_start'); draw(); });
      q('[data-free]')?.addEventListener('click', () => { start(task.id, 0); close(); });
      q('[data-stop]')?.addEventListener('click', () => { stop(task.id); close(); });
      q('[data-plus]')?.addEventListener('click', () => {
        update(s => { const g = s.prefs.taskTimerGoal; if (g && g.id === String(task.id)) g.ms += 15 * 60000; else s.prefs.taskTimerGoal = { id: String(task.id), ms: Date.now() - s.tasks.find(t => t.id === task.id).timerStartedAt + 15 * 60000 }; });
        play('tap');
      });
      paint(q('canvas'), q('[data-big]'), q('[data-sub]'));
    };
    // The ring: a dim track, a white arc with a glow, a pulsing head, a slow sheen going round.
    const paint = (cv, big, sub) => {
      cancelAnimationFrame(raf);
      const c = cv.getContext('2d'), W = cv.width, R = W / 2 - 50, t0 = performance.now();
      let shown = 0;
      const ink = getComputedStyle(document.body).getPropertyValue('--ink').trim() || '#fff';
      const frame = now => {
        if (!cv.isConnected) return;
        const t = getState().tasks.find(x => x.id === task.id);
        const g = goalState();
        const on = !!t?.timerStartedAt;
        let target, bigText, subText;
        if (on && g) { target = 1 - g.frac; bigText = fmtHMS(g.left); subText = tf('TIME LEFT'); }
        else if (on) { target = ((taskSpentMs(t) / 60000) % 60) / 60; bigText = fmtHMS(taskSpentMs(t)); subText = tf('SO FAR'); }
        else { target = pick / 120; bigText = label(pick); subText = tf('SET A TIME'); }
        shown += (target - shown) * 0.12;
        big.textContent = bigText; sub.textContent = subText;
        c.clearRect(0, 0, W, W);
        c.lineCap = 'round';
        c.strokeStyle = ink; c.globalAlpha = 0.12; c.lineWidth = 16;
        c.beginPath(); c.arc(W / 2, W / 2, R, 0, Math.PI * 2); c.stroke();
        const a0 = -Math.PI / 2, a1 = a0 + Math.PI * 2 * Math.max(0.002, shown);
        c.globalAlpha = 1; c.shadowColor = ink; c.shadowBlur = 28; c.lineWidth = 16;
        c.beginPath(); c.arc(W / 2, W / 2, R, a0, a1); c.stroke();
        c.shadowBlur = 0;
        // the sheen: a short bright stretch that walks the track
        const s = ((now - t0) / 4000) % 1 * Math.PI * 2 + a0;
        c.globalAlpha = 0.18; c.lineWidth = 16;
        c.beginPath(); c.arc(W / 2, W / 2, R, s, s + 0.5); c.stroke();
        // the head pulses
        const pulse = 0.5 + 0.5 * Math.sin((now - t0) / 380);
        const hx = W / 2 + R * Math.cos(a1), hy = W / 2 + R * Math.sin(a1);
        c.globalAlpha = 0.25 * (1 - pulse); c.fillStyle = ink;
        c.beginPath(); c.arc(hx, hy, 14 + 18 * pulse, 0, Math.PI * 2); c.fill();
        c.globalAlpha = 1;
        c.beginPath(); c.arc(hx, hy, 12, 0, Math.PI * 2); c.fill();
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };
    draw();
  }, { width: 440 }).finally(() => cancelAnimationFrame(raf));
}
