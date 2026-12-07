// Settings - the phone's four screens (Why?, Account & Profile, App Preferences, Support) as
// one page: the big list on the left, the open screen on the right.
import { getState, update, uid, saveNow, replaceAll } from '../store.js';
import { blocking, setBlocking } from '../blocking.js';
import { openTour, SHORTCUTS } from './tour.js';
import { replayGuides } from '../coach.js';
import { esc, openSheet, toast, confirmSheet, promptSheet, STR, hoverOpen, hmBox } from '../ui.js';
import { play } from '../sound.js';
import { pickTime } from '../pickers.js';
import { STYLES, PRESETS, TONE_STYLES, applyStyle, validHex, isLight } from '../theme.js';
import { GLASS_PALETTES, GLASS_BLUR, applyGlass, glassColours } from '../glass.js';
import { sendTest } from '../reminders.js';
import { setPassword } from '../gate.js';
import { snapshotNow, latestSnapshot } from '../backup.js';
import { fmtDate } from '../ui.js';
import { cloudUser, privacyMode, signInWithGoogle, signOutCloud, onUser, signInWithEmail, signUpWithEmail, sendReset, signInMethod, deleteAccountEverywhere, authMessage, fetchPhoneBackup, getOffersOptIn, setOffersOptIn } from '../cloud.js';
import { syncStatus, onSyncStatus, requestSync, eraseAccountData, eraseExceptTasksAndFocus } from '../sync.js';
import { ensureMoney, ensureSport } from './five/data.js';
import { requirePro, isPro, plan as proPlan, FREE_LINE } from '../pro.js';
import { openSubscription, openBillingHistory } from './subscription.js';
import { PANELS, railsHidden, placement, setPlacement } from '../rails.js';
import * as keys from '../shortcuts.js';

const SECTIONS = [
  ['why', 'Why?', 'Why?'],
  ['account', 'Account & Profile', 'Not logged in, Data & Backup'],
  ['prefs', 'App Preferences', 'Theme, Accent, Silent hours'],
  ['support', 'Support', 'Problem?'],
  // Apps blocking where Connections was (2026-12-03, same as the phone): people open Settings
  // looking for it. It opens App Preferences › Apps blocking; Connections moved into App Preferences.
  ['blocking', 'Apps blocking', 'Instagram, TikTok, YouTube, Facebook, 18+'],
  ['language', 'Language', 'English']
];
const LANG_LABEL = { en: 'English', pl: 'Polski', de: 'Deutsch', cs: 'Čeština', sk: 'Slovenčina', it: 'Italiano', es: 'Español', fr: 'Français', nb: 'Norsk', hu: 'Magyar' };
const EMAIL = 'makeyourselfsupport@gmail.com';
// The Microsoft Store copy: Windows owns its start-up switch (Settings > Apps > Startup).
let storeCopy = false;
window.desktop?.isStore?.().then(v => { storeCopy = !!v; }).catch(() => {});
const WHY = `This app was born out of frustration.

The creator could stay disciplined for a month, sometimes two or even three — but sooner or later, everything would fall apart. Motivation faded, consistency broke, and getting back on track became harder every time.

The problem was simple: everything was scattered. One app for habits, another for statistics, another for planning, another for motivation. It was slow, chaotic, and required more energy to manage the system than to actually work on becoming better.

So this app was built — first and foremost — for personal use.

It was designed around real needs: discipline, simplicity, fast progress tracking, clear statistics, and the ability to see, in real time, how you evolve and change day by day.

Multiple tools were merged into one focused system — and then expanded even further. Everything lives in one place, without noise, without distractions. The app is fast, clean, and fully customizable to fit the individual.

If this app works for you, use it.

It will continue to evolve, improve, and grow alongside its users.
It exists for one reason: to help people become better — in reality, not just in theory.`;

let section = 'prefs';
// THE PHONE'S SHAPE. A screen with several groups (App Preferences, Account & Profile, Support)
// opens as a short list of their names, exactly like the phone's App Preferences screen; one click
// opens that group alone, "←" goes back to the list. Everything used to be laid out on one long
// page, which is what made Settings feel crowded. `open` = the group shown, per screen.
const open = {};
const LISTS = {
  prefs: [['theme', 'Theme & Appearance', 'Colour style, look, size'], ['notif', 'Notifications', 'What the app tells you, and when'],
    ['sound', 'Sound & Haptics', 'Clicks and the Focus sounds'], ['behavior', 'Behavior', 'Start-up, animations, swiping, the island'],
    ['blocking', 'Apps blocking', 'Shorts, Reels, games, programs'], ['panels', 'Side panels', 'Widgets beside the pages'], ['keys', 'Shortcuts', 'Change any key the app listens to'], ['lock', 'App lock', 'A password when the app starts'], ['faith', 'Faith', 'Bible · Optional. Off by default.'], ['connections', 'Connections', 'Garmin, Strava']],
  account: [['login', 'Log-in', 'Your account, and the sync with your phone'], ['privmode', 'Full Privacy Mode', 'Offline: nothing leaves this laptop'], ['gray', 'Black and White', 'The whole screen grey between two times · Pro'],
    ['plan', 'Subscription & Billing', 'Free or Pro'], ['backup', 'Data & Backup', 'Snapshots, backup files, restore']],
  support: [['help', 'Help Center', 'Getting Started and the shortcuts'], ['bug', 'Report a bug', ''], ['feature', 'Feature Request', ''],
    ['contact', 'Contact', ''], ['privacy', 'Privacy Policy', '']]
};
let rerender = null;
onUser(() => rerender && rerender());
onSyncStatus(st => {
  const n = document.getElementById('sync-state');
  if (n) n.outerHTML = syncLine(st);
});

// ---------- Small builders ----------
const toggle = (key, title, sub = '', test = '') => {
  const on = getState().prefs[key];
  return `<div class="set-row"><button class="set-hit press" data-toggle="${key}"><div><div class="set-title">${esc(title)}</div>${sub ? `<div class="set-sub">${esc(sub)}</div>` : ''}</div></button>
    ${test ? `<button class="textbtn set-test" data-test="${test}" title="Send yourself this notification now">TEST</button>` : ''}
    <button class="switch ${on ? 'on' : ''}" data-toggle="${key}" aria-label="${esc(title)}"></button></div>`;
};
const group = (id, title, body) => `<section class="set-group" id="sg-${id}" data-rise><h3>${esc(title)}</h3>${body}</section>`;
const link = (act, title, sub = '', val = '›', cls = '') => `<button class="set-row set-link press ${cls}" data-act="${act}"><div><div class="set-title">${esc(title)}</div>${sub ? `<div class="set-sub">${esc(sub)}</div>` : ''}</div><span class="set-val">${esc(val)}</span></button>`;

function profileCircle(s) {
  const p = s.profile || {};
  const media = p.mediaUri
    ? (p.mediaIsVideo ? `<video src="${esc(p.mediaUri)}" autoplay loop muted playsinline></video>` : `<img src="${esc(p.mediaUri)}" alt="">`)
    : "<span>Photo?<br>Video?</span>";
  return `<button class="profile-circle press${p.mediaUri ? " has-media" : ""}" data-act="profile" data-src="${esc(p.mediaUri || "")}" title="Profile photo or video">${media}</button>`;
}

/**
 * THE CIRCLE IS NOT PART OF THE PAGE. Every screen change rebuilds the page, and the circle used to
 * be rebuilt with it: its <video> loaded the file again (a 4K phone video takes a moment - a white
 * circle meanwhile) and it rose in with the header, blurred, as if new. Now the header only holds an
 * empty .profile-slot, and ONE circle - made once, kept for as long as its media stays the same - is
 * laid over that slot inside .set-detail (so it scrolls with it), outside every [data-rise].
 */
let keptCircle = null, slotWatch = null;
function keepCircle(el) {
  const detail = el.querySelector(".set-detail"), slot = detail?.querySelector(".profile-slot");
  slotWatch?.disconnect(); slotWatch = null;
  if (!slot) { keptCircle?.remove(); return; }
  const s = getState(), src = s.profile?.mediaUri || "";
  // A kept <video> that lost its picture (a phone's 4K HEVC after sleep or a GPU reset: an empty
  // circle on every screen after it, 2026-10-26) is not kept - it is made again.
  const dead = v => !!v && (v.error || v.networkState === 3 || (v.readyState < 2 && Date.now() - (+v.dataset.born || 0) > 3000));
  if (!keptCircle || keptCircle.dataset.src !== src || dead(keptCircle.querySelector("video"))) {
    keptCircle?.remove();
    const t = document.createElement("div"); t.innerHTML = profileCircle(s);
    keptCircle = t.firstElementChild;
    keptCircle.classList.add("floating");
    const v = keptCircle.querySelector("video");
    if (v) v.dataset.born = Date.now();
  }
  detail.appendChild(keptCircle);
  const place = () => { keptCircle.style.top = slot.offsetTop + "px"; keptCircle.style.left = slot.offsetLeft + "px"; };
  place();
  slotWatch = new ResizeObserver(place); slotWatch.observe(detail);
  const v = keptCircle.querySelector("video");
  if (v) {
    v.play().catch(() => {});
    // still nothing a moment later: load it again
    const at = v.currentTime;
    setTimeout(() => { if (v.isConnected && v.currentTime === at && v.readyState < 2) { v.load(); v.play().catch(() => {}); } }, 1500);
  }
}

function header(s, title) {
  const name = (s.prefs.name || "").trim() || "username";
  return `<div class="set-head" data-rise><div><h2>${esc(title)}</h2><button class="set-of press" data-act="rename" title="Change your name">of ${esc(name)}</button></div><div class="profile-slot" aria-hidden="true"></div></div>`;
}

// ---------- The four screens ----------
function whyHtml() {
  return `<div class="set-head" data-rise><div><h2>The Story Behind the App</h2></div></div>
    <div class="why" data-rise>${WHY.split('\n\n').map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>`;
}

function syncLine(st) {
  if (privacyMode()) return `<span class="sync-state off" id="sync-state"><i></i>Sync off - Full Privacy Mode</span>`;
  const t = st.state === 'syncing' ? 'Syncing…' : st.state === 'error' ? `Not synced - ${st.error}` : st.state === 'ok' ? `Synced${st.lastAt ? ' ' + fmtDate(st.lastAt).split(' - ')[1] : ''}` : 'Connecting…';
  return `<span class="sync-state ${st.state}" id="sync-state"><i></i>${esc(t)}</span>`;
}

