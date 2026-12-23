import { parkPage } from './screen.js';
// Boot, the pager and the bottom navigation.
import { loadStore, getState, update, subscribe, saveNow } from './store.js';
import { setPrivacyMode, setPrivacyWindows } from './cloud.js';
import { loadStrings, $, toast, toastAction } from './ui.js';
import { enterPage, installPress, setMotion, bump, motionOn } from './motion.js';
import { setSounds, play } from './sound.js';
import { dayKey } from './logic.js';
import dashboard from './pages/dashboard.js';
import tasks from './pages/tasks.js';
import discipline from './pages/discipline.js';
import motivation from './pages/motivation.js';
import statistic from './pages/statistic.js';
import settings from './pages/settings.js';
import * as focus from './pages/focus.js';
import { startReminders } from './reminders.js';
import { applyStyle, applyTones } from './theme.js';
import { applyGlass } from './glass.js';
import { setCursorEffects } from './cursor.js';
import { mountScrollLine } from './scrollline.js';
mountScrollLine();
import { showWelcome, requireUnlock } from './gate.js';
import { startAutoBackup } from './backup.js';
import { startSync, onSyncStatus, requestSync } from './sync.js';
import { startDreamSync } from './dreamsync.js';
import { startThemeSync } from './themesync.js';
import { startProfileSync } from './profilesync.js';
import { startSettingsSync } from './settingsync.js';
import { startTimerSync } from './timersync.js';
import { startFriends } from './friends.js';
import { startSharing } from './sharing.js';
import { startComeback } from './comeback.js';
import { startProRecap } from './pro-recap.js';
import { startQuiet } from './quiet.js';
import { startGray } from './gray.js';
import { playUpdateIn, playUpdateOut } from './updateshow.js';
import { mountLiveMark, playIntro, setBusy, setFocusRunning, pulse, setRefreshing } from './brand.js';
import { startPro, onPro, isPro } from './pro.js';
import { mountRails, renderRails } from './rails.js';
import { startMediaGuard, guardMedia } from './mediaguard.js';
import { startIslandBridge } from './island-bridge.js';
import * as keys from './shortcuts.js';
import { startDrafts } from './drafts.js';
import { startCoach } from './coach.js';

const PAGES = [dashboard, tasks, discipline, motivation, statistic, settings];
document.addEventListener('my:go', e => go(PAGES.findIndex(p => p.id === e.detail)));
let current = 0;
const reloaded = sessionStorage.getItem('reloaded') === '1';
sessionStorage.removeItem('reloaded');
const els = {};

