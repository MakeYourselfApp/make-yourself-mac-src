// THE UPDATE, as one movement (2026-12-13, owner: "Update now" used to close the app and start it
// again - it looked like the laptop had crashed). Windows cannot replace the files of a running
// program, so the app still has to close for the installer - but you never see it go:
//
// 1. OUT (this window): the logo's circle swells over the window, the chrome blob turns inside it,
//    MAKE YOURSELF rises - the avatar GIF / daily intro. Then the blob goes through an EVOLUTION
//    (owner: "it rips, jerks, splits into parts, catches itself again, gets spikes - and comes out
//    better"): blows knock it around the window (HITS), it tears into chrome pieces that fly apart,
//    gets hit again while torn, snaps back together - and is reborn in a flash and a shock wave,
//    spiked and with a glow: the better version. "Make Yourself is evolving." comes up.
// 2. THE BRIDGE (main.js "The update bridge"): a small borderless window, drawn by Windows itself,
//    lies exactly over this one and shows the same spiked blob, the same lines, from the same
//    pictures this page made. The app closes under it, the installer runs, and the lines go on:
//    "It grows with you." "Thank you for staying here." "You are building something more."
// 3. IN (the new version, same place, same size): it opens straight into the same black and the
//    same evolved blob, says "Welcome back.", takes over from the bridge (which then closes), and
//    it all folds back into the circle onto the app.
// The spiked blob: assets/blob/sh_* (half-grown) and sx_* (full), the same 90-frame turntable as
// the blob, rendered by promo/playvideo/blob/blob_spike.py - same scene, light and angles.
// The torn blob: assets/blob/t_* (120 frames, 30 fps), promo/playvideo/blob/blob_tear.py.
//
// Every picture is drawn here once (blob frames, the lines in the app's own font), so the bridge
// and the page show exactly the same thing and the hand-over cannot be seen.
import { framesReady, blobFrame } from './brand.js';
import { motionOn } from './motion.js';

export const BRIDGE_LINES = ['Make Yourself is evolving.', 'It grows with you.', 'Thank you for staying here.', 'You are building something more.'];
const FONT = "'Make Yourself Sans', 'Segoe UI', sans-serif";
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t0, t1, t) => { const x = clamp((t - t0) / (t1 - t0), 0, 1); return x * x * (3 - 2 * x); };

// The spiked blob's frames: [1] half-grown spikes, [2] full. [0] is the calm blob (brand.js).
const SPIKE = [null, [], []];
let spikeLoad = null;
// The torn blob's frames, drawn TEAR_SCALE times the blob's box (wider lens: the pieces fly out).
const TEAR = [], TEAR_SCALE = 1.15;
const img = (src, res) => { const im = new Image(); im.onload = im.onerror = () => res(); im.src = src; return im; };
const num = i => String(i + 1).padStart(3, '0');
function loadSpikes() {
  if (spikeLoad) return spikeLoad;
  spikeLoad = Promise.all([
    ...[1, 2].flatMap(l => Array.from({ length: 90 }, (_, i) => new Promise(res => { SPIKE[l][i] = img(`assets/blob/${l === 1 ? 'sh' : 'sx'}_${num(i)}.webp`, res); }))),
    ...Array.from({ length: 120 }, (_, i) => new Promise(res => { TEAR[i] = img(`assets/blob/t_${num(i)}.webp`, res); }))
  ]);
  return spikeLoad;
}
const loaded = im => (im && im.complete && im.naturalWidth ? im : null);
/** The blob at a turn (phase 0..90) and a spikiness (0 calm .. 1 full): one or two pictures to lay
 *  over each other - the next level fades in on top, so the spikes grow out of the same body. */
function blobLayers(phase, spike) {
  const f = Math.floor(phase) % 90, pos = clamp(spike, 0, 1) * 2, lo = Math.floor(pos), mix = pos - lo;
  const get = l => (l === 0 ? blobFrame(f) : loaded(SPIKE[l][f]) || blobFrame(f));
  const out = [[get(lo), 1]];
  if (mix > 0.001 && lo < 2) out.push([get(lo + 1), mix]);
  return out.filter(([im]) => im);
}
// THE EVOLUTION. Blows: [ms, dx, dy (in blob sizes), turn (rad), flash]. A blow knocks the blob
// away fast, it squashes, and drifts back; the third one tears it apart.
const HITS = [[2750, 0.55, -0.28, 0.35, 0.35], [3200, -0.6, 0.32, -0.45, 0.35], [3650, 0.08, 0.04, 0.2, 0.7],
  [4450, -0.38, -0.22, 0.3, 0.3], [5200, 0.32, 0.26, -0.25, 0.3]];
