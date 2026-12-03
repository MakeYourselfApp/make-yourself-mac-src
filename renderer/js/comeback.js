// Coming back after a break (the phone's Engagement.maybeShowComeback). Somebody away for 3+ days
// returns to a 0% day and a dead streak; this says there is nothing to catch up on and adds one
// 2-minute task for today. Once per absence.
//
// "Away" is measured from the last time this window was in front of the person (focus / visible),
// kept in localStorage on THIS laptop only: a laptop left running in the tray for a week is not
// "in use", and a new settings key would sync to the phone.
import { update } from './store.js';
import { newTaskId } from './sync.js';
import { openSheet, esc } from './ui.js';

const KEY = 'last_seen_ts';
const MIN_DAYS = 3;
const DAY = 86400000;

const read = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; } };
const write = t => { try { localStorage.setItem(KEY, String(t)); } catch { /* ignore */ } };

function addComebackTask() {
  update(st => {
    st.tasks.push({
      id: newTaskId(), createdAt: Date.now(), isCompleted: false, completedAt: null, points: 10, timerMs: 0,
      name: 'First step back', description: 'Two minutes. Tick it and the day is moving again.',
      category: 'OTHER', isRecurring: false, daysOfWeek: [], taskType: 'TASK',
      reminderAt: null, reminderFired: false, lastModified: Date.now()
    });
  });
}

function show(away) {
  openSheet((el, close) => {
    el.innerHTML = `<h2>Welcome back.</h2>
      <p class="muted" style="margin:0">${esc(`${away} days away. Nothing to catch up on: those days stay as they were. Do one small thing and you are back.`)}</p>
      <div class="actions"><button class="btn ghost" data-v="0">Not now</button><button class="btn solid" data-v="1">Add a 2-minute task</button></div>`;
    el.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { if (b.dataset.v === '1') addComebackTask(); close(); });
  }, { width: 460 });
}

let shownFor = 0;
let retryTimer = null;
// the first open of the day plays an intro; no better flag is exposed, so give it the first 20 seconds
const bootAt = Date.now();
const introDone = () => Date.now() - bootAt > 20000;
function check() {
  if (document.hidden) return;
  const last = read();
  const now = Date.now();
  const away = last ? Math.floor((now - last) / DAY) : 0;
  if (away >= MIN_DAYS && shownFor !== last) {
    // The intro, the app lock or another sheet may be on screen: say it a little later instead of
    // replacing it (a sheet closes the one before it) - and keep the old time until it was shown.
    if (document.querySelector('#sheet-layer.on') || !introDone()) {
      if (!retryTimer) retryTimer = setTimeout(() => { retryTimer = null; check(); }, 6000);
      return;
    }
    shownFor = last;
    show(away);
  }
  write(now);
}

export function startComeback() {
  // Wait for the intro / lock screen before saying anything.
  setTimeout(check, 10000);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  setInterval(() => { if (!document.hidden) write(Date.now()); }, 10 * 60 * 1000);
}
