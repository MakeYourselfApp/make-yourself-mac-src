// The whole app's data in one object, saved as one JSON file by the main process
// (userData/make-yourself-data.json). Outside Electron (a browser preview) it falls back to
// localStorage so the page can still be developed and checked in a normal browser.
//
// Field names follow the phone app (Task, DailyTaskCompletion, Progress, DisciplineMessage,
// Book) so a phone backup can be imported without translating every record. Midas and Spartan
// hold the phone's MoneyLedger / SportLog as they are (pages/five/data.js), because they sync
// with it row by row.
import { ensureMoney, ensureSport } from './pages/five/data.js';
import { ensureIdeas } from './pages/five/ideas-model.js';

const DEFAULTS = () => ({
  version: 1,
  createdAt: Date.now(),
  prefs: {
    colorStyle: 'dark',          // dark | white | red | gray | wb | custom
    look: 'default',             // default | pro - the phone's Look (ThemeManager look_mode)
    notifications: true,         // the master switch over every notification
    sidePanels: [],              // rails.js: 'day' | 'focus' | 'month' | 'note', in the order added
    animations: true,
    sounds: false,               // the phone ships silent too (SOUNDS_DEFAULT = false)
    startWithWindows: true,
    closeToTray: true,
    island: true,                // the pill at the top of the screen, over every program (island.js)
    islandEdge: true,            // resting the pointer on its screen edge brings the hidden island out (off: Control+Q only)
    quickCaptureShortcut: 'Control+Shift+M',
    streakVariant: 'man',
    chartRange: 'week',
    statRange: 'day',
    tasksFilter: 'all',
    navHover: true,              // bottom bar: resting the pointer on a page name opens it
    glassBg: 'colour',           // Liquid Glass style: 'black' | 'colour' | 'image' (js/glass.js)
    glassPalette: 'graphite',
    glassMotion: true,
    lastPage: 'dashboard',
    reminders: true,             // Task Deadline Alerts
    name: '',
    customColor: '#C97777',      // Your Style
    cursorEffects: true,
    dailyIntro: true,            // the logo -> blob intro on the first open of each day
    lastIntroDay: null,
    zoom: null,                  // null = pick one from the screen size on first start
    autoOpenLastPage: false,     // the phone's default: always start on Dashboard
    welcomeScreen: true,         // Welcome screen 2
    focusStartSound: false,      // silent by default, like a fresh phone install
    focusEndSound: false,
    silentFrom: '',              // Silent hours, 'HH:MM'
    silentTo: '',
    notifSummary: true,          // Daily summary of time invested
    notifStreak: true,           // Streak Reminder
    notifMissed: true,           // Missed Task Alert
    notifPostponed: true,        // Postponed Task Alert
    backupMode: 'auto',          // auto | manual | off
    lastSnapshotAt: null
  },
  profile: { mediaUri: null, mediaIsVideo: false },
  lock: { hash: null, salt: null, recoveryHash: null },
  notified: {},                  // 'kind:yyyy-MM-dd' -> true, so each daily alert fires once
  tasks: [],            // { id, name, description, category, createdAt, completedAt, isCompleted, isRecurring, daysOfWeek, taskType, reminderAt, timerMs, timerStartedAt }
  completions: [],      // { id, taskId, completionDate: 'yyyy-MM-dd', completedAt }
  progress: [],         // imported history: { date, tasksCompleted, tasksTotal, successPercentage, extraTasksCompleted }
  messages: [],         // Aurelius: { id, text, createdAt, isPinned, mediaUri, mediaMime }
  ideas: [],            // Daedalus: the phone's IdeaPage { id, title, coverUri, blocks, pinned, ... } - ideas-model.js
  books: [],            // Socrates: { id, name, imageUri, pagesRead, timeInvestedMinutes, isRead, isFavorite, createdAt }
  money: {},           // Midas: the phone's MoneyLedger - filled in by ensureMoney
  sport: {},           // Spartan: the phone's SportLog - filled in by ensureSport
  health: {},          // the phone's watch days (HealthDay), "h:yyyyMMdd" + "origins" - read-only
  focus: { sessions: [], modes: ['Deep Work', 'Study'], mode: 'Deep Work', running: null },
  savedQuotes: [],      // { text, author, category, savedAt }
  mirror: { mediaUri: null, video: false, audio: true, items: [], clean: { startedAt: 0, bestMs: 0, relapses: 0 } }, // Accountability Mirror (settingsync.js shares it with the phone; the lock stays per device)
  // Evolution's settings (js/evolution/). The photos themselves are files, not state.
  evolution: { cadence: 'daily', anchor: 0, setUp: false, reminderOn: false, results: [], weightMode: 'off', reminderMinutes: 510, guide: 'face', ghost: true, timer: 3,
    camera: '', seenMilestone: 0, uploaded: [], tombstones: [], remoteBytes: 0, lastSync: 0, lastError: null },
  dream: { title: '', deadline: null, imageUri: null, video: false, ratio: null, sound: false },
  motivation: { categoryIndex: 5, quoteIndex: 0 },
  extraOnePercent: {}   // 'yyyy-MM-dd' -> true
});