const TEAR_AT = 3650, TEAR_F0 = 18;                                 // the tear starts on frame 18 (pieces separating)
const REBORN = TEAR_AT + ((119 - TEAR_F0) / 30) * 1000;             // back together (~7 s): flash, spikes, glow
function blows(t) {
  let x = 0, y = 0, rot = 0, sq = 0, flash = 0, shake = 0;
  for (const [th, dx, dy, r, fl] of HITS) {
    const u = t - th;
    if (u < 0) continue;
    const a = (1 - Math.exp(-u / 45)) * Math.exp(-u / 650);
    x += dx * a; y += dy * a; rot += r * a;
    sq += Math.exp(-u / 110) * Math.cos(u / 32);
    flash = Math.max(flash, fl * Math.exp(-u / 90));
    shake += Math.exp(-u / 140);
  }
  const rb = t - REBORN;
  if (rb > 0) { flash = Math.max(flash, 0.85 * Math.exp(-rb / 120)); sq += 0.6 * Math.exp(-rb / 160) * Math.cos(rb / 40); shake += 1.4 * Math.exp(-rb / 200); }
  return { x, y, rot, sx: 1 + 0.22 * sq, sy: 1 - 0.18 * sq, flash, shake };
}

const allReady = () => Promise.race([Promise.all([framesReady(), loadSpikes()]), new Promise(r => setTimeout(r, 2000))]);

// Where everything sits, in DEVICE pixels of the window's inside - the bridge's own unit, and the
// one the app's zoom (Settings, Ctrl +/-) does not change: at start-up the zoom is applied a moment
// after this has been measured, and CSS pixels would then put the blob in the wrong place.
function layout() {
  const W = Math.round(innerWidth * devicePixelRatio), H = Math.round(innerHeight * devicePixelRatio), m = Math.min(W, H);
  const bs = Math.round(m * 0.5), fs = clamp(W * 0.032, 30, 84), lh = Math.round(fs * 1.7), cs = clamp(W * 0.0085, 14, 22), ch = Math.round(cs * 2.4);
  const ly = Math.round(H * 0.75 - lh / 2);
  return { W, H, bs, bx: Math.round((W - bs) / 2), by: Math.round(H * 0.42 - bs / 2), fs, lh, ly, cs, ch, cy: ly + lh + 6 };
}

/** One line of text as a transparent picture as wide as the window (device pixels). */
function lineImage(L, text, { size, weight = 700, spacing = '0em', color = '#fff', h }) {
  const c = document.createElement('canvas');
  c.width = L.W; c.height = h;
  const x = c.getContext('2d');
  x.font = `${weight} ${size}px ${FONT}`;
  x.letterSpacing = spacing;
  x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, L.W / 2 + (parseFloat(spacing) * size) / 2, h / 2);   // letter-spacing also trails the last letter
  return c;
}
const toBytes = (canvas, type, q) => new Promise(r => canvas.toBlob(b => b.arrayBuffer().then(a => r(new Uint8Array(a))), type, q));

function makeLayer() {
  const layer = document.createElement('div');
  layer.className = 'intro update-show';
  layer.innerHTML = '<canvas></canvas>';
  // On <html>, not <body>: at start-up the body is still invisible (opacity 0) while the app loads.
  document.documentElement.appendChild(layer);
  const canvas = layer.querySelector('canvas');
  const fit = () => { canvas.width = Math.round(innerWidth * devicePixelRatio); canvas.height = Math.round(innerHeight * devicePixelRatio); };
  fit(); addEventListener('resize', fit);
  return { layer, canvas, ctx: canvas.getContext('2d'), done: () => { removeEventListener('resize', fit); layer.remove(); } };
}