async function boot() {
  // First start after "Update now": open straight into the update's ending (updateshow.js), over
  // the bridge window that covered the install - before anything else, so the hand-over is seamless.
  const welcome = window.desktop?.updateWelcome ? await window.desktop.updateWelcome().catch(() => null) : null;
  if (welcome) playUpdateIn(welcome.version);
  await Promise.all([loadStrings(), loadStore()]);
  // ...and it counts as today's intro.
  if (welcome) update(x => { x.prefs.lastIntroDay = dayKey(); }, { silent: true });
  const s = getState();
  applyPrefs(s);

  // Your own order of the pages (hold a name in the bar and drag it), like the phone.
  const order = s.prefs.pageOrder || [];
  PAGES.sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99));
  const track = $('#track');
  const items = $('#nav .items');
  PAGES.forEach((p, i) => {
    const page = document.createElement('section');
    page.className = 'page';
    page.dataset.page = p.id;
    page.innerHTML = `<div class="page-inner"></div>`;
    track.appendChild(page);
    els[p.id] = page;
    const b = document.createElement('button');
    b.innerHTML = `<span>${p.label}</span>`;
    b.dataset.id = p.id;
    // The index is looked up each time: the order can change under the bar (holdToReorder).
    b.onclick = () => go(PAGES.indexOf(p));
    // Resting the pointer on a page's name opens it (Settings > Behavior "Open pages on hover").
    // A short dwell, so a pointer merely crossing the bar on its way elsewhere changes nothing.
    let dwell = 0;
    b.onpointerenter = () => {
      if (getState().prefs.navHover === false || PAGES.indexOf(p) === current || reordering) return;
      clearTimeout(dwell);
      dwell = setTimeout(() => { const k = PAGES.indexOf(p); if (k !== current && !swiping() && !reordering) go(k); }, 170);
    };
    b.onpointerleave = () => clearTimeout(dwell);
    b.onpointerdown = e => holdToReorder(e, b, items);
    items.appendChild(b);
  });
  new ResizeObserver(() => placeBar(false)).observe(items);
  // Refresh in place: save, sync everything, redraw the page - the icon turns meanwhile. No reload,
  // so no intro and no welcome line.
  let refreshing = false;
  const refresh = async () => {
    if (refreshing) return;
    refreshing = true;
    const stop = refreshMotion();
    await saveNow();
    try { requestSync(undefined, 0); } catch (e) { console.error(e); }
    await new Promise(res => setTimeout(res, 1200));
    renderPage(PAGES[current], false);
    placeBar(false);
    await stop();
    refreshing = false;
  };
  $('#refresh').onclick = refresh;
  addEventListener('keydown', e => { if (!window.__recordingKeys && keys.is(e, 'refresh')) { keys.take(e); refresh(); } });

  installPress();
  focus.mount($('#focus-layer'));
  const back = reloaded;
  const start = s.prefs.autoOpenLastPage || back ? Math.max(0, PAGES.findIndex(p => p.id === s.prefs.lastPage)) : 0;
  go(start, { instant: true });
  startMediaGuard(() => els[PAGES[current].id]);

  mountLiveMark();
  mountPlanBadge();
  mountRails({ go: id => go(PAGES.findIndex(p => p.id === id)) });
  // The page gets narrower or wider when a rail comes or goes: the nav bar and charts follow.
  addEventListener('rails', () => requestAnimationFrame(() => placeBar(false)));
  startPro();
  startIslandBridge();
  // Pro arriving or lapsing changes what every page may show - redraw where you are.
  onPro(() => { applyPrefs(getState()); renderPage(PAGES[current], false); });
  onSyncStatus(st => setBusy(st.state === 'syncing'));
  subscribe(state => {
    const r = state.focus.running;
    setFocusRunning(!!r && !r.pausedAt);
    pulse('change');
  });
  subscribe(state => {
    applyPrefs(state);
    renderPage(PAGES[current], false);
    renderRails();
  });

  wireInput();
  startReminders();
  import('./blocking.js').then(m => m.startBlocking());
  Promise.all([import('./evolution/evolution.js'), import('./reminders.js')]).then(([e, r]) => e.startEvolution(r.notify)).catch(err => console.warn('evolution', err));
  watchDayChange();

  if (window.desktop) {
    window.desktop.on('navigate', id => (id === 'focus' ? focus.open() : go(PAGES.findIndex(p => p.id === id))));
    window.desktop.on('quick-capture', () => discipline.quickCapture?.(() => go(2)));
    // Brought back from the tray: the first time on a new day gets the intro too.
    window.desktop.on('resume', () => { renderPage(PAGES[current], false); playIntro(); });
    // A new version has been downloaded in the background (main.js initUpdates). It installs by
    // itself when the app quits; this only offers to do it now.
    window.desktop.on('update-busy', on => {
      let el = document.getElementById('updBusy');
      if (on && !el) { el = document.createElement('div'); el.id = 'updBusy'; el.innerHTML = '<i></i>Updating'; document.body.appendChild(el); }
      else if (!on && el) el.remove();
    });
    const updateCard = v => {
      document.getElementById('updBusy')?.remove();
      if (!v || document.getElementById('updCard')) return;
      const mac = /Mac/.test(navigator.platform);
      const el = document.createElement('div');
      el.id = 'updCard';
      el.innerHTML = `<b>New update is here</b><span>${mac ? 'Download it and drag the app into Applications. About 1 minute.' : 'Restart to update. Less than 1 minute.'}</span>
        <div><button data-go>${mac ? 'Download' : 'Update now'}</button><button data-later>Later</button></div>`;
      el.querySelector('[data-go]').onclick = () => window.desktop.installUpdate();
      el.querySelector('[data-later]').onclick = () => el.remove();
      document.body.appendChild(el);
    };
    window.desktop.on('update-ready', updateCard);
    // "Update now" (card or tray): the update as one movement - updateshow.js.
    window.desktop.on('update-start', v => { document.getElementById('updCard')?.remove(); playUpdateOut(v); });
    window.desktop.updateReady().then(updateCard);
  }
  document.body.style.opacity = 1;
  startAutoBackup();
  // Full Privacy Mode is read before any sync starts, and followed on every change
  const privacy = () => { setPrivacyWindows(getState().prefs.privacyWindows); setPrivacyMode(getState().prefs.privacyMode); };
  privacy();
  subscribe(privacy);
  try { startSync(); } catch (e) { console.error('sync did not start', e); }
  try { startDreamSync(); } catch (e) { console.error('dream sync did not start', e); }
  try { startThemeSync(); } catch (e) { console.error('theme sync did not start', e); }
  try { startProfileSync(); } catch (e) { console.error('profile sync did not start', e); }
  try { startSettingsSync(); } catch (e) { console.error('settings sync did not start', e); }
  try { startFriends(); } catch (e) { console.error('friends did not start', e); }
  try { startSharing(); } catch (e) { console.error('sharing did not start', e); }
  try { startComeback(); } catch (e) { console.error('comeback did not start', e); }
  try { startProRecap(); } catch (e) { console.error('pro recap did not start', e); }
  try { startTimerSync(); } catch (e) { console.error('timer sync did not start', e); }
  try { startQuiet(); } catch (e) { console.error('quiet hours did not start', e); }
  try { startGray(); } catch (e) { console.error('black and white hours did not start', e); }
  try { startDrafts(); } catch (e) { console.error('drafts did not start', e); }
  import('./i18n.js').then(m => m.applyLanguage()).catch(e => console.error('language did not load', e));
  // App lock first, then the welcome line - the same order as on the phone.
  // The first open of the day starts with the intro. A window that starts hidden in the tray
  // (Start with Windows) waits and plays it when it is first shown.
  if (!document.hidden) await playIntro();
  else document.addEventListener('visibilitychange', function once() {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', once);
    playIntro();
  });
  await requireUnlock();
  // Page guides: arrows on the real buttons, the first time each page is opened.
  startCoach(() => PAGES[current].id);
  // A refresh (↻ / F5 / reorder) is not a new start: no welcome line, no tour.
  if (reloaded) return;
  if (getState().prefs.welcomeScreen) showWelcome();
  // A new install sees Getting Started once, after the welcome line.
  setTimeout(() => import('./pages/tour.js').then(m => m.maybeFirstRunTour()), getState().prefs.welcomeScreen ? 4200 : 600);
}

