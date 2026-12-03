// THE RUNNING CLOCKS, LIVE ON BOTH DEVICES: the one Focus session and the one task-row timer.
// The laptop's half of the phone's sync/LiveTimerSync.kt (keep the two in step). FINISHED sessions
// still travel in sync.js's "focus" bundle; this only carries what is running now.
//
// One small document next to the sync manifests, users/{uid}/sync/livetimer, shaped like a
// manifest so the deployed rules accept it:
//   {updatedAt, chunkCount: 0, by, v,
//    fAt, fOn, fRun, fBase, fAcc, fMode,     - Focus: fBase = the moment the clock would read 0
//                                              while running, fAcc = what it shows on a break
//    tAt, tId, tName, tStart}                - task timer: tId '' = none
// Instants, never ticking numbers. Each half has its own time and the newer one wins on its own.
//
// ONLY THE DEVICE WHERE IT HAPPENED BANKS THE TIME. A stop or reset from the phone just clears the
// clock here - the session arrives through the focus bundle, and banking it here too would count
// it twice. Silent Focus stays this laptop's own: quiet.js reads this laptop's switch.
//
// What this laptop knows is kept in state.prefs.timerSync = { fAt, tAt, f, t } (f/t = signatures).
import { doc, onSnapshot, setDoc } from '../vendor/firebase.js';
import { getState, update, onAnyChange } from './store.js';
import { initCloud, syncUser as cloudUser, firestore, onSyncUser as onUser } from './cloud.js';
import * as focus from './pages/focus.js';

let unsub = null, applying = false, busy = Promise.resolve();
const meta = s => (s.prefs.timerSync ||= { fAt: 0, tAt: 0, f: null, t: null });
const pointer = uid => doc(firestore(), 'users', uid, 'sync', 'livetimer');
const queue = fn => (busy = busy.then(fn).catch(e => console.warn('timer sync', e?.code || e?.message || e)));

function focusNow(s) {
  const r = s.focus.running;
  if (!r) return { on: false, run: false, base: 0, acc: 0, mode: '' };
  const mode = r.mode || s.focus.mode || '';
  return r.pausedAt ? { on: true, run: false, base: 0, acc: r.accumulated, mode } : { on: true, run: true, base: r.startedAt - r.accumulated, acc: 0, mode };
}
function taskNow(s) {
  const t = s.tasks.find(x => x.timerStartedAt);
  return t ? { id: String(t.id), name: t.name || '', start: t.timerStartedAt } : { id: '', name: '', start: 0 };
}
const fSig = f => `${f.on}|${f.run}|${f.base}|${f.acc}|${f.on ? f.mode : ''}`;
const tSig = t => `${t.id}|${t.start}`;

async function push() {
  const user = cloudUser(); if (!user) return;
  const s = getState(), m = meta(s), f = focusNow(s), t = taskNow(s);
  await setDoc(pointer(user.uid), {
    updatedAt: Math.max(m.fAt, m.tAt, 1), chunkCount: 0, by: 'laptop', v: 1,
    fAt: m.fAt, fOn: f.on, fRun: f.run, fBase: f.base, fAcc: f.acc, fMode: f.mode,
    tAt: m.tAt, tId: t.id, tName: t.name, tStart: t.start
  });
}

function applyFocus(s, d) {
  const now = Date.now();
  if (!d.fOn) s.focus.running = null;
  else {
    const mode = d.fMode || s.focus.mode;
    s.focus.running = d.fRun ? { startedAt: d.fBase, accumulated: 0, pausedAt: null, mode } : { startedAt: now, accumulated: d.fAcc || 0, pausedAt: now, mode };
    if (d.fMode && s.focus.modes.includes(d.fMode)) s.focus.mode = d.fMode;
  }
}

function applyTask(s, d) {
  // Whatever runs here stops without being banked (the device that stopped it did that).
  for (const t of s.tasks) if (t.timerStartedAt && !(String(t.id) === d.tId && t.timerStartedAt === d.tStart)) t.timerStartedAt = null;
  const t = d.tId && d.tStart ? s.tasks.find(x => String(x.id) === d.tId) : null;
  if (t) t.timerStartedAt = d.tStart;
}

function onPointer(snap) {
  if (snap.metadata?.hasPendingWrites) return;
  queue(async () => {
    const m = meta(getState());
    if (!snap.exists()) { if (m.fAt || m.tAt) return push(); return; }
    const d = snap.data();
    const takeF = (d.fAt || 0) > m.fAt, takeT = (d.tAt || 0) > m.tAt;
    if (takeF || takeT) {
      applying = true;
      try {
        update(s => {
          const y = meta(s);
          if (takeF) { applyFocus(s, d); y.fAt = d.fAt; y.f = fSig(focusNow(s)); }
          if (takeT) { applyTask(s, d); y.tAt = d.tAt; y.t = tSig(taskNow(s)); }
        });
      } finally { applying = false; }
      focus.refresh();
    }
    // This laptop holds a newer half than the cloud (two devices wrote at once): say it again.
    const y = meta(getState());
    if (y.fAt > (d.fAt || 0) || y.tAt > (d.tAt || 0)) return push();
  });
}

export function startTimerSync() {
  initCloud();
  { const s = getState(), m = meta(s); if (m.f == null) { m.f = fSig(focusNow(s)); m.t = tSig(taskNow(s)); } }
  // RUN / BREAK / RESET / Escape / a row's ball: a local change to send.
  onAnyChange(s => {
    if (applying) return;
    const m = meta(s), f = fSig(focusNow(s)), t = tSig(taskNow(s)), now = Date.now();
    let dirty = false;
    if (f !== m.f) { m.f = f; m.fAt = now; dirty = true; }
    if (t !== m.t) { m.t = t; m.tAt = now; dirty = true; }
    if (dirty && cloudUser()) queue(push);
  });
  onUser(u => {
    unsub?.(); unsub = null;
    if (u) unsub = onSnapshot(pointer(u.uid), onPointer, e => console.warn('timer listen', e?.code || e?.message));
  });
}