function loginHtml(s) {
  const u = cloudUser();
  if (!u) return `<div class="sync-card">
      <div class="set-title">Not logged in</div>
      <div class="set-sub">Sign in with the same Google account as on your phone. From then on the laptop and the phone share tasks, habits, your journal, ideas, books, focus time and saved quotes - both ways, as you use them.</div>
      <div class="row"><button class="btn solid" data-act="signin">Sign in with Google</button></div>
      <div class="set-sub">No password to remember. Two clicks.</div>
      <div class="set-sub" id="signin-note"></div>
      <div class="eyebrow sub" style="margin-top:14px">OR WITH EMAIL</div>
      <div class="auth-form"><input class="field" id="auth-email" type="email" placeholder="Email?" autocomplete="email"><input class="field" id="auth-pass" type="password" placeholder="Password?" autocomplete="current-password">
        <div class="row"><button class="btn" data-act="email-login">Log in</button><button class="btn ghost" data-act="email-signup">Create account</button><button class="textbtn" data-act="email-reset">Forgot password?</button></div>
        <div class="set-sub" id="auth-note"></div></div>
      <div class="set-sub">Your data stays yours. Logging in only syncs it — nothing is shared.</div></div>`;
  return `<div class="sync-card">
      <div class="set-title">${esc(u.email || 'Signed in')}</div>
      ${syncLine(syncStatus())}
      <div class="sync-list">Syncing with your phone: tasks and habits, habit check-offs, journal text, ideas, books, Midas, Spartan, focus sessions, saved quotes and your Success Chart history. Photos, voice and video notes stay on the device that recorded them.</div>
      <div class="set-sub">${signInMethod() === 'password' ? 'Signed in with an email address and password.' : 'Signed in with Google.'}</div>
      <div class="row"><button class="btn" data-act="sync-now">Sync now</button>${signInMethod() === 'password' ? '<button class="btn ghost" data-act="change-pw">Change password</button>' : ''}<button class="btn ghost" data-act="signout">Sign out</button></div>
      <div class="set-row"><button class="set-hit press" data-act="offers"><div><div class="set-title">Offers by e-mail</div><div class="set-sub">Discounts and news. Your address is never shared.</div></div></button>
        <button class="switch" id="offers-switch" data-act="offers" aria-label="Offers by e-mail"></button></div>
      <button class="textbtn danger-text" data-act="erase-account">Delete all data, keep the account</button>
      <button class="textbtn danger-text" data-act="delete-account">Delete account</button></div>`;
}

/**
 * FULL PRIVACY MODE: everything stays on this laptop. No sync, no backup or media in the cloud, no
 * cloud dictation, no Evolve cloud, so nothing is uploaded and nothing is scanned (cloud.js
 * syncUser). The account and the plan stay; what is already in the cloud stays until deleted.
 */
/** The INFO sheet of Full Privacy Mode - the phone's AccountProfileActivity.PRIVACY_MODE_INFO says the same. */
const PRIVACY_INFO = [
  'Nothing is uploaded to the Make Yourself cloud. Photos, videos and voice notes you add are not copied to our storage.',
  'No sync: your laptop and phone stop sharing changes, because nothing goes through the cloud.',
  'No cloud backup and no cloud dictation.',
  'Nothing is stored or checked on our side - we have no copy and no access.',
  'What you keep here is your own responsibility. We are not responsible for it. It still has to be legal.',
  'Back up yourself: Data & Backup › Save a backup file. Lose the laptop and the data is gone.',
  'Files you add are copied into the app’s own folder, so deleting the original does not remove them here.',
  'What was already in the cloud stays until you delete it (Delete all data, keep the account).',
  'Turning the mode off syncs your text and lists again. Photos, videos and voice notes added while it was on stay on this laptop for good - they are never uploaded, not even later.',
  'Pro keeps working.'
];
function privacyInfoSheet() {
  openSheet((el, close) => {
    el.innerHTML = `<h2>Full Privacy Mode</h2>
      <p class="muted" style="margin:0 0 10px">Everything stays on this laptop: tasks, journal, photos, videos, voice notes, ideas, books, money, training, Evolve, your profile and settings.</p>
      <ul class="muted" style="margin:0;padding-left:18px;line-height:1.5">${PRIVACY_INFO.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      <div class="actions"><button class="btn solid">OK</button></div>`;
    el.querySelector('.actions button').onclick = () => close();
  }, { width: 560 });
}

function privacyModeHtml(s) {
  const on = !!s.prefs.privacyMode;
  return `<div class="set-row"><button class="set-hit press" data-act="privacy-mode"><div><div class="set-title">Full Privacy Mode</div>
      <div class="set-sub">${on ? 'On. Everything you write, record and save stays on this laptop.' : 'Off. Signed in, your data syncs through the cloud.'}</div></div></button>
      <button class="textbtn set-test" data-act="privacy-info" title="How Full Privacy Mode works">INFO</button>
      <button class="switch ${on ? 'on' : ''}" data-act="privacy-mode" aria-label="Full Privacy Mode"></button></div>
    <div class="set-sub" style="margin:10px 0">Completely offline for your data: tasks, journal, photos, voice and video notes, ideas, books, money, training, Evolve and your profile are kept only on this laptop. Nothing is sent to our servers, so nothing is stored or checked there - and what you keep on this laptop is your own responsibility.</div>
    <div class="set-sub" style="margin:0 0 10px">While it is on: no sync with your phone, no cloud backup, no cloud dictation. Pro still works. Back up with "Save a backup file" in Data & Backup - lose this laptop and the data goes with it.</div>
    ${cloudUser() ? link('erase-account', 'Delete what is already in the cloud', 'What this account synced before stays in the cloud until you delete it. The account and your plan stay.', '', 'danger') : ''}`;
}

/** The plan this account is on - the same answer the phone gives (pro.js explains where it comes from). */
function planHtml() {
  const pl = proPlan();
  const signedIn = !!cloudUser();
  const from = { play: 'Google Play subscription', trial: 'Free trial', tester: 'Tester access' }[pl.source] || '';
  const detail = pl.pro
    ? [from + (pl.plan ? ` - ${pl.plan}` : ''), pl.source === 'trial' && pl.until ? `ends ${fmtDate(pl.until).split(' - ')[0]}` : ''].filter(Boolean).join(', ') + '. Everything is unlocked on this laptop too.'
    : signedIn
      ? `${FREE_LINE} Pro is bought in the phone app (Settings → Subscription) and unlocks here by itself on this Google account.`
      : 'Not signed in. Pro lives on your Google account: sign in above with the same account as on your phone and this laptop follows your plan.';
  return `<div class="set-row static plan-row"><div><div class="set-title">Current Plan - ${pl.pro ? (pl.tier === 'max' ? 'Max' : 'Pro') : 'Free'}</div>
      <div class="set-sub">${esc(detail)}</div></div><span class="plan-chip ${pl.pro ? 'on' : ''}">${pl.pro ? 'PRO' : 'FREE'}</span></div>
    ${link('plans', pl.pro ? 'Subscription' : 'See plans and pricing', pl.pro ? 'Your plan, restore, and what Pro covers.' : 'What Pro adds, and what it costs. Bought in the phone app.')}
    ${link('manage-sub', 'Cancel subscription', 'Opens your Google Play subscriptions.', '↗')}
    ${link('billing', 'Billing history', 'Every charge and every plan change, in one place.')}`;
}

function accountHtml(s) {
  const p = s.prefs;
  const last = p.lastSnapshotAt;
  const modes = [['auto', 'Automatic  ·  recommended', 'One snapshot a day on this laptop. The last 14 days are kept.'],
    ['manual', 'Manual only', 'Nothing is saved until you press the button yourself.'],
    ['off', 'Off', 'Nothing is copied. Lose this laptop and the streak goes with it.']];
  return header(s, 'Account & Profile') +
    group('login', 'Log-in', loginHtml(s)) +
    group('privmode', 'Full Privacy Mode', privacyModeHtml(s)) +
    // under Full Privacy, like the phone's Account & Profile
    group('gray', 'Black and White', grayHtml()) +
    group('plan', 'Subscription & Billing', planHtml()) +
    group('backup', 'Data & Backup', `
      <div class="backup-status"><span class="eyebrow">STATUS</span>
        <div class="set-title">${last ? 'Protected' : p.backupMode === 'off' ? 'Not protected' : 'No snapshot yet'}</div>
        <div class="set-sub">${last ? `Last snapshot ${fmtDate(last)}.` : 'Nothing has been copied yet.'}</div></div>
      <div class="eyebrow sub">HOW IT RUNS</div>
      ${modes.map(([k, t, d]) => `<button class="set-row set-radio press ${p.backupMode === k ? 'on' : ''}" data-mode="${k}"><span class="radio"></span><div><div class="set-title">${t}</div><div class="set-sub">${d}</div></div></button>`).join('')}
      <div class="eyebrow sub">ON THIS LAPTOP</div>
      ${link('snap', 'Save a snapshot on this laptop', 'One click, stays on this laptop.')}
      ${link('restore-snap', 'Go back to the snapshot', 'Replaces what is here with the last snapshot. It asks first.')}
      <div class="eyebrow sub">A FILE YOU KEEP</div>
      ${link('restore-cloud', 'Restore from the cloud', 'The latest backup your phone put in the cloud, on this account. It asks first.')}
      ${link('export', 'Save a backup file', 'Everything on this laptop in one file - copy it anywhere.')}
      ${link('restore-file', 'Restore from a backup file', 'A file saved by this laptop app. Replaces what is here - it asks first.')}
      ${link('import', 'Import from your phone', 'The backup file from the phone (Settings → Data & Backup → Save a backup file). Brings your journal text, books and Success Chart history.')}
      <div class="set-row static"><div><div class="set-title">Stored on this laptop</div><div class="set-sub" id="data-path">Only here, in your Windows user folder.</div></div></div>
      ${link('wipe', 'Delete all data on this laptop', 'Only this laptop. The cloud and your phone are not touched - with sync on, it all comes back.', '', 'danger')}
      ${link('erase-keep', 'Clear everything except tasks and the Focus of today', 'Journal, ideas, books, saved quotes, money, the Spartan log and Focus time from before today go - here, in the cloud and on your phone. Tasks, the Focus time of today, your name and the setup of this laptop stay.', '', 'danger')}
      ${cloudUser() ? link('erase-account', 'Delete all data, keep the account', 'The cloud and this laptop. The account and your plan stay.', '', 'danger') : ''}`);
}

/** The side panels: a small picture of the window - left column, the page, right column - with
 *  every panel where it will really sit, top to bottom. Drag one to the other side or above / below
 *  another, or use its arrows; ✕ takes it off, + (or dragging it in) puts it back. */
// ---------- Shortcuts ----------
// Help Center lists the keyboard groups from the live table, so a changed key shows its new keys.
const KEYED_GROUPS = ['Getting around', 'Focus', 'Anywhere in Windows'];
const keyHelpRows = () => [...new Set(keys.ACTIONS.map(a => a[1]))].map(g => `<div class="eyebrow sub">${esc(g.toUpperCase())}</div><div class="keys">${keys.ACTIONS.filter(a => a[1] === g).map(([id, , label]) => `<div>${esc(keys.caps(keys.keysFor(id)).join(' ') || 'Off')}</div><span>${esc(label)}</span>`).join('')}</div>`).join('') +
  '<div class="set-sub" style="margin:6px 0 10px">Change any of these in App Preferences › Shortcuts.</div>';
const kbds = accel => accel ? keys.caps(accel).map(k => `<span class="kbd">${esc(k)}</span>`).join('') : '<span class="muted small">Off</span>';
function keysHtml() {
  const groups = [...new Set(keys.ACTIONS.map(a => a[1]))];
  return `<div class="set-sub" style="margin-bottom:12px">Click the keys of any shortcut, then press the new ones. Esc cancels. Keys another shortcut or another program already uses are refused, so one press never does two things.</div>
    ${groups.map(g => `<div class="eyebrow sub">${esc(g.toUpperCase())}</div>${keys.ACTIONS.filter(a => a[1] === g).map(([id, , label, def]) => {
      const cur = keys.keysFor(id);
      return `<div class="set-row static key-row"><div><div class="set-title">${esc(label)}</div>${cur !== def ? `<div class="set-sub">Default: ${esc(keys.caps(def).join(' '))}</div>` : ''}</div>
        <div class="row nowrap"><button class="key-rec press" data-keyrec="${id}" title="Click, then press the new keys">${kbds(cur)}</button>
          ${cur ? `<button class="textbtn" data-keyoff="${id}" title="Switch this shortcut off">Off</button>` : ''}
          ${cur !== def ? `<button class="textbtn" data-keyreset="${id}">Reset</button>` : ''}</div></div>`;
    }).join('')}`).join('')}`;
}