/**
 * THE REFRESH, as one movement (2026-10-24, he asked for the arrow, MAKE YOURSELF and FREE to go
 * together). One clock for all of them: every turn of the arrow carries a wave through the
 * letters - each one flips over on its own axis, left to right - and the wave lands on the
 * PRO / FREE badge, which turns over as the arrow comes round. Same duration, same start, so
 * they never drift apart. Stopping lets every piece finish the turn it is in, so nothing snaps
 * back mid-flip. The blob beside the name spins fast meanwhile. Returns stop().
 */
const REFRESH_TURN = 1000;
function refreshMotion() {
  const arrow = $('#refresh');
  setRefreshing(true);
  if (!motionOn()) { arrow.classList.add('spin'); return async () => { arrow.classList.remove('spin'); setRefreshing(false); }; }
  const letters = [...document.querySelectorAll('#titlebar .live-word i')];
  const badge = document.querySelector('#titlebar .plan-badge');
  const ease = 'cubic-bezier(.65, 0, .35, 1)';
  const anims = [arrow.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
    { duration: REFRESH_TURN, iterations: Infinity, easing: ease })];
  // The wave crosses the word in the first ~60% of a turn and reaches the badge at ~70%. The
  // stagger lives in the keyframe offsets, not in delays: a delay would shift a letter's whole
  // loop and the pieces would no longer end their turns together.
  const span = 0.36, step = Math.min(0.045, 0.56 / Math.max(1, letters.length));
  letters.forEach((el, i) => {
    const a = i * step;
    anims.push(el.animate([
      { transform: 'perspective(80px) translateY(0) rotateX(0deg)', color: 'var(--ink-2)', offset: 0 },
      { transform: 'perspective(80px) translateY(0) rotateX(0deg)', color: 'var(--ink-2)', offset: a },
      { transform: 'perspective(80px) translateY(-3px) rotateX(180deg)', color: 'var(--ink)', offset: a + span / 2 },
      // ends at 360, never back to 0: 360 -> 0 would spin it backwards; the loop's jump to 0 is invisible
      { transform: 'perspective(80px) translateY(0) rotateX(360deg)', color: 'var(--ink-2)', offset: a + span },
      { transform: 'perspective(80px) translateY(0) rotateX(360deg)', color: 'var(--ink-2)', offset: 1 }],
      { duration: REFRESH_TURN, iterations: Infinity, easing: 'ease-in-out' }));
  });
  if (badge) anims.push(badge.animate([
    { transform: 'perspective(120px) rotateX(0deg) scale(1)', offset: 0 }, { transform: 'perspective(120px) rotateX(0deg) scale(1)', offset: 0.6 },
    { transform: 'perspective(120px) rotateX(-180deg) scale(1.08)', offset: 0.8 },
    { transform: 'perspective(120px) rotateX(-360deg) scale(1)', offset: 1 }],
    { duration: REFRESH_TURN, iterations: Infinity, easing: ease }));
  return async () => {
    // Finish the turn everyone is in: the same iteration count for all, since they share the clock.
    const n = (anims[0].effect.getComputedTiming().currentIteration ?? 0) + 1;
    anims.forEach(a => a.effect.updateTiming({ iterations: n }));
    await Promise.all(anims.map(a => a.finished.catch(() => {})));
    anims.forEach(a => a.cancel());
    setRefreshing(false);
    pulse('done');
  };
}

