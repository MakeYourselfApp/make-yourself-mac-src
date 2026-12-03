// LIQUID GLASS - the colour style "glass" (css/glass.css). Two jobs live here, both off unless that
// style is chosen:
//
//  1. WHAT IS BEHIND THE GLASS (prefs.glassBg): 'black', 'colour' (a palette of three deep tones as
//     slow rays of light rising from below the window - one composed movement, not drifting blobs),
//     or 'image' (the user's own picture, softly blurred and dimmed, breathing very slowly).
//  2. REFRACTION. A pane bends what is behind it along its rim, like a lens. CSS alone cannot do
//     that; an SVG feDisplacementMap inside backdrop-filter can. The map is a picture as big as the
//     pane: red = how far to shift sideways, green = up/down, strongest at the edge and zero a
//     bezel's width in. One filter per pane size, made on demand and shared by every pane of that size.
import { validHex } from './theme.js';

/** Serious palettes only: [deep tone, the light itself, the shadow tone]. */
export const GLASS_PALETTES = [
  { id: 'graphite', label: 'Graphite', c: ['#26282d', '#9aa0aa', '#121316'] },
  { id: 'midnight', label: 'Midnight', c: ['#16234a', '#3f5fb8', '#0a1024'] },
  { id: 'ink', label: 'Ink', c: ['#1d1638', '#6a4fb0', '#0d0a1c'] },
  { id: 'forest', label: 'Forest', c: ['#0e2a20', '#2f7d5e', '#06140f'] },
  { id: 'oxblood', label: 'Oxblood', c: ['#360c13', '#932636', '#190609'] },
  { id: 'bronze', label: 'Bronze', c: ['#30220f', '#b48d52', '#150f06'] }
];

/** Any colour the user picks is brought down to the same depth as the palettes: its hue is kept,
 *  its saturation capped and its lightness fixed - so no choice can turn out loud. */
export function paletteFrom(hex) {
  const h = (hex || '').replace('#', '');
  const n = parseInt(h, 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hue = 0;
  if (d) hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = Math.round(hue * 60 + 360) % 360;
  const l = (max + min) / 2;
  const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const s = Math.round(Math.min(sat, .55) * 100);
  return [`hsl(${hue} ${Math.round(s * .9)}% 17%)`, `hsl(${hue} ${s}% 46%)`, `hsl(${(hue + 14) % 360} ${Math.round(s * .8)}% 8%)`];
}

/** The same three tones from a hue (0-359) and an intensity (0-55): what the "Yours" sliders set. */
export function paletteFromHue(hue, sat) {
  const s = Math.max(0, Math.min(55, Math.round(sat)));
  return [`hsl(${hue} ${Math.round(s * .9)}% 17%)`, `hsl(${hue} ${s}% 46%)`, `hsl(${(hue + 14) % 360} ${Math.round(s * .8)}% 8%)`];
}

export const GLASS_BLUR = 9;   // the picture's default blur, px - what "Reset to default" returns to

export function glassColours(prefs) {
  if (prefs.glassPalette === 'custom') {
    if (Number.isFinite(prefs.glassHue)) return paletteFromHue(prefs.glassHue, prefs.glassSat ?? 45);
    if (validHex(prefs.glassColor)) return paletteFrom(prefs.glassColor);
    return paletteFromHue(222, 45);
  }
  return (GLASS_PALETTES.find(p => p.id === prefs.glassPalette) || GLASS_PALETTES[0]).c;
}

// The colour of the light behind the glass, for what sits OUTSIDE the window and cannot see it: the
// island wears it. A palette's middle tone; behind a picture, the picture's own average colour
// brought up to the same brightness (worked out once per picture, then 'glass-tone' is fired).
let picTone = '', picToneOf = '';
function tonePicture(url) {
  if (!url || url === picToneOf) return;
  picToneOf = url; picTone = '';
  const im = new Image();
  im.crossOrigin = 'anonymous';
  im.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 24;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4, k = 175 / Math.max(r / n, g / n, b / n, 1);
      picTone = `rgb(${Math.min(255, Math.round(r / n * k))}, ${Math.min(255, Math.round(g / n * k))}, ${Math.min(255, Math.round(b / n * k))})`;
      if (url === picToneOf) window.dispatchEvent(new Event('glass-tone'));
    } catch (_) { /* a picture that cannot be read back keeps the island neutral */ }
  };
  im.src = url;
}
export function glassTint(prefs) {
  if (prefs.colorStyle !== 'glass') return '';
  const mode = (prefs.glassBg === 'image' && !prefs.glassImage) ? 'black' : (prefs.glassBg || 'colour');
  if (mode === 'colour') return glassColours(prefs)[1];
  if (mode === 'image') { tonePicture(prefs.glassImage); return picTone; }
  return '';
}

