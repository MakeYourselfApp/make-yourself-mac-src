// The phone's UI sounds (res/raw/ui_*.wav, rendered by tools/ui_sfx.js), off by default like
// the phone. Each sound is throttled so a burst of events plays it once.
const NAMES = ['tap', 'swish', 'whoosh', 'whoosh_back', 'pop', 'count', 'impact', 'hit', 'shimmer',
  'send', 'coin', 'check', 'ding', 'focus_open', 'focus_start'];
const THROTTLE = { tap: 70, count: 120, swish: 120 };

let enabled = false;
const pools = {};
const last = {};

export function setSounds(on) {
  enabled = on;
  if (on && !Object.keys(pools).length) {
    for (const n of NAMES) pools[n] = [new Audio(`sounds/ui_${n}.wav`), new Audio(`sounds/ui_${n}.wav`)];
  }
}

export function play(name, { force = false, volume = 0.55 } = {}) {
  if ((!enabled && !force) || !NAMES.includes(name)) return;
  if (!pools[name]) pools[name] = [new Audio(`sounds/ui_${name}.wav`), new Audio(`sounds/ui_${name}.wav`)];
  const now = performance.now();
  if (now - (last[name] || 0) < (THROTTLE[name] || 40)) return;
  last[name] = now;
  const a = pools[name].find(x => x.paused || x.ended) || pools[name][0];
  a.volume = volume;
  a.currentTime = 0;
  a.play().catch(() => {});
}