/** PRO / FREE next to the name in the title bar - which plan this account is on, at a glance. */
function mountPlanBadge() {
  const b = document.createElement('button');
  b.className = 'plan-badge';
  b.title = 'Your plan - click for Account & Profile';
  b.onclick = () => {
    settings.show('account', 'plan');
    const i = PAGES.indexOf(settings);
    if (i === current) renderPage(settings, true); else go(i);
  };
  document.querySelector('#titlebar .live-mark').after(b);
}

let appliedStyle = null;
function applyPrefs(s) {
  const key = s.prefs.colorStyle + (s.prefs.colorStyle === 'custom' ? s.prefs.customColor : '');
  if (appliedStyle !== key) {
    appliedStyle = key;
    applyStyle(s.prefs.colorStyle, s.prefs.customColor);
    const cs = getComputedStyle(document.documentElement);
    window.desktop?.setChrome(cs.getPropertyValue('--bg').trim(), cs.getPropertyValue('--ink').trim());
  }
  applyGlass(s.prefs);
  applyTones(s.prefs);
  // The Pro look is Pro's: on Free the app draws Default whatever the setting says (like the phone).
  document.documentElement.dataset.look = s.prefs.look === 'pro' && isPro() ? 'pro' : 'default';
  document.documentElement.dataset.plan = isPro() ? 'pro' : 'free';
  setMotion(s.prefs.animations);
  setSounds(s.prefs.sounds);
  setCursorEffects(s.prefs.cursorEffects && s.prefs.animations);
  applyZoom(s.prefs.zoom);
}

// ---------- Size (Ctrl + / Ctrl - / Ctrl 0, Ctrl + wheel) ----------
const ZOOMS = [0.8, 0.9, 1, 1.1, 1.2, 1.25, 1.33, 1.5, 1.75, 2];
window.__navHoverOff = () => getState().prefs.navHover === false;
let appliedZoom = null;
let firstDefault = null;
function defaultZoom() {
  // First start: scale so a big or high-resolution screen does not get a tiny app. Worked out
  // once - screen sizes read AFTER zooming come back shrunk and would keep changing the answer.
  if (firstDefault) return firstDefault;
  const want = Math.min(1.5, Math.max(1, screen.availWidth / 1400));
  firstDefault = ZOOMS.reduce((best, z) => Math.abs(z - want) < Math.abs(best - want) ? z : best, 1);
  return firstDefault;
}
function applyZoom(z) {
  const f = z || defaultZoom();
  if (f === appliedZoom) return;
  appliedZoom = f;
  window.__zoom = f;
  // Smaller type must mean a wider page at once: the content caps grow as (default / zoom)², so on
  // screen they get wider with every Ctrl -, instead of shrinking until a breakpoint snaps them out.
  document.documentElement.style.setProperty('--wcap', ((defaultZoom() / f) ** 2).toFixed(3));
  if (window.desktop?.setZoom) window.desktop.setZoom(f);
  else document.body.style.zoom = f;
  requestAnimationFrame(() => placeBar(false));
}
export function stepZoom(dir) {
  const now = appliedZoom || 1;
  let next;
  if (dir === 0) {
    // Ctrl 0 goes back to the size picked for this screen, not to a tiny 100%.
    update(s => { s.prefs.zoom = null; });
    toast(`Size ${Math.round(defaultZoom() * 100)}%`);
    return;
  }
  if (dir > 0) next = ZOOMS.find(z => z > now + 0.001) ?? ZOOMS[ZOOMS.length - 1];
  else next = [...ZOOMS].reverse().find(z => z < now - 0.001) ?? ZOOMS[0];
  update(s => { s.prefs.zoom = next; });
  toast(`Size ${Math.round(next * 100)}%  ·  Ctrl 0 resets`);
}

function renderPage(p, entering) {
  const inner = els[p.id].querySelector('.page-inner');
  p.render(inner, { go: id => go(PAGES.findIndex(x => x.id === id)), openFocus: focus.open, entering });
  if (entering) enterPage(inner);
}