/** Only a picture has a brightness; black and colour are always a dark ground. */
export function glassShade(prefs) {
  return prefs.glassBg === 'image' && prefs.glassImage && ['natural', 'bright'].includes(prefs.glassShade) ? prefs.glassShade : 'dim';
}

/** The five colour choices as they are applied. A switch on AUTO (or never touched) picks for
 *  itself: text and frames are white, or black when the picture is set to Bright; titles and small
 *  text follow the text, lines follow the frames. */
export function glassTones(prefs) {
  const pick = (v, fallback) => ['white', 'grey', 'black'].includes(v) ? v : fallback;
  const own = glassShade(prefs) === 'bright' ? 'black' : 'white';
  const ink = pick(prefs.glassInk, own), rim = pick(prefs.glassRim, own);
  return { glassHead: pick(prefs.glassHead, ink), glassInk: ink, glassDim: pick(prefs.glassDim, ink), glassRim: rim, glassLine: pick(prefs.glassLine, rim) };
}

// ---------- 1. Behind the glass ----------
let bg = null, sig = '', chrome = '';

export function applyGlass(prefs) {
  const root = document.documentElement;
  const on = prefs.colorStyle === 'glass';
  const mode = !on ? '' : (prefs.glassBg === 'image' && !prefs.glassImage) ? 'black' : (prefs.glassBg || 'colour');
  // What needs the layers rebuilt (which restarts their movement) ...
  const next = JSON.stringify([on, mode, prefs.glassImage]);
  if (next !== sig) {
    sig = next;
    if (!on) {
      bg?.remove(); bg = null; stopLens();
      for (const k of ['glassNav', 'glassTiles', 'glassHead', 'glassInk', 'glassDim', 'glassRim', 'glassLine', 'glassShade']) delete root.dataset[k];
      chrome = '';
      for (const k of ['--g1', '--g2', '--g3']) root.style.removeProperty(k);
      return;
    }
    if (!bg) { bg = document.createElement('div'); bg.id = 'glass-bg'; document.body.prepend(bg); }
    bg.dataset.bg = mode;
    bg.style.setProperty('--page-i', document.querySelectorAll('#nav button').length ? [...document.querySelectorAll('#nav button')].findIndex(b => b.classList.contains('on')) : 0);
    bg.innerHTML = mode === 'image' ? '<div class="gb-stage"><div class="gb-img"></div></div><div class="gb-veil"></div>'
      : mode === 'colour' ? '<div class="gb-wash"></div><div class="gb-stage"><canvas class="gb-rays"></canvas><canvas class="gb-rays two"></canvas></div><div class="gb-sweep"></div><div class="gb-veil"></div>' : '';
    const img = bg.querySelector('.gb-img');
    if (img) img.style.backgroundImage = `url("${String(prefs.glassImage).replace(/["\\\n]/g, '')}")`;
    startLens();
  }
  if (!on) return;
  // ... and what only changes a value, live (dragging a slider must not restart anything).
  bg.classList.toggle('still', prefs.glassMotion === false);
  bg.style.setProperty('--gb-blur', (Number.isFinite(prefs.glassBlur) ? prefs.glassBlur : GLASS_BLUR) + 'px');
  root.dataset.glassNav = prefs.glassNav === 'glass' ? 'glass' : 'blend';
  // The colours, each 'white' (default) | 'grey' | 'black' and each on its own - see css/glass.css.
  const c = glassTones(prefs);
  for (const k in c) root.dataset[k] = c[k];
  // How bright the picture is: only a picture has it; black and colour are always a dark ground.
  const shade = glassShade(prefs);
  root.dataset.glassShade = shade;
  // The window's own buttons follow the text; on a dark ground black ones would vanish, so grey.
  const bar = shade === 'bright' ? '#ffffff' : '#000000';
  const sym = c.glassInk === 'white' ? '#ffffff' : c.glassInk === 'black' && shade === 'bright' ? '#000000' : '#9699a0';
  if (chrome !== bar + sym) { chrome = bar + sym; window.desktop?.setChrome(bar, sym); }
  const tiles = prefs.glassTiles === 'glass' ? 'glass' : 'clear';
  if (root.dataset.glassTiles !== tiles) { root.dataset.glassTiles = tiles; relens(); }
  // The palette also tints the panes themselves (glass.css), so it sits on the root. Black and
  // picture leave the panes clear.
  const tones = mode === 'colour' ? glassColours(prefs) : [null, null, null];
  ['--g1', '--g2', '--g3'].forEach((k, i) => (tones[i] ? root.style.setProperty(k, tones[i]) : root.style.removeProperty(k)));
  if (mode === 'colour') paintRays(tones);
}

