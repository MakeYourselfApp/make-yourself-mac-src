// The brand in motion.
//
// 1. THE DAILY INTRO - the avatar GIF (promo/avatar) played once on the first open of each day:
//    the app icon (a black circle on a white tile) swells until it swallows the window, the chrome
//    blob turns inside it, MAKE YOURSELF rises letter by letter, and everything folds back into
//    the circle, which opens onto the app. A click or any key skips it.
// 2. THE LIVE MARK - the same blob, small, in the title bar next to the name, turning for as long
//    as the app runs. It answers what you do, the way Claude's mark does while it writes: it
//    turns faster and breathes while you type, spins up while the phone sync runs, keeps a
//    steady beat while Focus is running, and kicks when you tick something off.
//
// The blob is the website's 90-frame turntable (assets/blob, rendered in Blender), so stepping
// through the frames IS the rotation - faster frames, faster spin.
import { getState, update } from './store.js';
import { dateLocale } from './i18n.js';
import { dayKey } from './logic.js';
import { motionOn } from './motion.js';

const FRAMES = 90;
const frames = [];
let loaded = null;
function loadFrames() {
  if (loaded) return loaded;
  loaded = Promise.all(Array.from({ length: FRAMES }, (_, i) => new Promise(res => {
    const img = new Image();
    img.onload = img.onerror = () => res();
    img.src = `assets/blob/b_${String(i + 1).padStart(3, '0')}.webp`;
    frames[i] = img;
  })));
  return loaded;
}

/** Resolves when the 90 blob frames have loaded (or failed). */
export const framesReady = () => loadFrames();
/** The turntable frame for a phase (0..90) - the small balls on task rows turn with the same blob. */
export function blobFrame(phase) { loadFrames(); const img = frames[Math.floor(phase) % FRAMES]; return img && img.complete && img.naturalWidth ? img : null; }

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t0, t1, t) => { const x = clamp((t - t0) / (t1 - t0), 0, 1); return x * x * (3 - 2 * x); };

// ---------------------------------------------------------------- live mark
const live = { phase: 0, speed: 8, target: 8, scale: 1, kick: 0, typingUntil: 0, busy: false, focus: false, hover: false, refresh: false };
let markCanvas = null, markCtx = null, word = null, raf = 0, last = 0, born = 0;

/** Something happened: 'type' (a key in a field), 'done' (ticked off), 'change' (data saved). */
export function pulse(kind) {
  const now = performance.now();
  if (kind === 'type') live.typingUntil = now + 900;
  if (kind === 'done') live.kick = 1;
  if (kind === 'change') live.kick = Math.max(live.kick, 0.35);
  wake();
}
export function setBusy(on) { live.busy = !!on; }
export function setFocusRunning(on) { live.focus = !!on; }
export function setRefreshing(on) { live.refresh = !!on; wake(); }

function drawMark(t) {
  const dt = Math.min(0.05, (t - last) / 1000 || 0);
  last = t;
  const now = performance.now();
  const typing = now < live.typingUntil;
  // Idle: a slow turn. Typing: quick, like a mark that "thinks". Sync: fast. Focus: steady.
  live.target = live.refresh ? 60 : live.busy ? 42 : typing ? 34 : live.hover ? 24 : live.focus ? 16 : 7;
  live.speed += (live.target - live.speed) * Math.min(1, dt * 4);
  live.phase = (live.phase + live.speed * dt) % FRAMES;
  live.kick = Math.max(0, live.kick - dt * 2.2);
  const breathe = typing || live.busy ? 0.07 * Math.sin(t / 110) : 0.035 * Math.sin(t / 900);
  const s = 1 + breathe + 0.28 * Math.sin(live.kick * Math.PI) * live.kick + (live.hover ? 0.12 : 0);

  const c = markCanvas, ctx = markCtx, w = c.width, h = c.height;
  // The first second: the icon's circle becomes the blob (the same morph as the intro, small).
  const m = smooth(0, 900, now - born);
  const f = Math.floor(live.phase) % FRAMES;
  // Nothing new to show (same frame, same size): no paint, so no new frame of the whole window.
  const key = f + ':' + s.toFixed(3) + ':' + m.toFixed(2);
  if (key !== drawnKey) {
  drawnKey = key;
  ctx.clearRect(0, 0, w, h);
  if (m < 1) {
    ctx.save();
    ctx.globalAlpha = 1 - m;
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#fff';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, (w * 0.28) * (1 + m * 0.6), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const img = frames[f];
  if (img && img.complete && img.naturalWidth) {
    const size = w * 1.18 * s * (0.4 + 0.6 * m);
    ctx.globalAlpha = m;
    ctx.drawImage(img, (w - size) / 2, (h - size) / 2, size, size);
    ctx.globalAlpha = 1;
  } else drawnKey = '';   // frames still loading: try again next time
  }
  if (word) word.classList.toggle('alive', typing || live.busy);
  // RESTING it turns 7 frames a second - drawing it 60-144 times a second kept the whole window
  // repainting all day (one of the causes of the stuttering pointer, 2026-10-24). At rest it is
  // drawn 15 times a second; anything that wakes it (typing, sync, hover, a kick, the refresh)
  // goes back to every frame.
  const resting = !typing && !live.busy && !live.hover && !live.refresh && live.kick === 0 && m >= 1 && Math.abs(live.speed - live.target) < 0.3;
  if (resting) { raf = 0; restTimer = setTimeout(() => { restTimer = 0; raf = requestAnimationFrame(drawMark); }, 66); }
  else raf = requestAnimationFrame(drawMark);
}
let drawnKey = '', restTimer = 0;
/** Back to every frame now, not at the end of a 66 ms rest. */
function wake() {
  if (!markCanvas || document.hidden || !restTimer) return;
  clearTimeout(restTimer); restTimer = 0;
  raf = requestAnimationFrame(drawMark);
}

export function mountLiveMark() {
  const bar = document.getElementById('titlebar');
  const old = bar.querySelector('.mark');
  const box = document.createElement('button');
  box.className = 'live-mark';
  box.title = 'Make Yourself - click to play the intro';
  box.innerHTML = `<canvas width="96" height="96"></canvas><span class="live-word">${[...'Make Yourself'].map((ch, i) => `<i style="--i:${i}">${ch === ' ' ? '&nbsp;' : ch}</i>`).join('')}</span>`;
  old.replaceWith(box);
  // The old "Make Yourself" text node after the mark is now part of the button.
  [...bar.childNodes].forEach(n => { if (n.nodeType === 3 && n.textContent.trim() === 'Make Yourself') n.remove(); });
  markCanvas = box.querySelector('canvas');
  markCtx = markCanvas.getContext('2d');
  word = box.querySelector('.live-word');
  box.onmouseenter = () => { live.hover = true; wake(); };
  box.onmouseleave = () => { live.hover = false; };
  box.onclick = () => playIntro({ force: true });
  document.addEventListener('keydown', e => {
    const a = e.target;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) pulse('type');
  }, true);
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(raf); clearTimeout(restTimer); restTimer = 0;
    if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(drawMark); }
  });
  loadFrames();
  born = performance.now();
  last = born;
  raf = requestAnimationFrame(drawMark);
}