/**
 * Click a shortcut's keys: it listens and shows what is held, live (Ctrl, then Ctrl Shift, ...),
 * and the first real key with them becomes the new shortcut.
 *
 * THE WIN KEY. Windows keeps most Win combinations for itself - Win+Q opens Search, Ctrl+Win+Q
 * opens Quick Assist - so those presses never reach the app: it used to sit there showing nothing
 * (2026-10-24, he pressed Ctrl+Win+Q and saw no sign of it). Now a Win press that brings no key,
 * or Windows taking the focus away mid-press, says so instead of staying silent.
 */
function recordKeys(btn, rerenderKeys) {
  const id = btn.dataset.keyrec;
  window.__recordingKeys = true;
  window.desktop?.pauseGlobalKeys?.(true);
  btn.classList.add('listening');
  const idle = '<span class="muted small">Press the new keys…</span>';
  btn.innerHTML = idle;
  let winSeen = false, finished = false;
  const WIN_NOTE = 'Windows keeps the Win key shortcuts for itself (Win+Q opens Search, Ctrl+Win+Q opens Quick Assist) - use Ctrl, Alt or Shift';
  const held = e => [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean).join('+');
  const done = () => {
    if (finished) return; finished = true;
    removeEventListener('keydown', onKey, true);
    removeEventListener('keyup', onUp, true);
    removeEventListener('pointerdown', onAway, true);
    removeEventListener('blur', onBlur);
    window.__recordingKeys = false;
    window.desktop?.pauseGlobalKeys?.(false);
    rerenderKeys();
  };
  const onAway = e => { if (!btn.contains(e.target)) done(); };
  // Windows took the press (a Win shortcut opened something) and the app lost the keyboard.
  const onBlur = () => { if (winSeen) toast(WIN_NOTE); done(); };
  const onUp = e => {
    e.preventDefault(); e.stopImmediatePropagation();
    const h = held(e);
    btn.innerHTML = h ? kbds(h) : idle;
    if (!h && winSeen) { toast(WIN_NOTE); winSeen = false; }     // Win came and went, no key arrived
  };
  const onKey = async e => {
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.code === 'Escape' && !held(e)) return done();
    if (e.metaKey || e.key === 'Meta' || e.key === 'OS') winSeen = true;
    const accel = keys.accelOf(e);
    if (!accel) { btn.innerHTML = kbds(held(e)) + '<span class="muted small">&nbsp;+ …</span>'; return; }   // modifiers so far: show them
    btn.innerHTML = kbds(accel);
    const why = keys.problemWith(id, accel);
    if (why) { toast(why); return done(); }
    removeEventListener('keydown', onKey, true);
    window.desktop?.pauseGlobalKeys?.(false);
    const ok = await keys.setKeys(id, accel);
    if (!ok) toast(`Another program already uses ${keys.caps(accel).join(' ')} - pick other keys`);
    else { play('tap'); toast(`${keys.caps(accel).join(' ')} - saved, it works now`); }
    done();
  };
  addEventListener('keydown', onKey, true);
  addEventListener('keyup', onUp, true);
  addEventListener('pointerdown', onAway, true);
  addEventListener('blur', onBlur);
}

function wireKeys(el, rerenderKeys) {
  el.querySelectorAll('[data-keyrec]').forEach(b => b.onclick = () => recordKeys(b, rerenderKeys));
  el.querySelectorAll('[data-keyoff]').forEach(b => b.onclick = async () => { await keys.setKeys(b.dataset.keyoff, ''); rerenderKeys(); });
  el.querySelectorAll('[data-keyreset]').forEach(b => b.onclick = async () => {
    const id = b.dataset.keyreset, def = keys.ACTIONS.find(a => a[0] === id)[3];
    const why = keys.problemWith(id, def);
    if (why) return toast(`Can't go back to ${keys.caps(def).join(' ')}: ${why}`);
    if (!(await keys.resetKeys(id))) toast(`Another program already uses ${keys.caps(def).join(' ')}`);
    rerenderKeys();
  });
}

function panelsHtml(p) {
  const place = placement(p);
  const info = id => PANELS.find(x => x[0] === id);
  const chip = (id, side, i, n) => `<div class="pl-chip" draggable="true" data-pl="${id}" data-side="${side}">
      <span class="pl-name">${esc(info(id)[1])}</span>
      <span class="pl-ctl"><button data-plmove="off" title="Take it off">✕</button></span></div>`;
  const col = side => `<div class="pl-col" data-drop="${side}"><div class="pl-colname">${side === 'left' ? 'LEFT' : 'RIGHT'}</div>
      ${place[side].length ? place[side].map((id, i) => chip(id, side, i, place[side].length)).join('') : '<div class="pl-empty">Drop a panel here</div>'}</div>`;
  const off = PANELS.filter(([id]) => !place.left.includes(id) && !place.right.includes(id));
  const count = place.left.length + place.right.length;
  return `<div class="set-sub" style="margin-bottom:12px">What fills the space beside the page. Press and hold a panel and drag it where you want it - left or right, above or below another. You can also do it right on the panels beside the page. One side can hold them all.</div>
    <div class="pl-win">${col('left')}<div class="pl-page"><span>PAGE</span></div>${col('right')}</div>
    <div class="pl-off">${off.length ? off.map(([id, t, d]) => `<button class="pl-add press" draggable="true" data-pl="${id}" data-side="" title="${esc(d)}"><span class="pp-n">+</span><span><b>${esc(t)}</b><i>${esc(d)}</i></span></button>`).join('') : '<span class="muted small">All four panels are on.</span>'}</div>
    ${count ? `<div class="set-note">${railsHidden()
      ? '<b>Hidden right now</b> - the window is too narrow for the page and the panels. Make the window wider, or press Ctrl − to make the app a size smaller.'
      : 'Shown when the window is wide enough for the page and the panels. Narrower, they step aside by themselves.'}</div>` : ''}`;
}

/** Move panel id to side ('left' | 'right') at index (end if null), or take it off (side null). */
function placePanel(id, side, index = null) {
  update(x => {
    const pl = placement(x.prefs);
    for (const k of ['left', 'right']) pl[k] = pl[k].filter(v => v !== id);
    if (side) {
      const list = pl[side];
      list.splice(index == null ? list.length : Math.max(0, Math.min(index, list.length)), 0, id);
    }
    setPlacement(x.prefs, pl);
  });
  play(side ? 'tap' : 'whoosh_back');
}

function wirePanels(el) {
  el.querySelectorAll('.pl-chip [data-plmove]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const c = b.closest('.pl-chip'), id = c.dataset.pl, side = c.dataset.side;
    const list = placement()[side], i = list.indexOf(id), m = b.dataset.plmove;
    if (m === 'off') return placePanel(id, null);
    if (m === 'up') return placePanel(id, side, i - 1);
    if (m === 'down') return placePanel(id, side, i + 1);
    placePanel(id, m, null);
  });
  el.querySelectorAll('.pl-add').forEach(b => b.onclick = () => {
    const pl = placement();
    placePanel(b.dataset.pl, pl.left.length <= pl.right.length ? 'left' : 'right');
  });
  // Drag and drop: the drop index comes from where the pointer is among the chips of that column.
  let dragging = null;
  el.querySelectorAll('[draggable][data-pl]').forEach(d => {
    d.ondragstart = e => { dragging = d.dataset.pl; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragging); d.classList.add('dragging'); };
    d.ondragend = () => { d.classList.remove('dragging'); el.querySelectorAll('.pl-col').forEach(c => c.classList.remove('over')); dragging = null; };
  });
  el.querySelectorAll('.pl-col').forEach(c => {
    c.ondragover = e => { if (!dragging) return; e.preventDefault(); c.classList.add('over'); };
    c.ondragleave = e => { if (!c.contains(e.relatedTarget)) c.classList.remove('over'); };
    c.ondrop = e => {
      e.preventDefault();
      c.classList.remove('over');
      const id = dragging || e.dataTransfer.getData('text/plain');
      if (!id) return;
      const chips = [...c.querySelectorAll('.pl-chip')].filter(x => x.dataset.pl !== id);
      const at = chips.findIndex(x => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
      placePanel(id, c.dataset.drop, at < 0 ? chips.length : at);
    };
  });
}

/** Your Style and White Black: the five colour switches (theme.js applyTones). Auto = the style's own. */
function tonesHtml(p) {
  const t = p.tones?.[p.colorStyle] || {};
  const row = ([k, title, sub]) => `<div class="set-row static"><div><div class="set-title">${title}</div><div class="set-sub">${sub}</div></div>
      <div class="chips nowrap">${[['auto', 'Auto'], ['white', 'White'], ['grey', 'Grey'], ['black', 'Black']].map(([v, l]) => `<button class="chip ${(t[k] || 'auto') === v ? 'on' : ''}" data-tone="${k}" data-v="${v}">${l}</button>`).join('')}</div></div>`;
  return `<div class="your-style"><div class="g-colours">COLOURS<span>Each one changes only what it names. Auto keeps this style's own colour.</span></div>
    ${[['head', 'Titles', 'The big name of every page and sheet.'],
      ['ink', 'Text', 'Words, numbers and icons.'],
      ['dim', 'Small text', 'The quiet labels, hints and dates.'],
      ['rim', 'Frames', 'The edges of tiles, cards and buttons.'],
      ['line', 'Lines', 'Hairlines and dividers.']].map(row).join('')}</div>`;
}

