// EVERY KEYBOARD SHORTCUT, IN ONE TABLE (2026-10-24). He asked to change any of them - one is too
// far for the hand, another clashes with a program he uses. Each action has a default; what he
// picked lives in prefs.shortcuts[id] ('' = switched off). Keys are written the way Electron's
// globalShortcut writes them ("Control+Shift+M"), so the two Windows-wide ones go to main.js as
// they are and the in-app ones are compared with accelOf(event).
//
// THE APP TAKES ITS KEYS. A press that matches one of its shortcuts is stopped right there
// (preventDefault + stopImmediatePropagation), so no second handler on the page does something
// else with the same keys. The Windows-wide ones are owned exclusively by
// the app once registered; if another program already holds them, Windows refuses and he is told
// to pick other keys - two programs never act on one press.
import { getState, update } from './store.js';

/** [id, group, what it does, default keys, 'global' = anywhere in Windows | 'app' = in the app] */
export const ACTIONS = [
  ['island', 'Anywhere in Windows', 'The island: tasks, ideas, voice, dictate, Focus', 'Control+Q', 'global'],
  ['quickNote', 'Anywhere in Windows', 'Quick note into Daedalus', 'Control+Shift+M', 'global'],
  ['page1', 'Getting around', 'Dashboard', 'Control+1', 'app'],
  ['page2', 'Getting around', 'Tasks', 'Control+2', 'app'],
  ['page3', 'Getting around', 'Discipline', 'Control+3', 'app'],
  ['page4', 'Getting around', 'Motivation', 'Control+4', 'app'],
  ['page5', 'Getting around', 'Statistic', 'Control+5', 'app'],
  ['page6', 'Getting around', 'Settings', 'Control+6', 'app'],
  ['nextPage', 'Getting around', 'Next page', 'Control+Tab', 'app'],
  ['prevPage', 'Getting around', 'Previous page', 'Control+Shift+Tab', 'app'],
  ['pageRight', 'Getting around', 'Page to the right', 'Alt+Right', 'app'],
  ['pageLeft', 'Getting around', 'Page to the left', 'Alt+Left', 'app'],
  ['zoomIn', 'Size', 'Bigger', 'Control+=', 'app'],
  ['zoomOut', 'Size', 'Smaller', 'Control+-', 'app'],
  ['zoomReset', 'Size', 'Back to the normal size', 'Control+0', 'app'],
  ['focus', 'Focus', 'Open Focus', 'F', 'app'],
  ['refresh', 'App', 'Refresh and sync', 'F5', 'app'],
  ['search', 'Aurelius', 'Search the messages', 'Control+F', 'app']
];
const byId = Object.fromEntries(ACTIONS.map(a => [a[0], a]));

/** Keys Windows and every text field already mean something by - never given to a shortcut. */
const RESERVED = new Set(['Control+C', 'Control+V', 'Control+X', 'Control+A', 'Control+Z', 'Control+Y', 'Control+S', 'Escape', 'Enter', 'Tab', 'Space', 'Backspace', 'Delete', 'Alt+F4', 'Alt+Tab']);

/** The keys an action answers to now ('' = off). */
export function keysFor(id) {
  const mine = getState().prefs.shortcuts || {};
  if (id in mine) return mine[id] || '';
  if (id === 'quickNote' && getState().prefs.quickCaptureShortcut !== undefined) return getState().prefs.quickCaptureShortcut || '';
  return byId[id]?.[3] || '';
}

const KEY_BY_CODE = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Equal: '=', Minus: '-', NumpadAdd: '=', NumpadSubtract: '-',
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`',
  Tab: 'Tab', Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };

/** The press as "Control+Shift+M", or null for a modifier on its own. By the KEY's place (e.code),
 *  so a Polish layout or Shift does not turn Ctrl+1 into Ctrl+!. */
export function accelOf(e) {
  const c = e.code || '';
  let key = null;
  if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit\d$/.test(c)) key = c.slice(5);
  else if (/^Numpad\d$/.test(c)) key = c.slice(6);
  else if (/^F\d{1,2}$/.test(c)) key = c;
  else key = KEY_BY_CODE[c] || null;
  if (!key) return null;
  return [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super', key].filter(Boolean).join('+');
}

/** Does this press belong to the action? */
export function is(e, id) { const k = keysFor(id); return !!k && accelOf(e) === k; }

/** The same press, stopped: the app took it, nothing else on the page gets it. */
export function take(e) { e.preventDefault(); e.stopImmediatePropagation(); }

/** "Control+Shift+M" -> ['Ctrl', 'Shift', 'M'], for <kbd> caps. */
export function caps(accel) {
  if (!accel) return [];
  const name = { Control: 'Ctrl', Super: 'Win', Left: '←', Right: '→', Up: '↑', Down: '↓', '=': '+', '-': '−', Escape: 'Esc', PageUp: 'PgUp', PageDown: 'PgDn' };
  return accel.split('+').map(k => name[k] || k);
}

/** Why these keys cannot be used for this action, or null when they can. */
export function problemWith(id, accel) {
  if (RESERVED.has(accel)) return 'Windows and every text box already use these keys';
  const a = byId[id];
  if (a[4] === 'global') {
    // Anywhere-in-Windows keys need Ctrl or Win: a bare letter would be stolen from every program.
    if (!/(^|\+)(Control|Super)\+/.test(accel)) return 'Keys that work anywhere in Windows need Ctrl or Win';
  }
  const other = ACTIONS.find(x => x[0] !== id && keysFor(x[0]) === accel);
  if (other) return `Already used by "${other[2]}"`;
  return null;
}

/** Saves the keys for an action ('' = off). Windows-wide ones are registered first; if Windows
 *  refuses (another program holds them), nothing is saved. Resolves true when saved. */
export async function setKeys(id, accel) {
  if (byId[id][4] === 'global') {
    const ok = await window.desktop?.setGlobalKeys?.(id, accel);
    if (ok === false) return false;
  }
  update(s => { (s.prefs.shortcuts || (s.prefs.shortcuts = {}))[id] = accel; if (id === 'quickNote') delete s.prefs.quickCaptureShortcut; });
  return true;
}

export async function resetKeys(id) {
  const def = byId[id][3];
  if (byId[id][4] === 'global' && (await window.desktop?.setGlobalKeys?.(id, def)) === false) return false;
  update(s => { if (s.prefs.shortcuts) delete s.prefs.shortcuts[id]; if (id === 'quickNote') delete s.prefs.quickCaptureShortcut; });
  return true;
}
