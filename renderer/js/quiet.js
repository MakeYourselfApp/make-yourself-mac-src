// SILENT FOCUS on the laptop: while a Focus session runs with Silent on, Windows goes into
// "Do not disturb", so nothing arrives - not from this app, not from any other program. It comes
// back the moment the session pauses, ends, or Silent is switched off. The switch itself lives in
// the main process (main.js quietHours); this file only decides WHEN.
import { getState, onAnyChange } from './store.js';
import { toast } from './ui.js';

let wanted = null, told = false;
const want = s => !!(s.prefs.focusSilent && s.focus.running && !s.focus.running.pausedAt);

async function apply(on) {
  const r = await window.desktop.quietHours(on);
  if (on && !r?.ok && !told) {   // say it once, plainly, rather than pretend
    told = true;
    toast('Windows would not switch to Do not disturb. Only this app is silent.');
  }
}

export function startQuiet() {
  if (!window.desktop?.quietHours) return;
  const check = s => {
    const w = want(s);
    if (w === wanted) return;
    wanted = w;
    apply(w).catch(() => {});
  };
  onAnyChange(check);
  check(getState());
}
