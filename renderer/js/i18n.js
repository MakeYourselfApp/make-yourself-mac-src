// Languages - the phone's 8 (English, Polski, Deutsch, Čeština, Slovenčina, Italiano, Español,
// Français), picked in Settings → Language, or "Windows language".
//
// The laptop's pages are written in English in their templates, so the language is applied to what
// is ON SCREEN: every text node and every placeholder / title is looked up in data/i18n/<code>.json
// (English → translation, taken from the phone's own values-xx strings wherever the words are the
// same, the rest translated for the laptop). A text with numbers in it is matched with the numbers
// as "#" and put back after. What the person wrote themselves - journal text, pages, task names,
// quotes, inputs - is never touched (USER below).
import { getState } from './store.js';

export const LANGUAGES = [['system', 'Windows language'], ['en', 'English'], ['pl', 'Polski'], ['de', 'Deutsch'], ['cs', 'Čeština'], ['sk', 'Slovenčina'], ['it', 'Italiano'], ['es', 'Español'], ['fr', 'Français'], ['nb', 'Norsk'], ['hu', 'Magyar']];
const CODES = LANGUAGES.map(l => l[0]).filter(c => c !== 'system');

// Where people's own words live - never translated.
const USER = '.j-text, .j-audio-title, .j-audio-desc, .js-what, .be, .ip-title, .d-title, .dg-title, .dg-prev, .task-name, .sqp-text, .sqp-author, .f-quote-text, .quote-text, .q-text, .q-author, .b-name, .b-cover, .m-note, .sp-row-t b, .mp-rk-l, .dream-title, .mirror-item, textarea, input, [contenteditable], .no-i18n, .tour-canvas';

let dict = null;          // exact English text -> translation
let pats = null;          // English with numbers as # -> translation with # in the same order
let code = 'en';
let observer = null;
let collecting = null;    // a Set while the collector is on (tools)

export const currentLanguage = () => code;
/** Locale for dates: the app language (English stays en-GB), so a date is written by Intl and not looked up in a table. */
export const dateLocale = () => { const c = wantedLanguage(); return c === "en" ? "en-GB" : c; };
/** The language the app is switching to, known before its table has loaded. */
export const wantedLanguage = () => resolve(getState().prefs.language || 'en');

function resolve(pref) {
  if (pref && pref !== 'system') return CODES.includes(pref) ? pref : 'en';
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return CODES.includes(nav) ? nav : 'en';
}

export async function applyLanguage() {
  const want = resolve(getState().prefs.language || 'en');   // English until someone picks a language
  if (want === code && (dict || want === 'en')) return;
  code = want;
  document.documentElement.lang = code;
  if (code === 'en') { dict = null; pats = null; }
  else {
    try {
      const j = await (await fetch(`data/i18n/${code}.json`)).json();
      dict = new Map(); pats = new Map();
      for (const [k, v] of Object.entries(j)) (/#/.test(k) ? pats : dict).set(k, v);
    } catch (e) { console.warn('language file missing', code, e); dict = null; pats = null; code = 'en'; }
  }
  translateTree(document.body);
  watch();
}

function tr(text) {
  const t = text.trim();
  if (!t || !/[A-Za-z]/.test(t)) return null;
  if (collecting) collecting.add(t.replace(/\d+([.,]\d+)?/g, '#'));
  if (!dict) return null;
  const hit = dict.get(t);
  if (hit != null) return text.replace(t, hit);
  // Upper-case labels (eyebrows) share the translation of their normal-case text.
  if (t === t.toUpperCase()) { const low = dict.get(t.charAt(0) + t.slice(1).toLowerCase()) || dict.get(t.toLowerCase()); if (low) return text.replace(t, low.toUpperCase()); }
  const nums = t.match(/\d+([.,]\d+)?/g);
  if (nums) {
    const key = t.replace(/\d+([.,]\d+)?/g, '#');
    let p = pats.get(key);
    if (!p && key === key.toUpperCase()) { const lp = pats.get(key.charAt(0) + key.slice(1).toLowerCase()); if (lp) p = lp.toUpperCase(); }
    if (p) { let i = 0; return text.replace(t, p.replace(/#/g, () => nums[i++] ?? '#')); }
  }
  return null;
}

/** Translate a whole string on demand (Windows notifications are built in code, outside the page). Returns the original when there is no translation. */
export function translateString(text) {
  if (!dict) return text;
  const r = tr(String(text));
  return r != null ? r : text;
}

/** A sentence with %s / %d holes, in the app language (English when there is no translation). */
export function tf(en, ...args) {
  let k = 0;
  return String((dict && dict.get(en)) || en).replace(/%%|%[sd]/g, m => (m === '%%' ? '%' : String(args[k++])));
}

/** "5 days" in the app language, with the right plural form (one / few / many / other) for that language. */
export function localPlural(n, noun, one, many) {
  if (dict) {
    const cat = new Intl.PluralRules(code).select(n);
    const s = dict.get(`@${noun}.${cat}`) ?? dict.get(`@${noun}.other`);
    if (s) return s.replace('#', String(n));
  }
  return `${n} ${n === 1 ? one : many}`;
}

function translateNode(n) {
  if (n.nodeType === 3) {
    const p = n.parentElement;
    if (!p || p.closest(USER) || /^(SCRIPT|STYLE)$/.test(p.tagName)) return;
    const out = tr(n.nodeValue);
    if (out != null && out !== n.nodeValue) n.nodeValue = out;
    return;
  }
  if (n.nodeType !== 1) return;
  for (const a of ['placeholder', 'title', 'aria-label']) {
    const v = n.getAttribute?.(a);
    if (v && !n.closest?.('.no-i18n')) { const out = tr(v); if (out != null && out !== v) n.setAttribute(a, out); }
  }
}

function translateTree(root) {
  if (!root || (!dict && !collecting)) return;
  if (root.nodeType === 3) return translateNode(root);
  if (root.nodeType !== 1 || root.closest?.(USER)) return;
  translateNode(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: x => (x.nodeType === 1 && x.matches?.(USER) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  });
  let n;
  while ((n = w.nextNode())) translateNode(n);
}

function watch() {
  if (observer || (!dict && !collecting)) return;
  observer = new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'characterData') translateNode(m.target);
      else if (m.type === 'attributes') translateNode(m.target);
      else m.addedNodes.forEach(translateTree);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] });
}

/** Tooling: record every English text the app shows (numbers as #) - see tools/i18n-collect. */
export function startCollecting() { collecting = new Set(); watch(); translateTree(document.body); }
export function collected() { return collecting ? [...collecting] : []; }
