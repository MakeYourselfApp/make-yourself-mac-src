// Pro or Free - the laptop's ProAccess.
//
// The laptop cannot ask Google Play, so it believes two things, both tied to the Google account
// signed in under Settings > Account & Profile (the same one as on the phone):
//   1. users/{uid}/sync/entitlement - written by the phone (EntitlementMirror.kt) whenever its own
//      ProAccess answer changes: a Play subscription, the 7-day trial, or tester access.
//   2. testers/{email} - the tester list itself, so a tester is Pro here even before their phone
//      has published anything.
// The last good answer is kept in prefs.entitlement, so going offline does not take Pro away;
// it lapses on its own (35 days after the phone last confirmed it, or when a trial ends).
// Not signed in = Free, like a phone with no account.
import { getState, update } from './store.js';
import { cloudUser, firestore, onUser, initCloud } from './cloud.js';
import { doc, getDoc, onSnapshot } from '../vendor/firebase.js';

const FRESH_MS = 35 * 864e5;
// Phone builds from before the server check (everything on Google Play up to 1.0.10) only write the
// copy an owner can forge. While this is true the laptop still believes it, so paying users are not
// thrown to Free; switch it off once a phone build that calls the `entitlement` function is on Play.
const LEGACY_MIRROR = false;
const listeners = new Set();
let unsub = null;
let lastUid = null;

// The phone's limits for Free (ProAccess.FREE_MAX_*).
export const FREE = { tasks: 40, books: 40, ideaPages: 10, pinnedIdeas: 4, pinnedMessages: 5, focusModes: 8, historyDays: 7 };
/** What Free is, in one sentence - the same words wherever the plan is described. */
export const FREE_LINE = `Free keeps the last ${FREE.historyDays} days in the charts, ${FREE.tasks} tasks, ${FREE.books} books, ${FREE.ideaPages} idea pages (${FREE.pinnedIdeas} pinned) and ${FREE.focusModes} focus modes. Apps blocking, Evolve, Your History, Focus statistics, the Pro look and cloud dictation are Pro.`;

/** The entitlement if it is still good right now, or null. */
function live(e, now = Date.now()) {
  // Not tied to cloudUser() here: at start-up Firebase takes a moment to restore the signed-in
  // user, and Pro must not blink off meanwhile. A real sign-out clears the entitlement instead.
  if (!e || !e.pro) return null;
  if (e.source === 'trial') return e.until > now ? e : null;
  return now - (e.checkedAt || 0) < FRESH_MS ? e : null;
}

export function isPro() { return !!live(getState().prefs.entitlement); }

/**
 * "Make Yourself Max": Pro with three times its cloud limits. The tier is the server's word
 * (entitlements/{uid}.tier, read off the product Google Play reports) - never the phone's.
 */
export function isMax() { const e = live(getState().prefs.entitlement); return !!e && e.tier === 'max'; }
/** "Max", "Pro" or "Free" - the plan's name wherever it is shown. */
export function planName() { return isMax() ? 'Max' : isPro() ? 'Pro' : 'Free'; }
/** What the paid plans hold in the cloud - the numbers the server enforces (functions/lib). */
export const CLOUD_LIMITS = {
  pro: { gb: 25, dayGb: 3, dictationDay: 30, dictationMonth: 180, tasks: 2000 },
  max: { gb: 75, dayGb: 9, dictationDay: 90, dictationMonth: 540, tasks: 6000 }
};

/** { pro, tier, source: 'play' | 'trial' | 'tester' | '', plan, until, extraBytes } for Settings. */
export function plan() {
  const e = live(getState().prefs.entitlement);
  return e ? { pro: true, tier: e.tier === 'max' ? 'max' : 'pro', source: e.source, plan: e.plan || '', until: e.until || 0, extraBytes: e.extraBytes || 0 }
    : { pro: false, tier: '', source: '', plan: '', until: 0, extraBytes: 0 };
}

export function onPro(fn) { listeners.add(fn); return () => listeners.delete(fn); }

let was = null;
function announce() {
  const now = isPro();
  document.documentElement.dataset.plan = now ? 'pro' : 'free';
  if (now === was) return;
  const first = was === null;
  was = now;
  // The phone turns the Pro look on once, the first time an account becomes Pro. Same here.
  if (now && !getState().prefs.lookProDefaultApplied) {
    update(s => { s.prefs.look = 'pro'; s.prefs.lookProDefaultApplied = true; });
  }
  if (!first) listeners.forEach(fn => fn(now));
}

function store(next) {
  const prev = getState().prefs.entitlement;
  if (JSON.stringify(prev) === JSON.stringify(next)) return announce();
  update(s => {
    s.prefs.entitlement = next;
    // Billing history's timeline: the laptop never charges, so it records plan changes.
    const was = !!(prev && prev.pro), now = !!(next && next.pro);
    if (was !== now || (now && prev && prev.source !== next.source)) {
      const what = !now ? 'Pro ended' : { play: `Pro started${next.plan ? ' · ' + next.plan : ''} (Google Play)`, trial: 'Free trial started', tester: 'Pro · Tester access started' }[next.source] || 'Pro started';
      s.prefs.billingLog = [...(s.prefs.billingLog || []), { at: Date.now(), event: what }].slice(-100);
    }
  }, { silent: false });
  announce();
}

async function check(u) {
  // Tester list first: it needs no phone at all.
  let tester = false;
  const email = (u.email || '').trim().toLowerCase();
  if (email) {
    try {
      const t = await getDoc(doc(firestore(), 'testers', email));
      tester = t.exists() && t.data().active !== false;
    } catch (_) { tester = null; } // offline or denied: keep what we had
  }
  return tester;
}