// The scene at one moment. grow: the black circle (0 logo .. 1 whole window); open: the hole that
// shows the app at the end; blob: 0..1; spike: 0..1; kick: a jolt of size as the spikes burst out;
// tear: a torn-blob frame instead of the blob; b: the blows (blows()); halo: the evolved glow;
// wave: the shock wave (0..1); lines: [{img, a}] drawn at the line's place.
const NO_BLOW = { x: 0, y: 0, rot: 0, sx: 1, sy: 1, flash: 0, shake: 0 };
/** The evolved blob's glow, under the blob, inside its box (the bridge's frames have it too). */
function haloAt(ctx, cx, cy, s, a) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, s / 2);
  g.addColorStop(0, `rgba(255,255,255,${0.2 * a})`); g.addColorStop(0.55, `rgba(255,255,255,${0.07 * a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
}
function draw(S, L, { grow, open = 0, blob, spike = 0, kick = 0, tear = null, b = NO_BLOW, halo = 0, wave = 0, phase, lines = [], caption = null, capA = 0 }) {
  const { canvas: c, ctx } = S, W = c.width, H = c.height, cx = W / 2, cy = H / 2;
  const cover = Math.hypot(W, H) / 2 + 4, r0 = Math.min(W, H) * 0.09;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.rect(0, 0, W, H);
  if (open > 0) ctx.arc(cx, cy, r0 + (cover - r0) * open, 0, Math.PI * 2, true);
  ctx.fill('evenodd');
  if (open <= 0) { ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(cx, cy, Math.max(0, r0 + (cover - r0) * grow), 0, Math.PI * 2); ctx.fill(); }
  if (blob > 0) {
    const s = L.bs * (0.35 + 0.65 * blob) * (1 + 0.1 * kick);
    const sh = b.shake * L.bs * 0.025, ox = L.bx + L.bs / 2 + b.x * L.bs + sh * Math.sin(phase * 7.3), oy = L.by + L.bs / 2 + b.y * L.bs + sh * Math.cos(phase * 9.1);
    ctx.save(); ctx.translate(ox, oy); ctx.rotate(b.rot); ctx.scale(b.sx, b.sy);
    if (halo > 0) { ctx.globalAlpha = blob; haloAt(ctx, 0, 0, s, halo); }
    const torn = tear != null && loaded(TEAR[clamp(Math.floor(tear), 0, 119)]);
    if (torn) { const ts = s * TEAR_SCALE; ctx.globalAlpha = blob; ctx.drawImage(torn, -ts / 2, -ts / 2, ts, ts); }
    else for (const [img, a] of blobLayers(phase, spike)) { ctx.globalAlpha = blob * a; ctx.drawImage(img, -s / 2, -s / 2, s, s); }
    ctx.restore();
    if (wave > 0 && wave < 1) {
      ctx.globalAlpha = 0.85 * (1 - wave); ctx.strokeStyle = '#fff'; ctx.lineWidth = L.bs * 0.02 * (1 - wave) + 1;
      ctx.beginPath(); ctx.arc(ox, oy, L.bs * (0.3 + 1.4 * wave), 0, Math.PI * 2); ctx.stroke();
    }
  }
  for (const { img, a } of lines) if (a > 0) { ctx.globalAlpha = a; ctx.drawImage(img, 0, L.ly); }
  if (caption && capA > 0) { ctx.globalAlpha = capA; ctx.drawImage(caption, 0, L.cy); }
  if (b.flash > 0.01 && open <= 0) { ctx.globalAlpha = b.flash; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); }
  ctx.globalAlpha = 1;
}

/** The bridge's pictures: the evolved blob's 90 frames on black, glow included (JPEG) + the lines and the caption (PNG). */
async function bridgePack(L, lines, caption) {
  const px = Math.min(512, L.bs);
  const c = document.createElement('canvas'); c.width = c.height = px;
  const x = c.getContext('2d');
  const frames = [];
  for (let i = 0; i < 90; i++) {
    x.fillStyle = '#000'; x.fillRect(0, 0, px, px);
    haloAt(x, px / 2, px / 2, px, 1);
    for (const [img] of blobLayers(i, 1)) x.drawImage(img, 0, 0, px, px);
    frames.push(await toBytes(c, 'image/jpeg', 0.9));
  }
  return {
    frames, lines: await Promise.all(lines.map(l => toBytes(l, 'image/png'))), caption: await toBytes(caption, 'image/png'),
    layout: { bx: L.bx, by: L.by, bs: L.bs, ly: L.ly, cy: L.cy }
  };
}

/** "Update now": the intro into the update, then the bridge takes over and the app installs. */
export async function playUpdateOut(version) {
  if (!motionOn()) return window.desktop.updateGo();   // no motion wanted: just install
  await allReady();
  await document.fonts.load(`700 40px ${FONT}`).catch(() => {});
  const L = layout(), S = makeLayer();
  const word = lineImage(L, 'MAKE YOURSELF', { size: L.fs * 1.35, spacing: '0.06em', h: L.lh });
  const lines = BRIDGE_LINES.map(t => lineImage(L, t, { size: L.fs, h: L.lh }));
  const caption = lineImage(L, `UPDATING TO ${version}`, { size: L.cs, weight: 400, spacing: '0.32em', color: 'rgba(255,255,255,.55)', h: L.ch });
  // The pictures for the bridge are made while the intro plays; the bridge loads them hidden.
  const ready = bridgePack(L, lines, caption).then(p => window.desktop.updatePrepare(p)).catch(() => false);
  // A key or click must not reach the app underneath while it closes.
  const swallow = e => { e.preventDefault(); e.stopPropagation(); };
  document.addEventListener('keydown', swallow, true);
  const t0 = performance.now();
  let went = false;
  await new Promise(() => {
    const frame = now => {
      const t = now - t0;
      // knocked about, torn apart, back together - and reborn: the spikes burst out with a jolt
      const burst = smooth(REBORN, REBORN + 450, t);
      draw(S, L, {
        grow: smooth(350, 1000, t), blob: smooth(700, 1250, t), phase: (t / 1000) * 30, b: blows(t),
        tear: t >= TEAR_AT && t < REBORN ? TEAR_F0 + ((t - TEAR_AT) / 1000) * 30 : null,
        spike: burst, kick: Math.sin(Math.PI * burst), halo: smooth(REBORN, REBORN + 800, t), wave: clamp((t - REBORN) / 900, 0, 1),
        lines: [{ img: word, a: smooth(1150, 1600, t) - smooth(2450, 2750, t) }, { img: lines[0], a: smooth(REBORN + 300, REBORN + 750, t) }],
        caption, capA: smooth(REBORN + 550, REBORN + 1050, t)
      });
      // Held on the bridge's first picture: hand over as soon as the bridge has loaded.
      if (!went && t > REBORN + 1100) { went = true; ready.then(() => window.desktop.updateGo()); }
      requestAnimationFrame(frame);   // runs until the app closes
    };
    requestAnimationFrame(frame);
  });
}

/** The first start of a new version that was installed from "Update now". */
export async function playUpdateIn(version) {
  await document.fonts.load(`700 40px ${FONT}`).catch(() => {});
  const ready = allReady().then(() => true);
  let isReady = false; ready.then(() => { isReady = true; });
  const L = layout(), S = makeLayer();
  const hello = lineImage(L, 'Welcome back.', { size: L.fs, h: L.lh });
  const more = lineImage(L, 'You are building something more.', { size: L.fs, h: L.lh });
  const caption = lineImage(L, `MAKE YOURSELF ${version}`, { size: L.cs, weight: 400, spacing: '0.32em', color: 'rgba(255,255,255,.55)', h: L.ch });
  let t0 = null, start = null, told = false;
  const END = 4700;
  await new Promise(done => {
    const frame = now => {
      // Hold on the bridge's picture (black, the spiked blob turning) until its frames have loaded.
      if (start == null) start = now;
      if (t0 == null && (isReady || now - start > 2500)) t0 = now;
      const t = t0 == null ? 0 : now - t0;
      // the evolved blob stays as it is - better - while "Welcome back." gives way, then folds away
      draw(S, L, {
        grow: 1 - smooth(3750, 4300, t), open: smooth(4300, 4650, t), blob: 1 - smooth(3350, 3800, t),
        spike: 1, halo: 1, phase: (now / 1000) * 30,
        lines: [{ img: hello, a: 1 - smooth(1500, 1850, t) }, { img: more, a: smooth(1850, 2250, t) - smooth(3200, 3550, t) }],
        caption, capA: 1 - smooth(3200, 3550, t)
      });
      // Painted: the bridge above can go - what is under it now looks the same.
      if (!told && t0 != null) { told = true; requestAnimationFrame(() => window.desktop.bridgeDone()); }
      if (t >= END) return done();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  S.done();
}