// The rays are PAINTED ONCE into two small canvases and then only turned by CSS. As live CSS
// gradients under a blur filter they cost a fifth of the frame rate even standing still (measured);
// a canvas is a plain picture to the compositor. [degrees from "up", colour index 0-2 or null = dark]
const FANS = [
  { from: -80, stops: [[0, null], [16, 0], [30, 1], [43, 0], [57, null], [70, 2], [86, 1], [100, 0], [114, null], [126, 0], [140, 1], [158, null], [360, null]] },
  { from: -52, stops: [[0, null], [9, 1], [21, null], [44, null], [55, 1], [64, 0], [77, null], [92, null], [101, 1], [113, null], [360, null]] }
];
let painted = '';

function paintRays(tones) {
  const key = tones.join('|');
  const cvs = bg.querySelectorAll('canvas.gb-rays');
  if (!cvs.length || (key === painted && cvs[0].dataset.done)) return;
  painted = key;
  const W = 560, H = 350, CX = W / 2, CY = H * 1.03;
  cvs.forEach((cv, k) => {
    const raw = document.createElement('canvas');
    raw.width = W; raw.height = H;
    const g = raw.getContext('2d');
    // CSS conic angles start at "up"; the canvas starts at "right".
    const grad = g.createConicGradient((FANS[k].from - 90) * Math.PI / 180, CX, CY);
    for (const [deg, c] of FANS[k].stops) grad.addColorStop(deg / 360, c == null ? 'rgba(0,0,0,0)' : tones[c]);
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    ctx.filter = 'blur(9px)';
    ctx.drawImage(raw, 0, 0);
    cv.dataset.done = '1';
  });
}

// ---------- 2. Refraction ----------
const PANES = '.rail .rp, .card, .sheet:not(.bare), .d-pop';
const BEZEL = 28;          // how far in from the rim the bending reaches, px
const BEND = 96;           // feDisplacementMap scale: the rim shifts what it shows by up to half of this
const MAX_AREA = 1600 * 1100;
let svg = null, mo = null, ro = null;
const filters = new Map();   // "WxHrR" -> filter id

const MAP_SCALE = 3;        // the map is drawn this many times smaller than the pane and stretched by feImage

