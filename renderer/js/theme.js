// The phone's colour styles (ThemeManager): Dark, White Elegance, Red Beast, Gray Silence and
// Your Style - any colour the user picks. The first four are fixed palettes in app.css;
// Your Style is derived here from one colour, with ink chosen by how light that colour is.

export const STYLES = [
  { id: 'dark', label: 'Dark', bg: '#000000', ink: '#ffffff' },
  { id: 'white', label: 'White Elegance', bg: '#ffffff', ink: '#000000' },
  { id: 'red', label: 'Red Beast', bg: '#B00020', ink: '#ffffff' },
  { id: 'gray', label: 'Gray Silence', bg: '#151515', ink: '#ffffff' },
  { id: 'wb', label: 'White Black', bg: '#000000', ink: '#f1f0ec' },   // laptop-only: the island's look
  { id: 'glass', label: 'Liquid Glass', bg: 'linear-gradient(135deg, #5a6cff 0%, #10131c 55%, #3ec7d0 100%)', ink: 'rgba(255,255,255,.85)' },   // laptop-only trial: css/glass.css
  { id: 'custom', label: 'Your Style', bg: null, ink: null }
];

export const PRESETS = ['#C97777', '#1E3A8A', '#0F5132', '#3B2F63', '#B8860B', '#E4572E',
  '#2B2B2B', '#F2E8D5', '#5F7F92', '#7A4E2D', '#0E7C7B', '#9D174D'];

const VARS = ['--bg', '--ink', '--ink-2', '--ink-3', '--ink-4', '--line', '--line-2', '--card', '--card-edge',
  '--fill', '--fill-2', '--invert-bg', '--invert-ink', '--chart-fill-top', '--chart-fill-bottom', '--accent', '--shadow', 'color-scheme'];

function rgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** WCAG relative luminance - the same "is this a light colour" question the phone asks. */
export function isLight(hex) {
  const [r, g, b] = rgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4;
}

/** Your Style and White Black: the same five colour switches Liquid Glass has (titles, text, small
 *  text, frames, lines), kept per style in prefs.tones[style]. A switch left alone ("Auto") keeps
 *  the style's own colour. Applied as data-tone-* on the root; the rules are at the end of app.css. */
export const TONE_STYLES = ['custom', 'wb'];
export const TONE_KEYS = ['head', 'ink', 'dim', 'rim', 'line'];
export function applyTones(prefs) {
  const root = document.documentElement;
  const t = TONE_STYLES.includes(prefs.colorStyle) ? prefs.tones?.[prefs.colorStyle] || {} : {};
  for (const k of TONE_KEYS) {
    const name = 'tone' + k[0].toUpperCase() + k.slice(1);
    // A colour the same as the ground would make that text vanish (black titles on a black page):
    // such a switch is ignored, whatever was saved.
    const dark = prefs.colorStyle === 'wb' || !(prefs.customColor && isLight(validHex(prefs.customColor) ? (prefs.customColor.startsWith('#') ? prefs.customColor : '#' + prefs.customColor) : '#C97777'));
    const same = dark ? t[k] === 'black' : t[k] === 'white';
    if (['white', 'grey', 'black'].includes(t[k]) && !same) root.dataset[name] = t[k]; else delete root.dataset[name];
  }
}

export function validHex(v) { return /^#?[0-9a-f]{6}$/i.test(v || ''); }

export function applyStyle(style, customColor) {
  const root = document.documentElement;
  VARS.forEach(v => root.style.removeProperty(v));
  root.dataset.style = style;
  if (style !== 'custom') return;
  const hex = validHex(customColor) ? (customColor.startsWith('#') ? customColor : '#' + customColor) : '#C97777';
  const light = isLight(hex);
  const ink = light ? [10, 10, 10] : [255, 255, 255];
  const a = (k) => `rgba(${ink.join(',')},${k})`;
  const set = (k, v) => root.style.setProperty(k, v);
  set('color-scheme', light ? 'light' : 'dark');
  set('--bg', hex); set('--card', hex);
  set('--ink', light ? '#0a0a0a' : '#ffffff');
  set('--ink-2', a(.82)); set('--ink-3', a(.62)); set('--ink-4', a(.36));
  set('--line', a(.16)); set('--line-2', a(.34)); set('--card-edge', a(.3));
  set('--fill', light ? 'rgba(0,0,0,.07)' : 'rgba(0,0,0,.18)');
  set('--fill-2', light ? 'rgba(0,0,0,.13)' : 'rgba(0,0,0,.3)');
  set('--invert-bg', light ? '#0a0a0a' : '#ffffff'); set('--invert-ink', hex);
  set('--chart-fill-top', a(.32)); set('--chart-fill-bottom', a(0));
  set('--accent', light ? '#0a0a0a' : '#ffffff');
  set('--shadow', '0 30px 80px rgba(0,0,0,.35)');
}