export function startPro() {
  try { initCloud(); } catch (_) { /* no cloud in the browser preview */ }
  announce();
  onUser(async u => {
    if (unsub) { unsub(); unsub = null; }
    if (!u) {
      lastUid = null;
      if (getState().prefs.entitlement) store(null);
      return;
    }
    lastUid = u.uid;
    let phone = null;
    let tester = await check(u);
    if (lastUid !== u.uid) return;
    const decide = () => {
      const now = Date.now();
      const prev = getState().prefs.entitlement;
      let next = null;
      if (phone && phone.pro) next = { pro: true, uid: u.uid, tier: phone.tier === 'max' ? 'max' : 'pro', extraBytes: Number(phone.extraBytes) || 0, source: phone.source || 'play', plan: phone.plan || '', until: phone.until || 0, checkedAt: phone.updatedAt || now };
      else if (tester) next = { pro: true, uid: u.uid, tier: 'pro', extraBytes: 0, source: 'tester', plan: '', until: 0, checkedAt: now };
      // The tester list could not be read (offline): a tester keeps the cached grant until it lapses.
      else if (tester === null && prev && prev.uid === u.uid && prev.source === 'tester') next = prev;
      // The phone's word could not be reached yet: keep the last one until it lapses by itself.
      else if (phone === undefined && prev && prev.uid === u.uid && prev.source !== 'tester') next = prev;
      store(next);
    };
    // Two documents say what the phone is on. entitlements/{uid} is written by the server after it
    // asked Google Play and cannot be forged; users/{uid}/sync/entitlement is the phone's own
    // older copy, which its owner can write. The server's word wins whenever it says Pro.
    let server, legacy;
    phone = undefined;
    const pick = () => { phone = server && server.pro ? server : LEGACY_MIRROR ? legacy : server; decide(); };
    // "No document" read from the offline cache is not an answer - it only means "not yet known".
    const read = snap => (snap.exists() ? snap.data() : snap.metadata.fromCache ? undefined : null);
    const offServer = onSnapshot(doc(firestore(), 'entitlements', u.uid), snap => { server = read(snap); pick(); }, () => { server = null; pick(); });
    const offLegacy = LEGACY_MIRROR
      ? onSnapshot(doc(firestore(), 'users', u.uid, 'sync', 'entitlement'), snap => { legacy = read(snap); pick(); }, () => { decide(); })
      : () => {};
    unsub = () => { offServer(); offLegacy(); };
  });
  // A trial or a 35-day window can run out while the app sits in the tray.
  setInterval(announce, 60000);
}

// ---------- The paywall ----------
const UNLOCKS = [
  'Month and Year on the Success Chart and in Statistic',
  'Your History and the Focus statistics',
  'The Pro look',
  'Apps blocking',
  'Evolution: a photo on your rhythm, cut into a film of you changing',
  'No limits: tasks, books, idea pages, pins, focus modes'
];

/**
 * The gate every locked thing goes through: true when this account is Pro, otherwise a sheet that
 * says what is locked and how to get it - and false. Same wording as the phone's standard refusal:
 * the reason first, then what lifts it.
 */
export function requirePro(reason) {
  if (isPro()) return true;
  import('./ui.js').then(({ openSheet, esc, toast }) => openSheet((el, close) => {
    const signedIn = !!cloudUser();
    el.innerHTML = `<div class="paywall">
        <div class="eyebrow">MAKE YOURSELF PRO</div>
        <h2>${esc(reason || 'This is part of Pro.')}</h2>
        <ul class="pw-list">${UNLOCKS.map(u => `<li>${esc(u)}</li>`).join('')}</ul>
        <div class="set-sub">${signedIn
          ? 'Pro is bought in the phone app, in Settings → Subscription. On this Google account it unlocks here by itself - open the phone app once and it follows.'
          : 'Pro lives on your Google account. Sign in with the same account as on your phone and this laptop unlocks with it.'}</div>
      </div>
      <div class="actions">
        <button class="btn ghost" data-v="0">Not now</button>
        ${signedIn ? '<button class="btn solid" data-v="1">OK</button>' : '<button class="btn solid" data-v="2">Sign in with Google</button>'}
      </div>`;
    el.querySelector('[data-v="0"]').onclick = () => close();
    const ok = el.querySelector('[data-v="1"]');
    if (ok) ok.onclick = () => close();
    const sign = el.querySelector('[data-v="2"]');
    if (sign) sign.onclick = async () => {
      close();
      try { const { signInWithGoogle } = await import('./cloud.js'); await signInWithGoogle(); }
      catch (e) { toast(e.message || 'Sign-in did not finish'); }
    };
  }, { width: 560 }));
  return false;
}

/** Is the Pro LOOK on right now - chosen in Settings AND this account is Pro. */
export function proLook() { return getState().prefs.look === 'pro' && isPro(); }

/** Month and Year are Pro on the phone's Dashboard and Statistic. */
export const PRO_RANGES = ['month', 'year'];

/**
 * The range button's next step: day → week → month → year. On Free the walk stops at Week and a
 * press past it shows the paywall, then starts over at Day.
 */
export function nextRange(ranges, i) {
  const next = ranges[(i + 1) % ranges.length];
  if (PRO_RANGES.includes(next[0]) && !isPro()) { requirePro('Month and Year are part of Pro.'); return ranges[0]; }
  return next;
}

/** A stored range the account may not see any more (Pro lapsed) falls back to Week. */
export function allowedRange(ranges, id, fallback) {
  const r = ranges.find(x => x[0] === id) || fallback;
  return PRO_RANGES.includes(r[0]) && !isPro() ? ranges.find(x => x[0] === 'week') : r;
}