let moveTimer = null;
let swiping = () => false;   // set by wireInput: a sweep or a mouse drag is holding the track
export function go(i, { instant = false, drag = false } = {}) {
  if (PAGES[i]) parkPage(PAGES[i].id !== 'discipline');
  if (i < 0 || i >= PAGES.length) return;
  // Clicking the page you are already on: Statistic opens its Focus statistics, like the phone's
  // title tap. Anything else stays put.
  if (i === current && !instant && !drag && PAGES[i].reselect) { PAGES[i].reselect(); return; }
  const prev = current;
  current = i;
  // Liquid Glass: the light behind the panes turns a little with every page (css/glass.css .gb-stage).
  document.getElementById('glass-bg')?.style.setProperty('--page-i', i);
  const p = PAGES[i];
  const pager = $('#pager');
  const track = $('#track');
  const btns = [...document.querySelectorAll('#nav button')];
  btns.forEach((b, k) => b.classList.toggle('on', k === i));
  if (!drag) placeBar(!instant);

  Object.values(els).forEach(el => el.classList.toggle('target', el === els[p.id]));
  // THE SLIDE STARTS FIRST, the redraw follows. Drawing a heavy page (Discipline's chat) before the
  // track was told to move held the whole swipe back by that long; the slide itself runs off the
  // main thread, so once it is under way a redraw cannot make it stutter. A page that has never
  // been drawn has nothing to show while it slides in, so that one is still drawn up front.
  const fresh = !els[p.id].querySelector('.page-inner').childElementCount;
  const slide = !drag && !instant && prev !== i;
  // Under the fingers the page is already in view as it slides in - no rise-in on top of that.
  if (!slide || fresh) renderPage(p, !drag);
  els[p.id].scrollTop = els[p.id].scrollTop; // keep where the user was on that page

  if (drag) {
    // The touchpad holds the track (TOUCHPAD below); only the page's content changes here.
  } else if (instant || prev === i) {
    track.style.transition = 'none';
    track.style.transform = `translateX(${-100 * i}%)`;
  } else {
    // Pages recede while they slide and come forward when they land (Punch.pageDepth).
    pager.classList.add('moving');
    track.style.transition = 'transform .62s cubic-bezier(.65, 0, .25, 1)';
    requestAnimationFrame(() => {
      track.style.transform = `translateX(${-100 * i}%)`;
      if (!fresh) requestAnimationFrame(() => { if (current === i) renderPage(p, true); });
    });
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => pager.classList.remove('moving'), 380);
    play('swish');
    bump(btns[i].querySelector('span'), 1.18);
  }
  // Off-screen pages go inert so Tab never walks into a page you cannot see.
  Object.values(els).forEach(el => { el.inert = el !== els[p.id]; });
  // Only the page you are on may be heard (a dream video with sound stays on Motivation).
  guardMedia();
  if (getState().prefs.lastPage !== p.id) update(s => { s.prefs.lastPage = p.id; }, { silent: true });
}

/** A label's left edge inside the nav items, untouched by transforms (offsets add up through any positioned button). */
function leftIn(el) {
  const items = document.querySelector('#nav .items');
  let x = 0;
  for (let n = el; n && n !== items; n = n.offsetParent) x += n.offsetLeft;
  return x;
}

function placeBar(animate) {
  const bar = $('#nav .bar');
  const on = $('#nav button.on span');
  if (!on) return;
  // Offsets, not rects: a press or intro scale on the nav used to throw the bar off (Dashboard most).
  const w = on.offsetWidth + 22;
  if (!animate) bar.style.transition = 'none';
  bar.style.width = w + 'px';
  bar.style.transform = `translateX(${leftIn(on) - 11}px)`;
  if (!animate) requestAnimationFrame(() => { bar.style.transition = ''; });
}
window.addEventListener('resize', () => placeBar(false));
// The first placement can land before the font has loaded (labels still at the fallback width).
document.fonts?.ready.then(() => placeBar(false));

/**
 * Hold a page name 300 ms and drag it, like the phone's tab bar: the name follows the pointer and
 * the others slide aside AS it passes them, so you see the new order while still holding - drag
 * on over several to move it further. Let go and it lands; pages, bar and track take the order
 * at once (no reload) and it is saved in prefs.pageOrder.
 */
let reordering = false;
function holdToReorder(e, b, items) {
  if (e.button !== 0) return;
  const x0 = e.clientX;
  let held = false, x = x0, slot = -1;
  const btns = () => [...items.querySelectorAll('button')];
  const t = setTimeout(() => {
    held = true; reordering = true;
    slot = btns().indexOf(b);
    b.classList.add('lifting');
    btns().forEach(o => { if (o !== b) o.style.transition = 'transform .22s cubic-bezier(.2, .9, .25, 1)'; });
  }, 300);
  const move = ev => {
    x = ev.clientX;
    if (!held) { if (Math.abs(x - x0) > 6) end(); return; }
    b.style.transform = `translateX(${x - x0}px) scale(1.08)`;
    // Where it would land: the slot whose middle the pointer is past.
    const all = btns(), from = all.indexOf(b), w = b.offsetWidth;
    const centre = b.offsetLeft + w / 2 + (x - x0);
    let to = 0;
    all.forEach((o, k) => { if (o !== b && centre > o.offsetLeft + o.offsetWidth / 2) to = k < from ? k + 1 : k; });
    slot = to;
    all.forEach((o, k) => {
      if (o === b) return;
      const shift = from < to && k > from && k <= to ? -w : from > to && k >= to && k < from ? w : 0;
      o.style.transform = shift ? `translateX(${shift}px)` : '';
    });
  };
  const end = () => {
    clearTimeout(t);
    removeEventListener('pointermove', move, true); removeEventListener('pointerup', end, true); removeEventListener('pointercancel', end, true);
    if (!held) return;
    reordering = false;
    const all = btns(), from = all.indexOf(b);
    all.forEach(o => { o.style.transition = ''; o.style.transform = ''; });
    b.classList.remove('lifting');
    // The click that follows the release must not open the page we just dropped.
    const eat = ev => ev.stopImmediatePropagation();
    b.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => b.removeEventListener('click', eat, { capture: true }), 80);
    if (slot < 0 || slot === from) return;
    const on = PAGES[current];
    const [moved] = PAGES.splice(from, 1);
    PAGES.splice(slot, 0, moved);
    // Same order in the DOM: nav buttons (after the bar) and the track's pages.
    const track = $('#track');
    PAGES.forEach(p => { items.appendChild(all.find(o => o.dataset.id === p.id)); track.appendChild(els[p.id]); });
    current = PAGES.indexOf(on);
    track.style.transition = 'none';
    track.style.transform = `translateX(${-100 * current}%)`;
    placeBar(true);
    update(s => { s.prefs.pageOrder = PAGES.map(p => p.id); });
  };
  addEventListener('pointermove', move, true); addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true);
}