// ---------------------------------------------------------------- daily intro
let playing = false;

/** Plays the intro if today has not had it yet (or always with force). Resolves when it ends. */
export async function playIntro({ force = false } = {}) {
  const s = getState();
  if (playing) return;
  if (!force && (s.prefs.dailyIntro === false || s.prefs.lastIntroDay === dayKey())) return;
  update(x => { x.prefs.lastIntroDay = dayKey(); }, { silent: true });
  if (!motionOn()) return;
  playing = true;
  await Promise.race([loadFrames(), new Promise(r => setTimeout(r, 1500))]);

  const layer = document.createElement('div');
  layer.className = 'intro';
  layer.innerHTML = `<canvas></canvas><div class="intro-word">${[...'MAKE YOURSELF'].map((ch, i) => `<i style="--i:${i}">${ch === ' ' ? '&nbsp;' : ch}</i>`).join('')}</div>
    <div class="intro-sub"></div>`;
  document.body.appendChild(layer);
  const sub = layer.querySelector('.intro-sub');
  const d = new Date();
  sub.textContent = d.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
  const canvas = layer.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const fit = () => { canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio; };
  fit();
  addEventListener('resize', fit);

  const DURATION = 4200;
  const t0 = performance.now();
  let skipAt = null;
  const skip = () => { if (skipAt == null) skipAt = performance.now(); };
  layer.addEventListener('pointerdown', skip);
  // A key only skips here - it must not also open Focus or turn a page underneath.
  const onKey = e => { e.preventDefault(); e.stopPropagation(); skip(); };
  document.addEventListener('keydown', onKey, true);

  await new Promise(done => {
    const frame = (now) => {
      // Skipping jumps to the fold-back, so even a skip ends the way the intro does.
      let t = now - t0;
      if (skipAt != null) t = Math.max(t, 3350 + (now - skipAt));
      const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2;
      const cover = Math.hypot(W, H) / 2 + 4;
      const r0 = Math.min(W, H) * 0.09;
      // Circle grows 0.35-1.0 s, holds, and closes back 3.35-3.9 s.
      const grow = smooth(350, 1000, t) - smooth(3350, 3900, t);
      const r = r0 + (cover - r0) * grow;
      // The end: the logo's circle opens into a hole and the app shows through it, growing
      // until the white tile is gone - a reveal, not a fade (a fading white reads as grey fog).
      const open = smooth(3900, 4200, t);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      if (open > 0) ctx.arc(cx, cy, r0 + (cover - r0) * open, 0, Math.PI * 2, true);
      ctx.fill('evenodd');
      if (open <= 0) {
        ctx.fillStyle = '#000';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0, r), 0, Math.PI * 2);
        ctx.fill();
      }
      // The blob: in 0.7-1.25 s, turning, out 3.0-3.45 s.
      const b = smooth(700, 1250, t) - smooth(3000, 3450, t);
      if (b > 0) {
        const f = Math.floor((t / 1000) * 30) % FRAMES;
        const img = frames[f];
        const size = Math.min(W, H) * 0.62 * (0.35 + 0.65 * b);
        if (img && img.complete && img.naturalWidth) {
          ctx.globalAlpha = b;
          ctx.drawImage(img, cx - size / 2, cy - size / 2 - H * 0.04, size, size);
        }
      }
      ctx.globalAlpha = 1;
      layer.classList.toggle('word-in', t > 1150 && t < 3050);
      layer.style.opacity = 1;
      if (t >= DURATION) return done();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });

  removeEventListener('resize', fit);
  document.removeEventListener('keydown', onKey, true);
  layer.remove();
  playing = false;
  pulse('done');
}
