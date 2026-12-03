// The app's side of THE ISLAND (island.js) - the pill at the top of the screen that stays over every
// other program. The island owns no data: it shows what this window sends it and asks this window to
// do things (tick a task, start Focus, save a note...). One owner of the data file, as before.
import { getState, subscribe, update } from './store.js';
import { makeDayInfo, focusTotals, currentStreak, statsFor, taskSpentMs } from './logic.js';
import * as focus from './pages/focus.js';
import { toggleTask, toggleTimer } from './pages/tasks.js';
import { todayTasks, addTodayTask, saveNoteText, saveVoiceBytes } from './rails.js';
import { transcribe, cloudDictationPossible } from './dictate.js';
import { isPro } from './pro.js';
import { glassTint } from './glass.js';

// The user's own numbers, for the lines the resting pill says (island.js facts()). The streak and
// the week walk the whole history, so they are worked out at most once a minute.
let slow = { at: 0, v: {} };
function facts(s, info) {
  if (Date.now() - slow.at > 60000) {
    let v = {};
    try {
      const wk = statsFor(s, 'week');
      v = { streak: currentStreak(s), weekAvg: Math.round(wk.average), weekDone: wk.completed };
    } catch (_) { /* a number less, not a broken island */ }
    slow = { at: Date.now(), v };
  }
  const ft = focusTotals(s);
  const runs = s.focus.sessions.filter(x => !x.laptop && x.ms >= 60000);
  const modes = {};
  for (const x of runs) if (x.mode) modes[x.mode] = (modes[x.mode] || 0) + x.ms;
  const top = Object.keys(modes).length > 1 ? Object.entries(modes).sort((p, q) => q[1] - p[1])[0][0] : '';
  return {
    done: info.completedTasks || 0, total: info.totalTasks || 0, ...slow.v,
    focusToday: ft.today, focusAll: ft.all,
    sessions: runs.length, longest: runs.reduce((m, x) => Math.max(m, x.ms), 0), topMode: top.length <= 14 ? top : '',
    doneAll: s.completions.length + s.tasks.filter(t => !t.isRecurring && t.isCompleted).length,
    habits: s.tasks.filter(t => t.isRecurring).length,
    days: Math.max(1, Math.floor((Date.now() - (s.createdAt || Date.now())) / 864e5) + 1),
    books: s.books.length, booksRead: s.books.filter(b => b.isRead).length,
    pages: s.books.reduce((n, b) => n + (+b.pagesRead || 0), 0),
    readMin: s.books.reduce((n, b) => n + (+b.timeInvestedMinutes || 0), 0),
    ideas: s.ideas.length, notes: s.messages.length, quotes: s.savedQuotes.length
  };
}

function snapshot() {
  const s = getState();
  const info = makeDayInfo(s)(new Date());
  const r = s.focus.running;
  return {
    at: Date.now(),
    pct: Math.round(info.percentage),
    tasks: todayTasks(s).slice(0, 40).map(({ t, done }) => ({ id: t.id, name: t.name, done, habit: !!t.isRecurring, ms: taskSpentMs(t), run: t.timerStartedAt || 0 })),
    focus: { running: !!r && !r.pausedAt, paused: !!r && !!r.pausedAt, elapsed: focus.elapsedNow(), mode: (r?.mode || s.focus.mode || 'deep work'), today: focusTotals(s).today },
    facts: facts(s, info),
    cloudDictate: cloudDictationPossible(),
    pro: isPro(),
    style: s.prefs.colorStyle,
    // the colour of the light behind the app's glass - the island's glass takes the same tint
    tint: glassTint(s.prefs),
    edge: s.prefs.islandEdge !== false
  };
}

let last = '';
function publish(force = false) {
  const snap = snapshot();
  const sig = JSON.stringify({ ...snap, at: 0, facts: { ...snap.facts, focusToday: Math.floor(snap.facts.focusToday / 60000), focusAll: Math.floor(snap.facts.focusAll / 60000) }, focus: { ...snap.focus, elapsed: Math.floor(snap.focus.elapsed / 60000) } });
  if (!force && sig === last) return;
  last = sig;
  window.desktop.islandState(snap);
}

const COMMANDS = {
  state: () => snapshot(),
  toggleTask: ({ id }) => toggleTask(id),
  toggleTimer: ({ id }) => toggleTimer(id),
  addTask: ({ text }) => addTodayTask(text),
  focusToggle: () => { focus.toggleRun(); return snapshot().focus; },
  focusOpen: () => { window.desktop.show(); focus.open(); return true; },
  note: ({ text }) => saveNoteText(text),
  // where the island sits on the screen (dragged there) - "<l|c|r>-<t|m|b>"
  setAnchor: ({ anchor }) => { if (/^[lcr]-[tmb]$/.test(anchor || '')) update(s => { s.prefs.islandAnchor = anchor; }); return true; },
  voice: ({ bytes, ms }) => saveVoiceBytes(new Uint8Array(bytes), ms),
  transcribe: async ({ files }) => {
    try { return { text: await transcribe(files.map(f => new Uint8Array(f))) }; } catch (e) { return { error: e?.details?.reason || e?.reason || String(e?.message || e) }; }
  }
};

export function startIslandBridge() {
  if (!window.desktop?.onIslandCommand) return;
  window.desktop.onIslandCommand(async (name, arg) => {
    const fn = COMMANDS[name];
    const out = fn ? await fn(arg || {}) : null;
    publish(true);
    return out;
  });
  subscribe(() => publish());
  window.addEventListener('glass-tone', () => publish(true));   // the picture's colour has been worked out
  setInterval(() => publish(true), 15000);
  publish(true);
  // Tell the main process whether the island should be up at all.
  const apply = () => window.desktop.islandEnable(getState().prefs.island !== false);
  subscribe(apply);
  apply();
}