function mapFor(W, H, R) {
  const w = Math.max(8, Math.round(W / MAP_SCALE)), h = Math.max(8, Math.round(H / MAP_SCALE)), r = R / MAP_SCALE;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const im = ctx.createImageData(w, h);
  const px = im.data;
  const hw = w / 2, hh = h / 2, bez = Math.max(2, Math.min(BEZEL / MAP_SCALE, hw, hh));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Signed distance to the rounded rectangle and the outward normal at this pixel.
      const cx = x + .5 - hw, cy = y + .5 - hh;
      const qx = Math.abs(cx) - (hw - r), qy = Math.abs(cy) - (hh - r);
      let nx = 0, ny = 0, dist;
      if (qx > 0 && qy > 0) { const len = Math.hypot(qx, qy); dist = len - r; nx = qx / len * Math.sign(cx); ny = qy / len * Math.sign(cy); }
      else if (qx > qy) { dist = qx - r; nx = Math.sign(cx); }
      else { dist = qy - r; ny = Math.sign(cy); }
      const depth = -dist;
      let m = 0;
      // The rim of a convex pane: steep at the very edge, flat a bezel in (a quarter circle).
      if (depth >= 0 && depth < bez) { const t = 1 - depth / bez; m = 1 - Math.sqrt(1 - t * t); }
      const i = (y * w + x) * 4;
      px[i] = 128 - nx * m * 127; px[i + 1] = 128 - ny * m * 127; px[i + 2] = 128; px[i + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
  return cv.toDataURL('image/png');
}

function filterFor(w, h, r) {
  const key = `${w}x${h}r${r}`;
  if (filters.has(key)) return filters.get(key);
  if (filters.size > 80) {   // a window dragged through many sizes: start over, panes ask again
    svg.querySelector('defs').innerHTML = ''; filters.clear();
    document.querySelectorAll('[data-lens]').forEach(el => { delete el.dataset.lens; });
  }
  const id = 'lens-' + key;
  const NS = 'http://www.w3.org/2000/svg';
  const f = document.createElementNS(NS, 'filter');
  f.setAttribute('id', id);
  for (const [k, v] of [['x', 0], ['y', 0], ['width', w], ['height', h], ['filterUnits', 'userSpaceOnUse'], ['primitiveUnits', 'userSpaceOnUse'], ['color-interpolation-filters', 'sRGB']]) f.setAttribute(k, v);
  f.innerHTML = `<feImage href="${mapFor(w, h, r)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>
    <feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="soft"/>
    <feDisplacementMap in="soft" in2="map" scale="${BEND}" xChannelSelector="R" yChannelSelector="G"/>`;
  svg.querySelector('defs').appendChild(f);
  filters.set(key, id);
  return id;
}

/** A side tile set to Clear is plain air: no lens, no filter at all (also the cheapest to draw). */
const plain = el => (el.classList.contains('rp') || el.classList.contains('card')) && document.documentElement.dataset.glassTiles !== 'glass';

function relens() {
  if (!svg) return;
  document.querySelectorAll('.rail .rp, .card').forEach(el => { delete el.dataset.lens; el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; lens(el); });
}

function lens(el) {
  if (plain(el)) return;
  if (!el.matches(PANES)) { if (el.dataset.lens) { delete el.dataset.lens; el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; } return; }
  const w = el.offsetWidth, h = el.offsetHeight;
  if (w < 40 || h < 40 || w * h > MAX_AREA) return;
  // A pane inside a pane keeps to the plain rim (glass.css): only the outer one bends the view.
  if (el.parentElement?.closest('.card, .rp, .sheet')) return;
  const r = Math.round(Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2));
  const key = `${w}x${h}r${r}`;
  if (el.dataset.lens === key) return;
  el.dataset.lens = key;
  const v = `url(#${filterFor(w, h, r)}) saturate(160%) brightness(1.06)`;
  el.style.backdropFilter = v;
  el.style.webkitBackdropFilter = v;
}

function scan(root = document) {
  root.querySelectorAll?.(PANES).forEach(el => { if (!el.dataset.lens) ro.observe(el); lens(el); });
  if (root.matches?.(PANES)) { if (!root.dataset.lens) ro.observe(root); lens(root); }
}

function startLens() {
  if (svg) return;
  svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('id', 'glass-lenses');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
  svg.innerHTML = '<defs></defs>';
  document.body.appendChild(svg);
  ro = new ResizeObserver(entries => entries.forEach(e => lens(e.target)));
  // Pages redraw themselves whole; a new pane gets its lens before it is first painted.
  mo = new MutationObserver(list => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n); });
  mo.observe(document.body, { childList: true, subtree: true });
  scan();
}

function stopLens() {
  if (!svg) return;
  mo.disconnect(); ro.disconnect();
  svg.remove(); svg = null; filters.clear();
  document.querySelectorAll('[data-lens]').forEach(el => { delete el.dataset.lens; el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; });
}