/** Liquid Glass: what is behind the glass - black, deep colour, or the user's own picture. */
function glassHtml(p) {
  const mode = p.glassBg || 'colour';
  const swatch = c => `linear-gradient(180deg, #000 0%, ${c[0]} 55%, ${c[1]} 100%)`;
  const hue = Number.isFinite(p.glassHue) ? p.glassHue : 222, sat = Number.isFinite(p.glassSat) ? p.glassSat : 45;
  const blur = Number.isFinite(p.glassBlur) ? p.glassBlur : GLASS_BLUR;
  const yours = glassColours({ glassPalette: 'custom', glassHue: hue, glassSat: sat });
  const WGB = [['auto', 'Auto'], ['white', 'White'], ['grey', 'Grey'], ['black', 'Black']];
  const chosen = k => ['white', 'grey', 'black'].includes(p[k]) ? p[k] : 'auto';
  const chips = (key, cur, list) => `<div class="chips nowrap">${list.map(([v, l]) => `<button class="chip ${cur === v ? 'on' : ''}" data-glass="${key}" data-v="${v}">${l}</button>`).join('')}</div>`;
  return `<div class="your-style">
      <div class="set-row static"><div><div class="set-title">Behind the glass</div><div class="set-sub">${mode === 'image' ? 'Your picture, softly out of focus.' : mode === 'black' ? 'Pure black.' : 'Slow rays of deep colour. They turn when you change the page.'}</div></div>
        ${chips('glassBg', mode, [['black', 'Black'], ['colour', 'Colour'], ['image', 'Picture']])}</div>
      <div class="set-row static"><div><div class="set-title">Same background on the phone</div><div class="set-sub">${p.glassSyncPicture === 'off' ? 'Off - this laptop keeps its own picture, blur and brightness.' : 'The picture, its blur and its brightness are the same on both.'}</div></div>
        ${chips('glassSyncPicture', p.glassSyncPicture === 'off' ? 'off' : 'on', [['on', 'On'], ['off', 'Off']])}</div>
      ${mode === 'colour' ? `<div class="glass-pal">${GLASS_PALETTES.map(g => `<button class="${(p.glassPalette || 'graphite') === g.id ? 'on' : ''}" data-glass-pal="${g.id}"><i style="background:${swatch(g.c)}"></i>${g.label}</button>`).join('')}
          <button class="${p.glassPalette === 'custom' ? 'on' : ''}" data-glass-pal="custom"><i id="g-yours" style="background:${swatch(yours)}"></i>Yours</button></div>
        ${p.glassPalette === 'custom' ? `<div class="g-sliders">
          <label class="g-slider">COLOUR<input type="range" id="g-hue" min="0" max="359" value="${hue}" style="--track:linear-gradient(90deg,hsl(0 50% 42%),hsl(60 50% 42%),hsl(120 50% 42%),hsl(180 50% 42%),hsl(240 50% 42%),hsl(300 50% 42%),hsl(360 50% 42%))"><output></output></label>
          <label class="g-slider">DEPTH<input type="range" id="g-sat" min="0" max="55" value="${sat}"><output></output></label>
        </div>` : ''}` : ''}
      ${mode === 'image' ? `<div class="row"><button class="btn" data-act="glass-image">${p.glassImage ? 'Change picture' : 'Choose a picture'}</button></div>
        ${p.glassImage ? `<div class="g-sliders"><label class="g-slider">BLUR<input type="range" id="g-blur" min="0" max="40" value="${blur}"><output>${blur} px</output></label></div>
          <div class="row"><button class="textbtn" data-act="glass-blur-reset">Reset to default (${GLASS_BLUR} px)</button></div>` : ''}` : ''}
      ${mode !== 'black' ? toggle('glassMotion', 'Moving light', 'The background moves, slowly. Off keeps it still.') : ''}
      ${mode === 'image' && p.glassImage ? `<div class="set-row static"><div><div class="set-title">Picture</div><div class="set-sub">${p.glassShade === 'bright' ? 'Washed light - made for black text.' : p.glassShade === 'natural' ? 'As it is.' : 'Dimmed - made for white text.'}</div></div>
        ${chips('glassShade', ['natural', 'bright'].includes(p.glassShade) ? p.glassShade : 'dim', [['dim', 'Dimmed'], ['natural', 'Natural'], ['bright', 'Bright']])}</div>` : ''}
      <div class="g-colours">COLOURS<span>Each one changes only what it names. Auto picks for you: white, or black on a Bright picture.</span></div>
      ${[['glassHead', 'Titles', 'The big name of every page and sheet.'],
        ['glassInk', 'Text', 'Words, numbers and icons.'],
        ['glassDim', 'Small text', 'The quiet labels, hints and dates.'],
        ['glassRim', 'Frames', 'The edges of tiles, cards and buttons.'],
        ['glassLine', 'Lines', 'Hairlines and dividers.']].map(([k, t, sub]) => `<div class="set-row static"><div><div class="set-title">${t}</div><div class="set-sub">${sub}</div></div>
        ${chips(k, chosen(k), WGB)}</div>`).join('')}
      <div class="set-row static"><div><div class="set-title">Tiles and cards</div><div class="set-sub">${p.glassTiles === 'glass' ? 'Panes of glass that bend what is behind them.' : 'Clear - you see straight through them.'}</div></div>
        ${chips('glassTiles', p.glassTiles === 'glass' ? 'glass' : 'clear', [['clear', 'Clear'], ['glass', 'Glass']])}</div>
      <div class="set-row static"><div><div class="set-title">Bottom bar</div><div class="set-sub">${p.glassNav === 'glass' ? 'A pane of glass of its own.' : 'Part of the page - no line, no pane.'}</div></div>
        ${chips('glassNav', p.glassNav === 'glass' ? 'glass' : 'blend', [['blend', 'Blend in'], ['glass', 'Glass']])}</div>
    </div>`;
}

