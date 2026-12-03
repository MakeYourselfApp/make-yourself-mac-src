// What stands between opening the app and using it: the app lock (password, with a recovery
// code for when it is forgotten) and Welcome screen 2 - the phone's motivational line with
// your name (WelcomeMessageProvider), shown for a moment before the app.
import { getState, update } from './store.js';
import { STR, esc } from './ui.js';
import { shake, motionOn } from './motion.js';
import { play } from './sound.js';
import { askSecret } from './lockpage.js';
import { wantedLanguage } from './i18n.js';
import { WELCOME } from './welcome-i18n.js';

// ---------- Password hashing ----------
export async function hashSecret(secret, salt) {
  const data = new TextEncoder().encode(`${salt}:${secret}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export function newSalt() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** 12 characters in groups of four, without look-alikes (0/O, 1/I/L). */
export function newRecoveryCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(12));
  const s = [...r].map(b => abc[b % abc.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
export const normCode = c => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

function layer() {
  let el = document.getElementById('gate');
  if (!el) {
    el = document.createElement('div');
    el.id = 'gate';
    document.body.appendChild(el);
  }
  el.className = 'on';
  return el;
}

function closeLayer(el) {
  el.classList.add('out');
  setTimeout(() => { el.className = ''; el.innerHTML = ''; }, motionOn() ? 650 : 0);
}

/**
 * The app lock at start: the lock's own page (lockpage.js). A forgotten password goes through the
 * recovery code, which removes the lock.
 */
export async function requireUnlock() {
  const lock = getState().lock;
  if (!lock || !lock.hash) return;
  for (;;) {
    const l = getState().lock;
    const r = await askSecret({
      title: 'Unlock Make Yourself', body: 'Type your password to get back to work.',
      cancellable: false, link: l.recoveryHash ? 'Forgot password?' : undefined,
      verify: async v => (await hashSecret(v, l.salt)) === l.hash
    });
    if (r === true) return;
    const c = await askSecret({
      eyebrow: 'LOCKED OUT', title: 'Recovery code', secret: false, placeholder: 'XXXX-XXXX-XXXX',
      body: 'The 12 characters you saved when you set the password. Dashes and capitals don\'t matter. The lock will be removed.',
      cancellable: false, second: 'BACK', wrong: 'That code doesn\'t match',
      verify: async v => (await hashSecret(normCode(v), l.salt)) === l.recoveryHash
    });
    if (c === true) { update(s => { s.lock = { hash: null, salt: null, recoveryHash: null }; }); return; }
  }
}

export async function setPassword(password) {
  const salt = newSalt();
  const code = newRecoveryCode();
  const hash = await hashSecret(password, salt);
  const recoveryHash = await hashSecret(normCode(code), salt);
  update(s => { s.lock = { hash, salt, recoveryHash }; });
  return code;
}

// ---------- Welcome screen 2 ----------
let lastWelcome = null;
export function welcomeLine() {
  const w = WELCOME[wantedLanguage()] || STR.welcome || {};
  const h = new Date().getHours();
  const part = h >= 5 && h <= 11 ? 'morning' : h <= 17 && h >= 12 ? 'afternoon' : h >= 18 && h <= 21 ? 'evening' : 'night';
  const pool = [...(w[part] || []), ...(w.universal || [])].filter(t => t.includes('{name}') && t !== lastWelcome);
  const t = pool[Math.floor(Math.random() * pool.length)] || 'Welcome Back, {name}.';
  lastWelcome = t;
  const name = (getState().prefs.name || '').trim();
  if (name) return t.replace('{name}', name);
  return t.replace('{name}, ', '').replace(', {name}', '').replace(' {name}', '').replace('{name}', '').trim();
}

export function showWelcome() {
  const el = layer();
  el.classList.add('welcome');
  const words = welcomeLine().split(' ');
  el.innerHTML = `<div class="welcome-line">${words.map((w, i) => `<span style="--i:${i}"><b>${esc(w)}</b></span>`).join(' ')}</div>`;
  const done = () => { if (!el.classList.contains('out')) closeLayer(el); };
  el.onclick = done;
  setTimeout(done, motionOn() ? 2300 : 1400);
}
