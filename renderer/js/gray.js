// BLACK AND WHITE HOURS (Pro): between prefs.grayscale.from and .to the whole laptop goes grey
// through the Windows colour filter (main.js grayFilter). The phone reads the same synced key.
// Outside the hours, or without Pro, the filter comes off again - but only if we put it on.
import { getState, onAnyChange } from './store.js';
import { isPro } from './pro.js';

const mins = t => { const m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
export function grayNow(s = getState(), d = new Date()) {
  const g = s.prefs.grayscale;
  if (!g?.on || !isPro()) return false;
  const a = mins(g.from || '06:55'), b = mins(g.to || '22:00'), n = d.getHours() * 60 + d.getMinutes();
  if (a == null || b == null || a === b) return false;
  return a < b ? n >= a && n < b : n >= a || n < b;   // 22:00 - 06:00 runs over midnight
}

let wanted = null;
export function startGray() {
  if (!window.desktop?.grayFilter) return;
  const check = () => {
    const w = grayNow();
    if (w === wanted) return;
    wanted = w;
    window.desktop.grayFilter(w).catch(() => {});
  };
  onAnyChange(check);
  setInterval(check, 20000);
  check();
}