function typing() {
  const a = document.activeElement;
  return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
}

function wireInput() {
  // Every key from the shortcut table (shortcuts.js) - his own keys if he changed them. A press
  // that is one of ours is taken (stopped) so nothing else on the page acts on it too. Bubble phase
  // on purpose: the book reader, Evolution and the lock page keep their own keys by stopping them
  // first, and that has to keep working.
  document.addEventListener('keydown', e => {
    if (window.__recordingKeys) return;            // Settings is recording new keys
    if (keys.is(e, 'zoomIn')) { keys.take(e); if (!window.__pageZoom?.(1)) stepZoom(1); return; }
    if (keys.is(e, 'zoomOut')) { keys.take(e); if (!window.__pageZoom?.(-1)) stepZoom(-1); return; }
    if (keys.is(e, 'zoomReset')) { keys.take(e); if (!window.__pageZoom?.(0)) stepZoom(0); return; }
    if ($('#sheet-layer').classList.contains('on') || focus.isOpen()) return;
    for (let i = 0; i < 6; i++) if (keys.is(e, 'page' + (i + 1))) { keys.take(e); go(i); return; }
    if (keys.is(e, 'nextPage')) { keys.take(e); go((current + 1) % PAGES.length); return; }
    if (keys.is(e, 'prevPage')) { keys.take(e); go((current + PAGES.length - 1) % PAGES.length); return; }
    // A bare letter or arrow belongs to the field being typed in.
    const bare = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (typing() && (bare || e.altKey && /Arrow/.test(e.code))) return;
    if (keys.is(e, 'pageRight')) { keys.take(e); go(current + 1); return; }
    if (keys.is(e, 'pageLeft')) { keys.take(e); go(current - 1); return; }
    if (keys.is(e, 'focus')) { keys.take(e); focus.open(); }
  });

  let wheelLock = 0;
  addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const now = performance.now();
    if (now < wheelLock) return;
    wheelLock = now + 160;
    if (!window.__pageZoom?.(e.deltaY < 0 ? 1 : -1)) stepZoom(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  // TOUCHPAD SECTORS. One two-finger sideways sweep across the whole touchpad covers every page,
  // so the pad is cut into as many sectors as there are pages: slide one sector, move one page.
  // The pages FOLLOW THE FINGERS 1:1 while they move - a slow sweep moves them slowly, a fast one
  // fast - and when the fingers stop the track settles on the nearest page, or on the next one if
  // the sweep ended in a flick. (It used to wait until half a sector was crossed and then play a
  // fixed animation, so a slow sweep felt dead and only a fast one got an answer.)
  // With the cursor on the Aurelius / Daedalus / Socrates / Midas / Spartan switch the same sweep
  // walks those five. A browser never learns where on the pad a finger is, only how far it moved -
  // so a gesture starts from the page you are on and a full-width sweep reaches the far end.
  // It works WHEREVER THE POINTER IS - over a chart, the bottom bar, the title bar, a side panel -
  // not only over the page itself. Only three things keep the sweep for themselves: something open
  // on top of the pages (a sheet, a full screen, Focus), a strip that really scrolls sideways, and
  // the Aurelius…Spartan switch.
  const covered = () => $('#sheet-layer').classList.contains('on') || focus.isOpen() || !!document.querySelector('.screen.show');
  const scrollsX = el => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if (n.scrollWidth > n.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true;
    }
    return false;
  };
  let g = null, vLast = -1e9;
  swiping = () => !!g;
  addEventListener('wheel', e => {
    if (e.ctrlKey || covered() || g?.mouse) return;
    const ax = Math.abs(e.deltaX), ay = Math.abs(e.deltaY), now = performance.now();
    // A vertical two-finger scroll is never perfectly straight: its little sideways drift used to
    // start a page sweep, so scrolling Tasks or Aurelius slid the pages left and right (2026-11-06).
    // A sweep now needs a clearly sideways move, and none starts while a vertical scroll is going on.
    if (ay > ax) vLast = now;
    const sideways = ax >= 3 && ax > ay * 2;
    if (g && now - g.last > 240) settle();
    if (!g && (!sideways || now - vLast < 350)) return;
    const tabs = e.target.closest('.five-tabs, .tk-cap');
    if (!g && !tabs && scrollsX(e.target)) return;
    if (g ? g.kind === 'five' : tabs) return tabs ? fiveSweep(e, tabs, now) : undefined;

    if (!g) g = startDrag(now);
    const dt = Math.max(8, now - g.last);
    g.last = now;
    const dx = fingerDx(e);
    g.acc += dx;
    g.vel = g.vel * 0.5 + (dx / dt) * 0.5; // px per ms, smoothed
    const max = PAGES.length - 1;
    let p = g.from + g.acc / (sweepWidth() / PAGES.length);
    // Past the first or the last page the track gives a little and pulls back (rubber band).
    if (p < 0) p = -rubber(-p);
    if (p > max) p = max + rubber(p - max);
    g.p = p;
    $('#track').style.transform = `translateX(${-100 * p}%)`;
    placeBarAt(Math.max(0, Math.min(max, p)));
    const near = Math.max(0, Math.min(max, Math.round(p)));
    if (near !== current) go(near, { drag: true });
    clearTimeout(g.timer);
    g.timer = setTimeout(settle, 120);
  }, { passive: true });

  function startDrag(now) {
    // A neighbour that was never opened has no content yet - draw it before it slides in.
    PAGES.forEach((p, k) => {
      if (Math.abs(k - current) <= 2 && !els[p.id].querySelector('.page-inner').childElementCount) renderPage(p, false);
    });
    clearTimeout(moveTimer);
    $('#pager').classList.remove('moving');
    $('#pager').classList.add('dragging');
    $('#track').style.transition = 'none';
    return { kind: 'pages', from: current, acc: 0, p: current, vel: 0, last: now, timer: 0 };
  }

  function settle() {
    if (!g) return;
    const d = g;
    g = null;
    clearTimeout(d.timer);
    if (d.kind !== 'pages') return;
    const max = PAGES.length - 1;
    let target = Math.round(d.p);
    // A flick carries on to the next page even when it stopped short of the sector's middle.
    const frac = d.p - Math.floor(d.p);
    if (Math.abs(d.vel) > 0.3 && frac > 0.06 && frac < 0.94) target = d.vel > 0 ? Math.ceil(d.p) : Math.floor(d.p);
    target = Math.max(0, Math.min(max, target));
    $('#pager').classList.remove('dragging');
    const track = $('#track');
    track.style.transition = 'transform .45s cubic-bezier(.2, .9, .25, 1)';
    requestAnimationFrame(() => { track.style.transform = `translateX(${-100 * target}%)`; });
    if (target !== current) go(target, { drag: true });
    $('#nav .bar').style.transition = '';
    placeBar(true);
    if (target !== d.from) {
      play('swish');
      bump(document.querySelectorAll('#nav button')[target]?.querySelector('span'), 1.18);
    }
  }

  // HOLD AND DRAG WITH THE MOUSE, like a finger on the phone: press anywhere on a page, pull
  // sideways and the pages follow the pointer 1:1; let go and they settle (a quick pull carries on
  // to the next page). It starts only once the pull is clearly sideways, so clicks, text selection
  // and dragging a task up or down to reorder it stay what they were.
  let md = null;
  const noDrag = t => t.closest('input, textarea, select, [contenteditable], .five-tabs, [data-no-swipe], video[controls], audio') || scrollsX(t);
  $('#pager').addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.pointerType === 'touch' || g || covered() || noDrag(e.target)) return;
    md = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false, lastX: e.clientX, lastT: performance.now() };
  });
  addEventListener('pointermove', e => {
    if (!md || e.pointerId !== md.id) return;
    const dx = e.clientX - md.x, dy = e.clientY - md.y;
    if (!md.on) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.4) { if (Math.abs(dy) > 14) md = null; return; }
      md.on = true; md.x = e.clientX;
      g = startDrag(performance.now()); g.mouse = true;
      getSelection()?.removeAllRanges();
      document.documentElement.classList.add('page-drag');
      try { $('#pager').setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }
    const now = performance.now(), max = PAGES.length - 1, w = $('#pager').clientWidth || 1;
    const step = -(e.clientX - md.lastX), dt = Math.max(8, now - md.lastT);
    md.lastX = e.clientX; md.lastT = now;
    g.vel = g.vel * 0.5 + (step / dt) * 0.5;
    let p = g.from - (e.clientX - md.x) / w;
    if (p < 0) p = -rubber(-p);
    if (p > max) p = max + rubber(p - max);
    g.p = p;
    $('#track').style.transform = `translateX(${-100 * p}%)`;
    placeBarAt(Math.max(0, Math.min(max, p)));
    const near = Math.max(0, Math.min(max, Math.round(p)));
    if (near !== current) go(near, { drag: true });
  });
  const endMouse = e => {
    if (!md || (e.pointerId !== undefined && e.pointerId !== md.id)) return;
    const was = md; md = null;
    if (!was.on) return;
    document.documentElement.classList.remove('page-drag');
    if (performance.now() - was.lastT > 120) g.vel = 0;   // held still before letting go: no flick
    settle();
    // the release must not also click whatever was under the pointer
    const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
    addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', eat, { capture: true }), 60);
  };
  addEventListener('pointerup', endMouse);
  addEventListener('pointercancel', endMouse);
  // A task row is draggable (up/down reorders it). Pulled sideways it is a page swipe instead, so
  // the browser's own drag must not start and swallow the pointer.
  addEventListener('dragstart', e => {
    if (!md) return;
    if (md.on || Math.abs(md.lastX - md.x) > Math.abs((md.lastY ?? md.y) - md.y)) return e.preventDefault();
    md = null;   // an up/down drag of a row: the browser's reorder drag takes over
  }, true);
  addEventListener('pointermove', e => { if (md && !md.on && e.pointerId === md.id) { md.lastX = e.clientX; md.lastY = e.clientY; } }, true);

  function fiveSweep(e, tabs, now) {
    // The Tasks capsule is drawn again after every pick, so its buttons are looked up each time;
    // LEFT / DONE at its end is a switch, not a stop on the walk.
    const which = tabs.matches('.tk-cap') ? '[data-filter]' : 'button';
    if (!g) {
      const on = [...tabs.querySelectorAll(which)].findIndex(b => b.classList.contains('on'));
      g = { kind: 'five', start: Math.max(0, on), acc: 0, last: now, timer: 0 };
    }
    const buttons = [...tabs.querySelectorAll(which)];
    g.last = now;
    g.acc += fingerDx(e);
    clearTimeout(g.timer);
    g.timer = setTimeout(() => { if (g?.kind === 'five') g = null; }, 240);
    const target = Math.max(0, Math.min(buttons.length - 1, g.start + Math.round(g.acc / (sweepWidth() / buttons.length))));
    if (!buttons[target].classList.contains('on')) buttons[target].click();
  }
}