const listeners = new Set();
const anyListeners = new Set();      // every change, silent ones too (the sync engine)
let state = DEFAULTS();
let saveTimer = null;

function merge(base, loaded) {
  if (!loaded || typeof loaded !== 'object') return base;
  const out = { ...base, ...loaded };
  for (const k of Object.keys(base)) {
    const b = base[k];
    if (b && typeof b === 'object' && !Array.isArray(b) && loaded[k] && typeof loaded[k] === 'object') {
      out[k] = { ...b, ...loaded[k] };
    }
  }
  return out;
}

export async function loadStore() {
  let loaded = null;
  try {
    if (window.desktop) loaded = await window.desktop.loadData();
    else loaded = JSON.parse(localStorage.getItem('make-yourself-data') || 'null');
  } catch (e) {
    console.error('load failed', e);
  }
  state = merge(DEFAULTS(), loaded);
  if (state.prefs.colorStyle === 'notebook') state.prefs.colorStyle = 'dark';   // the style was removed
  ensureMoney(state); ensureSport(state); ensureIdeas(state);
  return state;
}

export function getState() { return state; }

/** Changes the data, then saves (debounced) and tells every listener. */
export function update(mutator, { silent = false } = {}) {
  mutator(state);
  scheduleSave();
  if (!silent) listeners.forEach(fn => fn(state));
  anyListeners.forEach(fn => fn(state));
}

export function onAnyChange(fn) { anyListeners.add(fn); return () => anyListeners.delete(fn); }

/**
 * Replaces everything with a restored backup. The app lock is kept from THIS install - a
 * backup must never hand back an old password or remove the current one (the phone strips
 * app_lock_* from its backups for the same reason).
 */
export function replaceAll(loaded) {
  const lock = state.lock, privacy = state.prefs?.privacyMode, privacyWindows = state.prefs?.privacyWindows;
  state = merge(DEFAULTS(), loaded);
  if (state.prefs.colorStyle === 'notebook') state.prefs.colorStyle = 'dark';   // the style was removed
  ensureMoney(state); ensureSport(state); ensureIdeas(state);
  state.lock = lock;
  // nor switch Full Privacy Mode off: an old backup would start the sync again without asking
  state.prefs.privacyMode = !!privacy;
  if (privacyWindows) state.prefs.privacyWindows = privacyWindows;
  scheduleSave();
  listeners.forEach(fn => fn(state));
}

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
}

export async function saveNow() {
  clearTimeout(saveTimer);
  const json = JSON.stringify(state);
  try {
    if (window.desktop) await window.desktop.saveData(json);
    else localStorage.setItem('make-yourself-data', json);
  } catch (e) {
    console.error('save failed', e);
  }
}

window.addEventListener('beforeunload', () => { if (saveTimer) saveNow(); });

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
