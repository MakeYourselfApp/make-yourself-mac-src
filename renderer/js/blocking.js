// Apps blocking - the phone's Settings → Apps blocking, for Windows. The rules live in
// prefs.blocking; main.js watches the open windows and closes a blocked program, or the browser tab
// showing a blocked site. Pro, as on the phone - except ONE free block since 2026-10-28: YouTube
// Shorts (people installed for that and left when it was Pro). Free enforces nothing else.
import { getState, update, subscribe } from './store.js';
import { translateString } from './i18n.js';
import { toast } from './ui.js';
import { isPro } from './pro.js';

export const DEFAULT_BLOCKING = { enabled: false, from: '', to: '', youtube: 'off', instagram: 'off', tiktok: false, facebook: 'off', games: false, adult: false, programs: [], words: [] };

export const blocking = () => ({ ...DEFAULT_BLOCKING, ...(getState().prefs.blocking || {}) });

export function setBlocking(fn) {
  update(x => { const b = { ...DEFAULT_BLOCKING, ...(x.prefs.blocking || {}) }; fn(b); x.prefs.blocking = b; });
}

let last = '';
function push() {
  const b = blocking();
  // Pro: everything. Free: YouTube Shorts and nothing else - other rules left over from a trial or
  // a lapsed plan stay in the file, and wait.
  const rules = !b.enabled ? { enabled: false }
    : isPro() ? { ...b }
    : b.youtube !== 'off' ? { enabled: true, from: b.from, to: b.to, youtube: 'shorts' } : { enabled: false };
  const key = JSON.stringify(rules);
  if (key === last) return;
  last = key;
  window.desktop?.blockerConfig?.(rules);
}

export function startBlocking() {
  push();
  subscribe(push);
  window.desktop?.on('blocked', what => {
    toast(`Blocked: ${what} · Stay focused`);
    if (getState().prefs.notifications !== false) { const n = new Notification(translateString('App Blocked'), { body: translateString('{what} is blocked right now. Get back to work.').split('{what}').join(what), silent: true }); n.onclick = () => window.desktop?.show(); }
  });
}