/** The sweep as the fingers moved it: fingers right-to-left bring in the page on the right, which
 *  slides right-to-left with them (like a phone). The wheel reports it the other way round, so it is
 *  flipped; Settings > Behavior "Reverse swipe direction" (prefs.swipeClassic) restores the old way. */
function fingerDx(e) { return getState().prefs.swipeClassic ? e.deltaX : -e.deltaX; }

/** How far the track still moves when pulled past the first or the last page (in pages). */
function rubber(over) { return 0.18 * (1 - 1 / (over * 2.5 + 1)); }

/** The nav's white bar part-way between two labels while the fingers are between two pages. */
function placeBarAt(p) {
  const spans = [...document.querySelectorAll('#nav button span')];
  const a = spans[Math.floor(p)], b = spans[Math.min(spans.length - 1, Math.ceil(p))];
  if (!a || !b) return;
  const t = p - Math.floor(p);
  const bar = $('#nav .bar');
  bar.style.transition = 'none';
  bar.style.width = (a.offsetWidth + (b.offsetWidth - a.offsetWidth) * t + 22) + 'px';
  bar.style.transform = `translateX(${leftIn(a) + (leftIn(b) - leftIn(a)) * t - 11}px)`;
}

/** How far two fingers travel across this laptop's touchpad, in the page's own pixels. */
function sweepWidth() {
  const span = getState().prefs.swipeSpan || 900;
  return span / (appliedZoom || 1);
}

// The app lives in the tray for days: at midnight "today" has to move on by itself.
function watchDayChange() {
  let day = dayKey();
  setInterval(() => {
    const now = dayKey();
    if (now !== day) { day = now; renderPage(PAGES[current], false); }
  }, 30000);
}

boot();

/** Hovering a day on a chart shows its day and % at once (the SVG <title> tooltip never showed). */
(function wireChartTip() {
  const tip = document.createElement('div');
  tip.id = 'chart-tip';
  document.body.appendChild(tip);
  addEventListener('pointermove', e => {
    const hit = e.target.closest?.('.hit');
    if (!hit) { tip.classList.remove('on'); return; }
    tip.textContent = hit.querySelector('title')?.textContent || '';
    tip.style.left = e.clientX + 'px';
    tip.style.top = e.clientY + 'px';
    tip.classList.add('on');
  }, { passive: true });
})();