function prefsHtml(s) {
  const p = s.prefs;
  const zoom = Math.round((p.zoom || window.__zoom || 1) * 100);
  const locked = !!s.lock?.hash;
  return header(s, 'App Preferences') +
    group('theme', 'Theme & Appearance', `
      <div class="styles">${STYLES.map(st => {
        const bg = st.id === 'custom' ? (p.customColor || '#C97777') : st.bg;
        return `<button class="style-swatch ${p.colorStyle === st.id ? 'on' : ''}" data-style="${st.id}"><span class="sw" style="background:${bg}"><i style="background:${st.ink || (isLight(bg) ? '#0a0a0a' : '#fff')}"></i></span><span>${st.label}${st.id === 'custom' ? '?' : ''}</span></button>`;
      }).join('')}</div>
      ${p.colorStyle === 'custom' ? `<div class="your-style">
        <div class="set-sub">(You change to what you want)</div>
        <div class="presets">${PRESETS.map(c => `<button class="preset ${c.toLowerCase() === (p.customColor || '').toLowerCase() ? 'on' : ''}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div>
        <div class="row"><label class="picker press" title="Any colour"><input type="color" id="color-pick" value="${esc(p.customColor || '#C97777')}"><span>Pick any colour</span></label>
          <input class="field hex" id="color-hex" value="${esc(p.customColor || '')}" maxlength="7" spellcheck="false"></div>
      </div>` : ''}
${p.colorStyle === 'glass' ? glassHtml(p) : ''}${TONE_STYLES.includes(p.colorStyle) ? tonesHtml(p) : ''}
      <div class="set-row static"><div><div class="set-title">Look</div><div class="set-sub">${p.look === 'pro' && isPro()
        ? 'Pro - an instrument panel: black and hairlines, tighter corners, two text weights.'
        : 'Default - the rounded, softer shapes the app ships with.'}</div></div>
        <div class="chips nowrap">${[['default', 'Default'], ['pro', 'Pro']].map(([v, l]) => `<button class="chip ${(p.look || 'default') === v && (v !== 'pro' || isPro()) ? 'on' : ''}" data-look="${v}">${l}${v === 'pro' ? '<span class="pro-lock">PRO</span>' : ''}</button>`).join('')}</div></div>
      <div class="set-row static"><div><div class="set-title">Size</div><div class="set-sub">Ctrl + and Ctrl − anywhere, Ctrl 0 to reset.</div></div>
        <div class="zoom"><button class="btn ghost" data-zoom="-1">−</button><span>${zoom}%</span><button class="btn ghost" data-zoom="1">+</button></div></div>`) +
    group('panels', 'Side panels', panelsHtml(p)) +
    group('keys', 'Shortcuts', keysHtml()) +
    group('notif', 'Notifications', `
      ${toggle('notifications', 'Notifications', p.notifications === false ? 'Off - the app sends nothing. TEST still works.' : 'On - each kind below can still be switched off by itself.')}
      <div class="set-row static"><div><div class="set-title">Silent hours</div><div class="set-sub">No notifications between these hours.</div></div>
        <div class="row"><span class="muted">from</span><input class="hm-box" id="silent-from" inputmode="numeric" maxlength="5" placeholder="23:00" value="${esc(p.silentFrom)}"><span class="muted">to</span><input class="hm-box" id="silent-to" inputmode="numeric" maxlength="5" placeholder="07:00" value="${esc(p.silentTo)}"></div></div>
      ${toggle('notifSummary', 'Daily summary of time invested', 'At 21:30, how long you focused today.', 'summary')}
      ${toggle('notifStreak', 'Streak Reminder', 'At 20:00, if today is not at 100% yet.', 'streak')}
      ${toggle('reminders', 'Task Deadline Alerts', 'At the reminder time you set on a task.', 'deadline')}
      ${toggle('notifMissed', 'Missed Task Alert', 'At 22:30, if tasks are still open.', 'missed')}
      ${toggle('notifPostponed', 'Postponed Task Alert', 'At 9:00, for a task left from an earlier day.', 'postponed')}
      <div class="set-note">Press TEST beside a line to send yourself that notification now.</div>`) +
    group('sound', 'Sound & Haptics', `
      ${toggle('sounds', 'Sounds', 'The same small clicks and swishes as the phone.')}
      ${toggle('focusStartSound', 'Focus Start Sound', 'When you press RUN.')}
      ${toggle('focusEndSound', 'Focus End Sound', 'When you finish a session with RESET.')}`) +
    group('behavior', 'Behavior', `
      ${toggle('autoOpenLastPage', 'Auto open last page', 'Start where you left off instead of the Dashboard.')}
      ${toggle('animations', 'Animations', 'Pages rise in, numbers count up, buttons punch back.')}
      ${toggle('cursorEffects', 'Cursor effects', 'A ring that follows the mouse, buttons that lean toward it, light on cards.')}
      <div class="set-row static"><div><div class="set-title">Touchpad sweep</div><div class="set-sub">How far two fingers travel to cross every page. The pad is cut into one sector per page - on the Aurelius…Spartan switch, one per tab.</div></div>
        <div class="chips">${[[600, 'Short'], [900, 'Medium'], [1300, 'Long']].map(([v, l]) => `<button class="chip ${(p.swipeSpan || 900) === v ? 'on' : ''}" data-sweep="${v}">${l}</button>`).join('')}</div></div>
      ${toggle('swipeClassic', 'Reverse swipe direction', 'Pages move against your fingers instead of with them.')}
      ${toggle('navHover', 'Open pages on hover', 'Rest the pointer on any page name and it opens, no click: the bottom bar, the five Discipline pages, Spartan and Socrates tabs, Settings sections, quote filters.')}
      ${toggle('dailyIntro', 'Daily intro', 'The logo becomes the turning shape, once, the first time you open the app each day. Click the logo in the top corner to see it again.')}
      ${toggle('welcomeScreen', 'Welcome screen 2', 'The motivational line with your name, shown before the app opens.')}
      <button class="set-row set-link press" data-act="variant"><div><div class="set-title">Streak messages</div><div class="set-sub">Written for a ${p.streakVariant === 'woman' ? 'woman' : 'man'}.</div></div><span class="set-val">${p.streakVariant === 'woman' ? 'Woman' : 'Man'}</span></button>
      ${storeCopy
        ? `<button class="set-row set-link press" data-act="startup-apps"><div><div class="set-title">Start with Windows</div><div class="set-sub">Windows keeps this switch: Settings › Apps › Startup. Click to open it.</div></div><span class="set-val">Open ›</span></button>`
        : toggle('startWithWindows', 'Start with Windows', 'Opens quietly in the tray when you log in.')}
      ${toggle('island', 'The island', 'A pill at the top of the screen, over every program. Control+Q brings it out from anywhere (Control+Q or Esc puts it away). Opened that way - or clicked - its letters work in every program: F starts Focus, T tasks, I ideas, V voice note, D dictate. Left alone it hides after a few seconds.')}
      ${toggle('islandEdge', 'Island from the screen edge', 'Rest the pointer on the edge where the island lives and it comes out. A pointer only passing by - on its way to a browser tab - does not wake it. Off: only Control+Q brings it out.')}
      ${toggle('closeToTray', 'Keep running when closed', 'The X hides the window; reminders and Focus keep going. Quit from the tray icon.')}
      <div class="set-row static"><div><div class="set-title">Quick note</div><div class="set-sub">Anywhere in Windows - opens a new Daedalus page. Change the keys in Shortcuts.</div></div><div>${kbds(keys.keysFor('quickNote'))}</div></div>`) +
    group('lock', 'App lock', `
      <div class="set-row"><button class="set-hit press" data-act="lock-toggle"><div><div class="set-title">App lock</div><div class="set-sub">${locked ? 'On - the app asks for your password every time it starts.' : 'Off - anyone who opens this laptop can open the app.'}</div></div></button>
        <button class="switch ${locked ? 'on' : ''}" data-act="lock-toggle" aria-label="App lock"></button></div>
      ${locked ? link('set-password', 'Change password', 'You get a new recovery code with it.') : ''}
      <div class="set-note">Setting a password also gives you a recovery code - your way back in if you forget it.</div>`) +
    group('blocking', 'Apps blocking', blockingHtml()) +
    faithGroup(s) +
    connectionsGroup(s);
}

/** Pro: between two times the whole laptop (Windows colour filter) and the phone lose their colour. */
function grayHtml() {
  const g = getState().prefs.grayscale || {};
  return `<div class="set-row"><button class="set-hit press" data-gray-toggle><div><div class="set-title">Black and white hours${isPro() ? '' : ' · PRO'}</div>
      <div class="set-sub">${g.on ? `Every day ${esc(g.from || '06:55')} - ${esc(g.to || '22:00')} the whole laptop and your phone turn grey. Colour pulls you in; grey lets you go.` : 'Off. Turn it on to take the colour out of the whole laptop and phone for part of the day.'}</div></div></button>
      <button class="switch ${g.on ? 'on' : ''}" data-gray-toggle aria-label="Black and white hours"></button></div>
    <div class="set-row static"><div><div class="set-title">When</div><div class="set-sub">Same hours on the phone.</div></div><div class="row"><button class="chip" data-grayt="from">${esc(g.from || '06:55')}</button><span class="muted">-</span><button class="chip" data-grayt="to">${esc(g.to || '22:00')}</button></div></div>`;
}

/** The phone's Apps blocking, for this laptop: what is closed, and when. */
function blockingHtml() {
  const b = blocking();
  const seg = (key, opts) => `<div class="chips nowrap">${opts.map(([v, l]) => `<button class="chip ${String(b[key]) === String(v) ? 'on' : ''}" data-bl="${key}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const row = (title, sub, control) => `<div class="set-row static"><div><div class="set-title">${esc(title)}</div><div class="set-sub">${esc(sub)}</div></div>${control}</div>`;
  const onOff = key => seg(key, [[false, 'Off'], [true, 'Block']]);
  const toggle = `<div class="set-row"><button class="set-hit press" data-bl-toggle><div><div class="set-title">${b.enabled ? 'Enforcement: on' : 'Enforcement: off'}</div>
      <div class="set-sub">${b.enabled ? 'A blocked program is closed the moment it opens; a blocked site closes its browser tab.' : 'Nothing below is being blocked. Turn it on to start.'}</div></div></button>
      <button class="switch ${b.enabled ? 'on' : ''}" data-bl-toggle aria-label="Apps blocking"></button></div>`;
  const ytSub = 'Shorts only sends a Shorts page back where it came from (read from the address bar); Whole site closes any YouTube tab.';
  // Free, like the phone since 2026-10-28: YouTube Shorts is the one free block; the rest is shown
  // with where it is unlocked.
  if (!isPro()) return `${toggle}
    ${row('YouTube', 'Shorts only is free: a Shorts page is sent back, the rest of YouTube keeps working.', `<div class="chips nowrap"><button class="chip ${b.youtube === 'off' ? 'on' : ''}" data-bl="youtube" data-v="off">Off</button><button class="chip ${b.youtube !== 'off' ? 'on' : ''}" data-bl="youtube" data-v="shorts">Shorts only</button><button class="chip" data-act="plans">Whole site · PRO</button></div>`)}
    <div class="set-row static"><div><div class="set-title">Reels, TikTok, games, 18+, programs and words</div>
      <div class="set-sub">Part of Pro, with whole-site YouTube.</div></div><span class="plan-chip">PRO</span></div>
    <div class="row" style="margin-top:8px"><button class="btn solid" data-act="plans">See what Pro adds</button></div>`;
  return `${toggle}
    ${row('When', b.from && b.to ? `Every day ${b.from} - ${b.to}` : 'All day', `<div class="row"><input type="time" class="field" data-blt="from" value="${esc(b.from)}" style="width:120px;height:36px"><span class="muted">-</span><input type="time" class="field" data-blt="to" value="${esc(b.to)}" style="width:120px;height:36px"></div>`)}
    ${row('YouTube', ytSub, seg('youtube', [['off', 'Off'], ['shorts', 'Shorts only'], ['whole', 'Whole site']]))}
    ${row('Instagram', 'Reels only closes a Reels tab; Whole site closes Instagram.', seg('instagram', [['off', 'Off'], ['reels', 'Reels only'], ['whole', 'Whole site']]))}
    ${row('Facebook', 'Reels only closes a Reels tab; Whole site closes Facebook.', seg('facebook', [['off', 'Off'], ['reels', 'Reels only'], ['whole', 'Whole site']]))}
    ${row('TikTok', 'Any TikTok tab.', onOff('tiktok'))}
    ${row('Games', 'Steam, Epic, Battle.net, Riot, EA, Ubisoft, GOG launchers and the games they start.', onOff('games'))}
    ${row('18+ Content', 'Adult sites, by their tab title.', onOff('adult'))}
    <div class="eyebrow sub">PROGRAMS</div>
    <div class="chips">${b.programs.map((p, i) => `<button class="chip on" data-blrm="programs" data-i="${i}" title="Stop blocking">${esc(p)} ✕</button>`).join('') || '<span class="muted small">None yet.</span>'}</div>
    <div class="row" style="margin-top:8px"><button class="btn" data-act="bl-pick">Choose programs to block…</button></div>
    <div class="eyebrow sub">WORDS IN A TAB'S TITLE</div>
    <div class="chips">${b.words.map((p, i) => `<button class="chip on" data-blrm="words" data-i="${i}" title="Stop blocking">${esc(p)} ✕</button>`).join('') || '<span class="muted small">None yet.</span>'}</div>
    <div class="row" style="margin-top:8px"><input class="field" id="bl-word" placeholder="e.g. reddit, twitch, netflix" style="max-width:320px"><button class="btn" data-act="bl-word">Add</button></div>
    <div class="set-note">Windows does not let one app look inside another app's page, so sites are recognised by the browser tab's title - the same way you would spot them. Blocking runs while the app is open or in the tray.</div>`;
}

function connectionsGroup(s) {
  const days = Object.keys(s.health || {}).filter(k => k.startsWith('h:')).sort();
  const origins = s.health?.origins?.list || [];
  const last = days.length ? days[days.length - 1].slice(2) : null;
  const pretty = last ? `${last.slice(6, 8)}.${last.slice(4, 6)}.${last.slice(0, 4)}` : '';
  const names = origins.map(o => o.name || o.label || o.pkg || o).filter(x => typeof x === 'string');
  return group('connections', 'Connections', `
      <div class="set-row static"><div><div class="set-title">${days.length ? 'Connected through your phone' : 'Nothing from a watch yet'}</div>
        <div class="set-sub">${days.length
          ? `${days.length} days of watch data on this laptop${pretty ? `, the newest from ${pretty}` : ''}${names.length ? ` - from ${esc(names.join(', '))}` : ''}. It shows on Spartan, in the watch lens.`
          : 'Your phone connects to Garmin (through Health Connect) and Strava. Once it has, the days come here by themselves when you are signed in with the same Google account.'}</div></div>
        <span class="plan-chip ${days.length ? 'on' : ''}">${days.length ? 'ON' : 'OFF'}</span></div>
      <div class="set-note">Connecting and disconnecting is done in the phone app: Settings → Connections. Windows has no Health Connect, so the laptop reads what the phone brought in - it never talks to Garmin or Strava itself.</div>`);
}

// Faith lives inside App Preferences, as on the phone (2026-12-03).
function faithGroup(s) {
  return group('faith', 'Faith', toggle('bible', 'Bible', s.prefs.bible ? 'On. The Bible is on your Books shelf.' : 'Off. Turn on to read the Bible in the app.') +
    `<p class="muted small" style="margin:14px 4px;max-width:560px">English text: public domain, from ebible.org. Your place and progress sync only between your own devices. Double-click a word to translate it (the word and its sentence are sent to Google Translate).</p>`);
}

function languageHtml(s) {
  return header(s, 'Language') +
    // Opened one language at a time, like the phone's OPEN_TAGS; the rest are still being read.
    group('lang', 'Language', [['en', 'English'], ['pl', 'Polski'], ['de', 'Deutsch'], ['cs', 'Čeština'], ['sk', 'Slovenčina'], ['it', 'Italiano'], ['es', 'Español'], ['fr', 'Français'], ['nb', 'Norsk'], ['hu', 'Magyar']].map(([c, n]) => `<button class="set-row set-radio press ${(s.prefs.language || 'en') === c ? 'on' : ''}" data-lang="${c}"><span class="radio"></span><div><div class="set-title no-i18n">${n}</div></div></button>`).join(''));
}

function supportHtml(s) {
  return header(s, 'Support') +
    group('help', 'Help Center', `${link('tour', 'Getting Started  ›', 'Every screen, every shortcut, in three minutes')}
      ${link('guides', 'Page guides  ›', 'Arrows on the real buttons, page by page, once more')}
      <div class="set-title" style="margin:14px 0 4px">Shortcuts</div><div class="set-sub" style="margin-bottom:10px">The moves the screen never mentions.</div>
      ${keyHelpRows()}${SHORTCUTS.filter(([g]) => !KEYED_GROUPS.includes(g)).map(([g, rows]) => `<div class="eyebrow sub">${esc(g.toUpperCase())}</div><div class="keys">${rows.map(([k, v]) => `<div>${esc(k)}</div><span>${esc(v)}</span>`).join('')}</div>`).join('')}`) +
    group('bug', 'Report a bug', `<div class="set-sub">Take a screenshot or record a short video of the issue and send it with a brief explanation to: ${EMAIL}</div>
      <div class="row gap"><button class="btn solid" data-act="copy-mail">Copy address</button></div>`) +
    group('feature', 'Feature Request', `<div class="set-sub">Describe the feature you want and send it with a short explanation to: ${EMAIL}</div>
      <div class="row gap"><button class="btn" data-act="copy-mail">Copy address</button></div>`) +
    group('contact', 'Contact', `<div class="set-title">${EMAIL}</div><div class="set-sub">Usually responds within 72 hours</div>
      <div class="row gap"><button class="btn" data-act="copy-mail">Copy address</button></div>`) +
    group('privacy', 'Privacy Policy', link('privacy', 'Read the Privacy Policy', 'What the app keeps, where, and how to get rid of it.') +
      link('terms', 'Terms & Refunds', 'Price, trial, cancelling and refunds.'));
}

// ---------- Actions ----------
function openUrl(u) { if (window.desktop?.openExternal) window.desktop.openExternal(u); else window.open(u); }

function mdToHtml(md) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
  const out = [];
  let list = false, para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  for (const line of md.split(/\r?\n/)) {
    const l = line.trim();
    if (/^[-*] /.test(l)) { flush(); if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(l.slice(2))}</li>`); continue; }
    if (list && l) { if (/^\S/.test(line) && !/^[-*] /.test(l)) { out.push('</ul>'); list = false; } else { out[out.length - 1] = out[out.length - 1].replace('</li>', ' ' + inline(l) + '</li>'); continue; } }
    if (!l) { flush(); if (list) { out.push('</ul>'); list = false; } continue; }
    if (/^---+$/.test(l)) { flush(); out.push('<hr>'); continue; }
    const h = l.match(/^(#{1,3}) (.*)$/);
    if (h) { flush(); out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); continue; }
    para.push(l);
  }
  flush();
  if (list) out.push('</ul>');
  return out.join('');
}

function privacySheet() {
  openSheet((el, close) => {
    el.innerHTML = `<div class="policy"><div class="policy-note"><b>On this laptop:</b> everything is kept in a file in your Windows user folder. Signed in, it syncs with your phone through the same account. The app also looks for its own updates on GitHub, sends the words of a picture search to Openverse, and sends a Pro dictation to our server to be turned into text. It has no analytics and no crash reporting. Section 8b of the policy below is about this app.</div>
      ${mdToHtml(STR.policy || 'The policy could not be loaded.')}</div>
      <div class="actions"><button class="btn solid">Close</button></div>`;
    el.querySelector('.actions button').onclick = () => close();
  }, { width: 820 });
}

async function passwordSheet() {
  const locked = !!getState().lock?.hash;
  const { chooseSecret, showRecoveryCode } = await import('../lockpage.js');
  const password = await chooseSecret({ title: locked ? 'New password' : 'Set a password', min: 6, body: 'At least 6 characters. It is asked every time the app starts.' });
  if (password == null) return;
  await showRecoveryCode(await setPassword(password));
}

async function removePassword() {
  const { hashSecret, normCode } = await import('../gate.js');
  const { askSecret } = await import('../lockpage.js');
  const l = getState().lock;
  const ok = await askSecret({
    eyebrow: 'APP LOCK', title: 'Turn the lock off', body: 'Type your current password.', primary: 'TURN OFF',
    link: 'Forgot password?',
    verify: async v => (await hashSecret(v, l.salt)) === l.hash
  });
  if (ok === 'link') {
    // FORGOT IT: Windows Hello (the laptop's own PIN / face / finger) when the laptop has it, else
    // the recovery code saved when the password was set. Either one removes the lock.
    if (await window.desktop?.helloAvailable?.()) {
      if (!(await window.desktop.helloVerify('Turn the Make Yourself lock off'))) return toast('Not verified - nothing changed');
    } else {
      if (!l.recoveryHash) return toast('No recovery code was saved with this password');
      const c = await askSecret({
        eyebrow: 'FORGOT PASSWORD', title: 'Recovery code', secret: false, placeholder: 'XXXX-XXXX-XXXX', primary: 'TURN OFF',
        body: 'The 12 characters you saved when you set the password. Dashes and capitals don\'t matter.',
        wrong: 'That code doesn\'t match',
        verify: async v => (await hashSecret(normCode(v), l.salt)) === l.recoveryHash
      });
      if (c !== true) return;
    }
  } else if (ok !== true) return;
  update(s => { s.lock = { hash: null, salt: null, recoveryHash: null }; });
  toast('App lock is off');
}

// ---------- Phone backup import ----------
// A backup from the phone is its own snapshot: preferences as { type, value } pairs plus Room
// tables. The journal and books sit inside discipline_prefs as JSON strings. Photos and
// recordings stay on the phone - their content:// addresses mean nothing on Windows.
function prefValue(prefs, key) {
  const v = prefs?.[key];
  return v && typeof v === 'object' && 'value' in v ? v.value : v;
}

function unwrap(payload) {
  if (payload && typeof payload.data === 'string') { try { return unwrap(JSON.parse(payload.data)); } catch (_) { /* fall through */ } }
  if (payload && payload.payload) return unwrap(payload.payload);
  return payload;
}

export function importPhoneBackup(text) {
  const payload = unwrap(JSON.parse(text));
  const prefs = payload?.preferences;
  const room = payload?.roomStats;
  if (!prefs && !room) throw new Error('This is not a Make Yourself backup.');
  const dp = prefs?.discipline_prefs || {};
  let messages = [], books = [], skippedMedia = 0;
  try { messages = JSON.parse(prefValue(dp, 'discipline_chat_messages_v1') || '[]'); } catch (_) { /* none */ }
  try { books = JSON.parse(prefValue(dp, 'books_v1') || '[]'); } catch (_) { /* none */ }
  const progress = Array.isArray(room?.progress) ? room.progress : [];
  const counts = { messages: 0, books: 0, days: 0 };
  const phoneName = prefValue(prefs?.profile_prefs || {}, 'display_name');

  update(s => {
    const haveMsg = new Set(s.messages.map(m => m.phoneId || m.id));
    for (const m of messages) {
      if (haveMsg.has(m.id)) continue;
      const media = m.mediaUri || (m.mediaGroup && m.mediaGroup.length);
      if (media && !m.text) { skippedMedia++; continue; }
      if (media) skippedMedia++;
      s.messages.push({ id: uid(), phoneId: m.id, text: m.text || m.audioTitle || '', createdAt: m.createdAt || Date.now(), isPinned: !!m.isPinned });
      counts.messages++;
    }
    s.messages.sort((a, b) => a.createdAt - b.createdAt);
    const haveBook = new Set(s.books.map(b => b.phoneId || b.id));
    for (const b of books) {
      if (haveBook.has(b.id)) continue;
      s.books.push({ id: uid(), phoneId: b.id, name: b.name || 'Untitled', author: '', imageUri: /^https:/.test(b.imageUri || '') ? b.imageUri : null,
        pagesRead: b.pagesRead | 0, timeInvestedMinutes: b.timeInvestedMinutes | 0, isRead: !!b.isRead, isFavorite: !!b.isFavorite, createdAt: b.createdAt || Date.now() });
      counts.books++;
    }
    const byDate = new Map(s.progress.map(p => [p.date, p]));
    for (const p of progress) {
      if (!p || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) continue;
      byDate.set(p.date, { date: p.date, tasksCompleted: p.tasksCompleted | 0, tasksTotal: p.tasksTotal | 0, successPercentage: +p.successPercentage || 0, extraTasksCompleted: p.extraTasksCompleted | 0 });
      counts.days++;
    }
    s.progress = [...byDate.values()];
    const first = s.progress.reduce((m, p) => Math.min(m, new Date(p.date).getTime()), s.createdAt);
    s.createdAt = Math.min(s.createdAt, first);
    if (!s.prefs.name && typeof phoneName === 'string') s.prefs.name = phoneName;
  });
  return { ...counts, skippedMedia };
}

/** Log in / Create account with email and password (LoginActivity.submitEmailLogin / submitSignUp). */
async function emailAuth(kind) {
  const note = document.getElementById('auth-note');
  const email = document.getElementById('auth-email')?.value.trim() || '';
  const pass = document.getElementById('auth-pass')?.value || '';
  const say = t => { if (note) note.textContent = t; };
  if (!email) return say('Enter your email address.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return say('That does not look like an email address.');
  if (pass.length < 6) return say('Passwords are at least 6 characters.');
  say('Working…');
  try {
    const u = kind === 'signup' ? await signUpWithEmail(email, pass) : await signInWithEmail(email, pass);
    toast(kind === 'signup' ? 'Registered successfully' : `Logged in as ${u.email}`);
    play('shimmer');
  } catch (e) { say(authMessage(e) || (kind === 'signup' ? 'Could not create the account.' : 'Could not log in.')); }
}

function shakeEl(el) { el?.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(0)' }], { duration: 280 }); }

function exportData() {
  const blob = new Blob([JSON.stringify(getState(), null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `make-yourself-laptop-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function pickText() {
  if (window.desktop) return (await window.desktop.pickFile([{ name: 'Backup', extensions: ['json'] }]))?.text;
  return new Promise(res => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.json';
    i.onchange = async () => res(i.files[0] ? await i.files[0].text() : null);
    i.click();
  });
}

function isLaptopBackup(o) { return o && typeof o === 'object' && o.prefs && Array.isArray(o.tasks) && Array.isArray(o.messages); }

const ACTIONS = {
  'startup-apps': () => window.desktop?.setAutostart(true),
  async signin() {
    const note = document.getElementById('signin-note');
    if (note) note.textContent = 'Your browser opened - finish signing in there, then come back.';
    try {
      const u = await signInWithGoogle();
      if (u) { toast(`Signed in as ${u.email}`); play('shimmer'); }
      else if (note) note.textContent = 'Sign-in was not finished.';
    } catch (e) {
      if (note) note.textContent = `Could not sign in: ${e.code || e.message}`;
    }
  },
  'privacy-info'() { privacyInfoSheet(); },
  async 'privacy-mode'() {
    const on = !getState().prefs.privacyMode;
    if (on && !(await confirmSheet('Turn on Full Privacy Mode?', 'Everything you write, record and save stays on this laptop only. The sync with your phone, cloud backups, cloud dictation and the Evolve cloud stop. Pro stays.\n\nNothing goes to our servers, so nothing is stored or checked there. What you keep on this laptop is your responsibility.\n\nNo copy in the cloud means: lose this laptop and the data is gone. Save a backup file now and then.', 'Turn on'))) return;
    if (!on && !(await confirmSheet('Turn off Full Privacy Mode?', 'Signed in, your text and lists sync with the cloud and your phone again. Photos, videos and voice notes added while the mode was on stay on this laptop - they are never uploaded.', 'Turn off'))) return;
    update(x => {
      x.prefs.privacyMode = on;
      // the stretches the mode was on: files made inside one never go to the cloud (cloud.js)
      const w = x.prefs.privacyWindows || (x.prefs.privacyWindows = []), now = Date.now();
      if (on) w.push([now, 0]); else if (w.length && !w[w.length - 1][1]) w[w.length - 1][1] = now;
    });
    toast(on ? 'Full Privacy Mode on - nothing leaves this laptop' : 'Full Privacy Mode off');
  },
  async offers() {
    const sw = document.getElementById("offers-switch");
    const on = !sw.classList.contains("on");
    sw.classList.toggle("on", on);
    try { await setOffersOptIn(on); } catch (e) { sw.classList.toggle("on", !on); toast("Could not save."); }
  },
  async signout() {
    if (!(await confirmSheet('Sign out?', 'Everything on this laptop stays exactly as it is - tasks, streaks, journal, all of it. It just stops syncing with your phone until you sign back in.', 'Sign out'))) return;
    await signOutCloud();
    toast('Signed out.');
  },
  'email-login'() { return emailAuth('login'); },
  'email-signup'() { return emailAuth('signup'); },
  async 'email-reset'() {
    const note = document.getElementById('auth-note');
    const email = document.getElementById('auth-email')?.value.trim();
    if (!email) { if (note) note.textContent = 'Type your email above first, then click this again.'; return; }
    try { await sendReset(email); if (note) note.textContent = `Reset link sent to ${email}.`; }
    catch (e) { if (note) note.textContent = authMessage(e) || 'Could not send the reset link.'; }
  },
  async 'change-pw'() {
    const email = cloudUser()?.email;
    if (!email) return;
    if (!(await confirmSheet('Change your password', `We will email a reset link to ${email}. Open it and choose a new password.`, 'Send the link'))) return;
    try { await sendReset(email); toast(`Link sent to ${email}.`); } catch (e) { toast(authMessage(e) || 'Could not send the link.'); }
  },
  async 'delete-account'() {
    // Two steps, and the second one is typed - the phone's "I am weak and loser".
    const PHRASE = 'I am weak and loser';
    const ok = await openSheet((el, close) => {
      el.innerHTML = `<h2>Delete Account?</h2><div class="muted" style="margin:-6px 0 10px">(You are just weak.)</div>
        <p class="muted">This removes your account and everything stored under it - backups, synced tasks, uploaded videos and voice notes - on every device.<br><br>What is on THIS laptop is not deleted. It simply stops being backed up anywhere.</p>
        <p>Type the phrase to confirm: <b>${PHRASE}</b></p>
        <input class="field" id="phrase" placeholder="Confirmation phrase" autofocus>
        <div class="actions"><button class="btn ghost" data-v="0">Keep it</button><button class="btn solid danger" data-v="1">Delete account</button></div>`;
      el.querySelector('[data-v="0"]').onclick = () => close(false);
      el.querySelector('[data-v="1"]').onclick = () => {
        if (el.querySelector('#phrase').value.trim().toLowerCase() !== PHRASE.toLowerCase()) { toast('Wrong phrase'); return shakeEl(el.querySelector('#phrase')); }
        close(true);
      };
    }, { width: 520 });
    if (!ok) return;
    toast('Working…');
    try { await deleteAccountEverywhere(); toast('Account deleted.'); }
    catch (e) { toast(String(e?.code || '').includes('requires-recent-login') ? authMessage(e) : e?.code ? authMessage(e) : 'Could not delete your cloud data, so your account was left in place. Check your connection and try again.'); }
  },
  async 'erase-keep'() {
    if (!(await confirmSheet('Clear everything except tasks and the Focus of today?', 'These go, on this laptop, in the cloud and on a phone signed in to this account: journal, ideas, books, saved quotes, money entries and goals, the Spartan log (plan, sessions, food, weight, sleep, water), and Focus sessions from before today.\n\nThese stay: tasks with their history, the Focus time of today, your name and photo, and how this laptop is set up.\n\nA copy of the data as it is now is kept on this laptop first.', 'Clear it'))) return;
    const n = eraseExceptTasksAndFocus();
    toast(n ? `Cleared ${n} items.` : 'There was nothing to clear.');
  },
  async 'erase-account'() {
    const email = cloudUser()?.email || 'this account';
    if (!(await confirmSheet('Delete all data?', `Everything in ${email} goes: in the cloud and on this laptop - tasks, streaks, statistics, journal, ideas, books, money, sport, photo and name. The account and your plan stay. A phone signed in to this account still holds its copy and will send it back - clear the app's data there too.`, 'Delete all data'))) return;
    toast('Working…');
    try { await eraseAccountData(); toast('All data deleted. The account is empty.'); }
    catch (e) { toast('Could not delete everything. Check your connection and try again.'); }
  },
  async rename() {
    const v = await promptSheet('Enter your name', { value: getState().prefs.name || '', placeholder: 'Type your name' });
    if (v !== null) update(x => { x.prefs.name = v.trim().slice(0, 40); });
  },
  'sync-now'() { requestSync(); toast('Syncing'); },
  async profile() {
    if (!window.desktop) return toast('Photos work in the installed app');
    const r = await window.desktop.pickMedia();
    if (r) update(s => { s.profile = { mediaUri: r.uri, mediaIsVideo: r.video }; });
  },
  variant() { update(x => { x.prefs.streakVariant = x.prefs.streakVariant === 'woman' ? 'man' : 'woman'; }); },
  async snap() { await snapshotNow(); play('shimmer'); toast('Snapshot saved on this laptop'); update(() => {}); },
  async 'restore-snap'() {
    const text = await latestSnapshot();
    if (!text) return toast('There is no snapshot yet');
    if (!(await confirmSheet('Go back to the snapshot?', 'Everything on this laptop is replaced with the last snapshot. Anything newer is lost.', 'Restore'))) return;
    replaceAll(JSON.parse(text)); toast('Restored');
  },
  export: exportData,
  async 'restore-file'() {
    const text = await pickText();
    if (!text) return;
    let o;
    try { o = JSON.parse(text); } catch (_) { return toast('That file could not be read.'); }
    if (!isLaptopBackup(o)) return toast(o && o.preferences ? 'That is a phone backup - use Import from your phone.' : 'That is not a Make Yourself laptop backup.');
    if (!(await confirmSheet('Restore this backup?', 'Everything on this laptop is replaced with the file.', 'Restore'))) return;
    replaceAll(o); toast('Restored');
  },
  async import() {
    const text = await pickText();
    if (!text) return;
    try {
      const r = importPhoneBackup(text);
      openSheet((sh, close) => {
        sh.innerHTML = `<h2>Imported</h2><p>${r.messages} journal entries, ${r.books} books and ${r.days} days of history.</p>
          ${r.skippedMedia ? `<p class="muted">${r.skippedMedia} photos, voice and video notes stayed on the phone - they are not in the backup file.</p>` : ''}
          <div class="actions"><button class="btn solid">Done</button></div>`;
        sh.querySelector('button').onclick = () => close();
      }, { width: 480 });
      play('shimmer');
    } catch (e) {
      toast(e.message && e.message.includes('Make Yourself') ? e.message : 'That file could not be read as a backup.');
    }
  },
  async wipe() {
    if (!(await confirmSheet('Delete everything on this laptop?', 'Tasks, journal, ideas, books, money and focus history on this laptop will be gone. Save a backup file first if you might want it back.', 'Delete everything'))) return;
    const keep = getState().prefs;
    update(x => {
      Object.assign(x, { tasks: [], completions: [], progress: [], messages: [], ideas: [], books: [], savedQuotes: [], extraOnePercent: {}, notified: {} });
      x.money = { currencyCode: x.money.currencyCode }; x.sport = { profile: x.sport.profile }; ensureMoney(x); ensureSport(x);
      x.focus.sessions = []; x.focus.running = null; x.dream = { title: '', deadline: null, imageUri: null };
      x.createdAt = Date.now(); x.prefs = keep;
    });
    await saveNow();
    toast('All data on this laptop deleted');
  },
  'set-password': passwordSheet,
  'lock-toggle'() { if (getState().lock?.hash) removePassword(); else passwordSheet(); },
  plans() { openSubscription(); },
  'manage-sub'() { openUrl('https://play.google.com/store/account/subscriptions'); },
  billing() { openBillingHistory(); },
  async 'restore-cloud'() {
    if (!cloudUser()) return toast('Sign in first - the cloud backup lives with your account.');
    toast('Reading the cloud backup…');
    let b;
    try { b = await fetchPhoneBackup(); } catch (e) { return toast(e.message || 'The cloud backup could not be read.'); }
    if (!b) return toast('There is no cloud backup on this account yet. Back up from the phone first.');
    if (!(await confirmSheet('Restore from the cloud?', `The phone's backup from ${fmtDate(b.updatedAt)} is brought onto this laptop: journal text, books and your Success Chart history. Nothing here is deleted - what is already on this laptop stays.`, 'Restore'))) return;
    try {
      const r = importPhoneBackup(b.text);
      play('shimmer');
      toast(`Restore finished: ${r.messages} messages, ${r.books} books, ${r.days} days.`, { ms: 3600 });
    } catch (e) { toast('Nothing to restore.'); }
  },
  'remove-password': removePassword,
  privacy: privacySheet,
  terms: () => openUrl('https://makeyourself.app/terms'),
  async 'bl-pick'() {
    const list = await window.desktop?.blockerPrograms?.() || [];
    const names = [...new Set(list.map(x => x.ProcessName))].sort((a, b) => a.localeCompare(b));
    openSheet((sh, close) => {
      const b = blocking();
      sh.innerHTML = `<h2>Choose programs to block</h2><p class="muted" style="margin:0 0 10px">The programs open right now. Or type the name of one that is not (as in Task Manager, without .exe).</p>
        <div class="chips">${names.map(n => `<button class="chip ${b.programs.includes(n) ? 'on' : ''}" data-p="${esc(n)}">${esc(n)}</button>`).join('') || '<span class="muted">Nothing open.</span>'}</div>
        <div class="row" style="margin-top:12px"><input class="field" id="bl-exe" placeholder="e.g. Discord" style="max-width:260px"><button class="btn" data-v="add">Add</button></div>
        <div class="actions"><button class="btn solid" data-v="0">Done</button></div>`;
      const want = name => {
        if (!(k === 'youtube' && v !== 'whole') && !requirePro('Apps blocking is part of Pro.')) return;
        setBlocking(x => { x.programs = x.programs.includes(name) ? x.programs.filter(y => y !== name) : [...x.programs, name]; });
      };
      sh.querySelectorAll('[data-p]').forEach(c => c.onclick = () => { want(c.dataset.p); c.classList.toggle('on', blocking().programs.includes(c.dataset.p)); });
      sh.querySelector('[data-v="add"]').onclick = () => { const v = sh.querySelector('#bl-exe').value.trim().replace(/\.exe$/i, ''); if (v) { want(v); sh.querySelector('#bl-exe').value = ''; toast(`${v} added`); } };
      sh.querySelector('[data-v="0"]').onclick = () => close();
    }, { width: 640 });
  },
  'bl-word'() {
    const f = document.getElementById('bl-word');
    const v = (f?.value || '').trim().toLowerCase();
    if (!v) return;
    if (!requirePro('Apps blocking is part of Pro.')) return;
    setBlocking(x => { if (!x.words.includes(v)) x.words.push(v); });
  },
  tour() { openTour(); },
  guides() { replayGuides(); },
  'copy-mail'() { navigator.clipboard.writeText(EMAIL); toast(`${EMAIL} copied - paste it into your email`); }
};

export default {
  id: 'settings',
  /** Opens Settings on one of its four screens (the title-bar PRO / FREE badge uses 'account'). */
  show(id, group = null) { section = id; open[id] = group; },
  label: 'Settings',
  render(el, { go, entering }) {
    const s = getState();
    const detailScroll = el.querySelector('.set-detail')?.scrollTop || 0;
    const body = section === 'why' ? whyHtml() : section === 'account' ? accountHtml(s) : section === 'support' ? supportHtml(s)
      : section === 'language' ? languageHtml(s) : prefsHtml(s);
    el.innerHTML = `
      <div class="settings2">
        <nav class="set-menu">
          <div class="set-title-row" data-rise><h1 class="page-title">Settings</h1><span class="set-tagline">Make this app individually for you.</span></div>
          ${SECTIONS.map(([id, t, sub]) => `<button class="set-item press ${(id === 'blocking' ? section === 'prefs' && open.prefs === 'blocking' : id === section && !(id === 'prefs' && open.prefs === 'blocking')) ? 'on' : ''}" data-section="${id}" data-rise><span class="t">${t}</span><span class="s${id === 'language' ? ' no-i18n' : ''}">${id === 'language' ? (LANG_LABEL[s.prefs.language] || 'English') : sub}</span></button>`).join('')}
          <div class="about muted" data-rise>Make Yourself for Windows <span id="ver"></span></div>
        </nav>
        <div class="set-detail" data-section="${section}">
          ${body}

        </div>
      </div>`;
    keepCircle(el);
    // One group at a time (see LISTS): every group is in the page, so every control stays wired;
    // only the chosen one - or the list of names - is shown.
    const detail = el.querySelector('.set-detail');
    const list = LISTS[section];
    if (list) {
      const cur = list.some(([id]) => id === open[section]) ? open[section] : null;
      detail.querySelectorAll('.set-group').forEach(g => { g.hidden = g.id !== `sg-${cur}`; });
      const head = detail.querySelector('.set-head');
      if (!cur) {
        head.insertAdjacentHTML('afterend', `<div class="set-sublist">${list.filter(([id]) => detail.querySelector(`#sg-${id}`))
          .map(([id, t, sub]) => `<button class="set-sub-item press" data-open="${id}" data-rise><span class="t">${t}</span>${sub ? `<span class="s">${sub}</span>` : ''}</button>`).join('')}</div>`);
      } else {
        head.insertAdjacentHTML('afterend', `<button class="set-backrow press" data-open="" data-rise>←&nbsp;&nbsp;${esc(SECTIONS.find(x => x[0] === section)[1])}</button>`);
      }
      detail.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
        open[section] = b.dataset.open || null;
        play('swish');
        this.render(el, { go, entering: true });
        import('../motion.js').then(m => m.enterPage(el.querySelector('.set-detail')));
      });
    }
    if (!entering) detail.scrollTop = detailScroll;

    hoverOpen(el.querySelectorAll('.set-item[data-section]'));
    el.querySelectorAll('[data-section]').forEach(b => b.onclick = () => {
      if (b.dataset.section === 'blocking') {
        if (section === 'prefs' && open.prefs === 'blocking') return;
        section = 'prefs'; open.prefs = 'blocking';
      } else {
        if (section === b.dataset.section && !(section === 'prefs' && open.prefs === 'blocking')) return;
        section = b.dataset.section;
        open[section] = null;       // a screen always opens on its list
      }
      play('swish');
      this.render(el, { go, entering: true });
      import('../motion.js').then(m => m.enterPage(el.querySelector('.set-detail')));
    });
    const back = el.querySelector('[data-act="back"]'); if (back) back.onclick = () => go('dashboard');
    rerender = () => { if (el.isConnected && section === 'account') this.render(el, { go, entering: false }); };
    el.querySelectorAll('[data-act]').forEach(b => { const fn = ACTIONS[b.dataset.act]; if (fn) b.onclick = () => fn(); });
    wireKeys(el, () => { if (el.isConnected) this.render(el, { go, entering: false }); });
    const offersSw = el.querySelector('#offers-switch');
    if (offersSw) getOffersOptIn().then(on => offersSw.classList.toggle('on', on)).catch(() => {});
    el.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => {
      const k = b.dataset.toggle;
      update(x => { x.prefs[k] = !x.prefs[k]; });
      const v = getState().prefs[k];
      if (k === 'startWithWindows') window.desktop?.setAutostart(v);
      if ((k === 'sounds' || k === 'focusStartSound') && v) play(k === 'sounds' ? 'pop' : 'focus_start', { force: true });
      if (k === 'focusEndSound' && v) play('ding', { force: true });
    });
    el.querySelectorAll('[data-test]').forEach(b => b.onclick = () => { sendTest(b.dataset.test); toast('Sent - look at the corner of the screen'); });
    el.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => update(x => { x.prefs.backupMode = b.dataset.mode; }));
    el.querySelectorAll('[data-style]').forEach(b => b.onclick = () => { update(x => { x.prefs.colorStyle = b.dataset.style; }); play('shimmer'); });
    el.querySelectorAll('[data-color]').forEach(b => b.onclick = () => update(x => { x.prefs.customColor = b.dataset.color; }));
    el.querySelectorAll('[data-tone]').forEach(b => b.onclick = () => update(x => {
      const all = x.prefs.tones || (x.prefs.tones = {}), t = all[x.prefs.colorStyle] || (all[x.prefs.colorStyle] = {});
      if (b.dataset.v === 'auto') delete t[b.dataset.tone]; else t[b.dataset.tone] = b.dataset.v;
    }));
    el.querySelectorAll('[data-glass]').forEach(b => b.onclick = () => update(x => { x.prefs[b.dataset.glass] = b.dataset.v; }));
    el.querySelectorAll('[data-glass-pal]').forEach(b => b.onclick = () => update(x => { x.prefs.glassPalette = b.dataset.glassPal; }));
    // The sliders act live on the background while they are dragged and are saved on release
    // (saving redraws this page, which would take the slider out of the hand).
    const gh = el.querySelector('#g-hue'), gs = el.querySelector('#g-sat'), gb = el.querySelector('#g-blur');
    if (gh && gs) {
      const live = () => {
        const tmp = { ...getState().prefs, glassPalette: 'custom', glassHue: +gh.value, glassSat: +gs.value };
        const c = glassColours(tmp);
        applyGlass(tmp);
        gh.style.setProperty('--thumb', `hsl(${gh.value} 50% 42%)`);
        gs.style.setProperty('--track', `linear-gradient(90deg, hsl(${gh.value} 0% 30%), hsl(${gh.value} 55% 46%))`);
        gs.style.setProperty('--thumb', c[1]);
        gh.nextElementSibling.textContent = gh.value + '°';
        gs.nextElementSibling.textContent = Math.round(gs.value / 55 * 100) + '%';
        const sw = el.querySelector('#g-yours');
        if (sw) sw.style.background = `linear-gradient(180deg, #000 0%, ${c[0]} 55%, ${c[1]} 100%)`;
      };
      live();
      gh.oninput = gs.oninput = live;
      gh.onchange = gs.onchange = () => update(x => { x.prefs.glassHue = +gh.value; x.prefs.glassSat = +gs.value; });
    }
    if (gb) {
      gb.oninput = () => { applyGlass({ ...getState().prefs, glassBlur: +gb.value }); gb.nextElementSibling.textContent = gb.value + ' px'; };
      gb.onchange = () => update(x => { x.prefs.glassBlur = +gb.value; });
    }
    const gbr = el.querySelector('[data-act="glass-blur-reset"]');
    if (gbr) gbr.onclick = () => update(x => { x.prefs.glassBlur = GLASS_BLUR; });
    const gimg = el.querySelector('[data-act="glass-image"]');
    if (gimg) gimg.onclick = async () => {
      const uri = await window.desktop?.pickImage?.();
      if (uri) update(x => { x.prefs.glassImage = uri; });
    };
    el.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => import('../app.js').then(m => m.stepZoom(+b.dataset.zoom)));
    wirePanels(el);
    // Free may switch enforcement and YouTube Off / Shorts only (the one free block); the rest is Pro.
    el.querySelectorAll('[data-bl-toggle]').forEach(b => b.onclick = () => setBlocking(x => { x.enabled = !x.enabled; if (x.enabled && !isPro() && x.youtube === 'off') x.youtube = 'shorts'; }));
    el.querySelectorAll('[data-bl]').forEach(b => b.onclick = () => {
      const k = b.dataset.bl, raw = b.dataset.v, v = raw === 'true' ? true : raw === 'false' ? false : raw;
      if (!(k === 'youtube' && v !== 'whole') && !requirePro('Apps blocking is part of Pro.')) return;
      setBlocking(x => { x[k] = v; });
    });
    el.querySelectorAll('[data-blrm]').forEach(b => b.onclick = () => setBlocking(x => { x[b.dataset.blrm] = x[b.dataset.blrm].filter((_, i) => i !== +b.dataset.i); }));
    const setGray = fn => { update(x => { const g = { from: '06:55', to: '22:00', ...(x.prefs.grayscale || {}) }; fn(g); x.prefs.grayscale = g; }); };
    el.querySelectorAll('[data-gray-toggle]').forEach(b => b.onclick = () => { if (!requirePro('Black and white hours are part of Pro.')) return; setGray(g => { g.on = !g.on; }); });
    // the app's own clock (pickers.js), not the system time box
    el.querySelectorAll('[data-grayt]').forEach(i => i.onclick = async () => {
      if (!requirePro('Black and white hours are part of Pro.')) return;
      const k = i.dataset.grayt, cur = (getState().prefs.grayscale || {})[k] || (k === 'from' ? '06:55' : '22:00');
      const r = await pickTime(+cur.slice(0, 2) * 60 + +cur.slice(3));
      if (r?.minute == null) return;
      setGray(g => { g[k] = `${String(Math.floor(r.minute / 60)).padStart(2, '0')}:${String(r.minute % 60).padStart(2, '0')}`; });
    });
    el.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { update(x => { x.prefs.language = b.dataset.lang; }); setTimeout(() => location.reload(), 150); });
    el.querySelectorAll('[data-blt]').forEach(i => i.onchange = () => setBlocking(x => { x[i.dataset.blt] = i.value; }));
    el.querySelectorAll('[data-look]').forEach(b => b.onclick = () => {
      if (b.dataset.look === 'pro' && !requirePro('The Pro look is part of Pro.')) return;
      update(x => { x.prefs.look = b.dataset.look; }); play('shimmer');
    });
    el.querySelectorAll('[data-sweep]').forEach(b => b.onclick = () => update(x => { x.prefs.swipeSpan = +b.dataset.sweep; }));

    const pick = el.querySelector('#color-pick');
    if (pick) {
      // Live while dragging (no re-render - that would close the picker), saved on release.
      pick.oninput = () => { applyStyle('custom', pick.value); el.querySelector('#color-hex').value = pick.value; };
      pick.onchange = () => update(x => { x.prefs.customColor = pick.value; });
      const hex = el.querySelector('#color-hex');
      hex.onchange = () => {
        const v = hex.value.trim();
        if (validHex(v)) update(x => { x.prefs.customColor = v.startsWith('#') ? v : '#' + v; });
        else { hex.value = getState().prefs.customColor; toast('Use a colour like #C97777'); }
      };
    }
    const sf = el.querySelector('#silent-from'), st = el.querySelector('#silent-to');
    // Typed like the plan's hours: 2300 becomes 23:00 and jumps on. Saved once the time is whole.
    const ok = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
    if (sf && st) {
      hmBox(sf, st); hmBox(st, null);
      sf.addEventListener('input', () => { if (ok(sf.value)) update(x => { x.prefs.silentFrom = sf.value; }, { silent: true }); });
      st.addEventListener('input', () => { if (ok(st.value)) { update(x => { x.prefs.silentTo = st.value; }, { silent: true }); st.blur(); toast(`Silent ${sf.value} - ${st.value}`); } });
    }

    if (window.desktop) {
      window.desktop.dataPath().then(p => { const n = el.querySelector('#data-path'); if (n) n.textContent = p; });
      window.desktop.version().then(v => { const n = el.querySelector('#ver'); if (n) { n.textContent = v; n.dataset.v = v; } });
    }
  }
};
