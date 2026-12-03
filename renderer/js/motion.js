// The phone's "Punch" motion (ui/Punch.kt), rebuilt with the Web Animations API:
// blocks rise out of a blur, big numbers zoom in, small numbers count up, buttons squash when
// pressed and spring back, and a ring spreads from every click.
import { play } from './sound.js';

let enabled = true;
export function setMotion(on) {
  enabled = on;
  document.documentElement.classList.toggle('no-motion', !on);
}
export const motionOn = () => enabled;

const EASE_OUT = 'cubic-bezier(.16, 1, .3, 1)';
const EASE_BACK = 'cubic-bezier(.3, 1.45, .45, 1)';

/** Entrance for a freshly shown page: every [data-rise] block rises in, one after another. */
export function enterPage(root) {
  if (!enabled || !root) return;
  const blocks = [...root.querySelectorAll('[data-rise]')].filter(el => el.offsetParent !== null);
  blocks.forEach((el, i) => {
    // A BIG block rises without the blur: blurring a whole chat or a full-height list has to be
    // worked out again for every frame of the rise, and that was felt as a stutter on entering.
    const big = el.offsetWidth * el.offsetHeight > 260000;
    el.animate(big ? [
      { opacity: 0, transform: 'translateY(34px) scale(.965)' },
      { opacity: 1, transform: 'none' }
    ] : [
      { opacity: 0, transform: 'translateY(34px) scale(.965)', filter: 'blur(10px)' },
      { opacity: 1, transform: 'none', filter: 'blur(0)' }
    ], { duration: 720, delay: 40 + i * 55, easing: EASE_OUT, fill: 'backwards' });
  });
  root.querySelectorAll('[data-hero]').forEach(el => hero(el));
  root.querySelectorAll('[data-count]').forEach(el => countUp(el));
}

/** A big number zooms down from 1.45x out of a blur - the Dashboard streak, the Focus clock. */
export function hero(el, delay = 60) {
  if (!enabled) return;
  el.animate([
    { opacity: 0, transform: 'scale(1.45)', filter: 'blur(14px)' },
    { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }
  ], { duration: 900, delay, easing: EASE_OUT, fill: 'backwards' });
}

/** Counts a number up from 0 to what the element already says, keeping its format. */
export function countUp(el, duration = 900) {
  const target = el.dataset.count ?? el.textContent;
  const m = String(target).match(/^(\D*)(\d+(?:[.,]\d+)?)(.*)$/);
  if (!enabled || !m) { el.textContent = target; return; }
  const [, pre, num, post] = m;
  const decimals = (num.split(/[.,]/)[1] || '').length;
  const sep = num.includes(',') ? ',' : '.';
  const end = parseFloat(num.replace(',', '.'));
  if (!end) { el.textContent = target; return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / duration);
    const e = 1 - Math.pow(1 - k, 4);
    el.textContent = pre + (end * e).toFixed(decimals).replace('.', sep) + post;
    if (k < 1) requestAnimationFrame(step);
    else el.textContent = target;
  };
  requestAnimationFrame(step);
}

export function bump(el, scale = 1.16) {
  if (!enabled || !el) return;
  el.animate([{ transform: 'scale(1)' }, { transform: `scale(${scale})` }, { transform: 'scale(1)' }],
    { duration: 420, easing: EASE_BACK });
}

export function popIn(el) {
  if (!enabled || !el) return;
  el.animate([
    { opacity: 0, transform: 'scale(.6)', filter: 'blur(6px)' },
    { opacity: 1, transform: 'scale(1.06)', offset: .7 },
    { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }
  ], { duration: 460, easing: 'ease-out' });
}

export function impact(el) {
  if (!enabled || !el) return;
  el.animate([
    { transform: 'scale(1)' }, { transform: 'scale(.9)', offset: .25 },
    { transform: 'scale(1.07)', offset: .6 }, { transform: 'scale(1)' }
  ], { duration: 520, easing: 'ease-out' });
}

export function shake(el) {
  if (!enabled || !el) return;
  el.animate([
    { transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(7px)' },
    { transform: 'translateX(-4px)' }, { transform: 'translateX(0)' }
  ], { duration: 380, easing: 'ease-out' });
}

export function spin(el) {
  if (!enabled || !el) return;
  el.animate([{ transform: 'rotate(0) scale(1)' }, { transform: 'rotate(180deg) scale(1.15)' }, { transform: 'rotate(360deg) scale(1)' }],
    { duration: 560, easing: EASE_OUT });
}

/** A list row leaving: slides right and folds its height away, then resolves. */
export function leave(el) {
  if (!enabled || !el) return Promise.resolve();
  const h = el.offsetHeight;
  return el.animate([
    { opacity: 1, transform: 'none', height: h + 'px' },
    { opacity: 0, transform: 'translateX(40px)', height: h + 'px', offset: .6 },
    { opacity: 0, transform: 'translateX(40px)', height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }
  ], { duration: 460, easing: 'ease-in-out', fill: 'forwards' }).finished;
}

// ---------- Press squash + tap ring, for everything clickable ----------
const PRESSABLE = 'button, .press, [data-press]';
let pressed = null;

function down(e) {
  if (e.button !== 0) return;
  const el = e.target.closest(PRESSABLE);
  if (!el || el.closest('#nav') || el.disabled) return;
  // Large blocks (a whole card) get a gentler squash than a button.
  const big = el.offsetWidth * el.offsetHeight > 60000;
  pressed = el;
  if (enabled) {
    el.animate([{ transform: 'scale(1)' }, { transform: `scale(${big ? .985 : .93})` }],
      { duration: 110, easing: 'ease-out', fill: 'forwards' });
  }
}
function up() {
  const el = pressed;
  pressed = null;
  if (!el) return;
  if (enabled) {
    el.getAnimations().forEach(a => a.cancel());
    el.animate([{ transform: 'scale(.93)' }, { transform: 'scale(1.04)', offset: .55 }, { transform: 'scale(1)' }],
      { duration: 380, easing: 'ease-out' });
  }
}
function click(e) {
  const el = e.target.closest(PRESSABLE);
  if (!el) return;
  if (enabled && !el.closest('.no-ring')) {
    const r = document.createElement('div');
    r.className = 'tap-ring';
    r.style.left = e.clientX + 'px';
    r.style.top = e.clientY + 'px';
    document.body.appendChild(r);
    setTimeout(() => r.remove(), 600);
  }
  if (!el.closest('#nav') && !el.dataset.silent) play('tap');
}

export function installPress() {
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  document.addEventListener('click', click, true);
}
