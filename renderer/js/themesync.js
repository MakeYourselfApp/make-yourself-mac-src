// THE SAME THEME ON THE LAPTOP AND ON THE PHONE: the colour style, Your Style's colour, the look,
// every Liquid Glass setting and the five colour switches. The laptop's half of the phone's
// sync/ThemeSync.kt (keep the two in step).
//
// One small document next to the sync manifests, users/{uid}/sync/theme:
// {updatedAt, chunkCount: 0, by, v, theme} - shaped like a manifest so the deployed rules accept
// it. `theme` is one JSON string in THIS app's names; the phone translates. The newest change
// wins, as in dreamsync.js.
//
// THE PICTURE BEHIND THE GLASS travels too, as a file: Storage users/{uid}/backup_media/theme/
// glass_<millis>.<jpg|png|webp> (a path the deployed rules already allow), its name in the theme as
// `glassImageFile`. The device that chose the picture uploads it; the other downloads it when the
// name it sees is not the one it has. prefs.glassImageFile is the cloud name of the picture this
// laptop shows, prefs.glassImageOf the local picture that name belongs to.
//
// What this laptop knows is kept in state.prefs.themeSync = { seen, localAt, dirty }.
import { doc, onSnapshot, setDoc } from '../vendor/firebase.js';
import { put, remove, download } from './mediastore.js';
import { firebaseConfig } from './firebase-config.js';
import { getState, update, onAnyChange } from './store.js';
import { initCloud, syncUser as cloudUser, firestore, onSyncUser as onUser } from './cloud.js';

const GLASS = ['glassBg', 'glassPalette', 'glassHue', 'glassSat', 'glassBlur', 'glassMotion', 'glassShade', 'glassTiles',
  'glassHead', 'glassInk', 'glassDim', 'glassRim', 'glassLine'];
const TONES = ['head', 'ink', 'dim', 'rim', 'line'];
const WGB = ['white', 'grey', 'black'];

// "SAME BACKGROUND ON THE PHONE" OFF (prefs.glassSyncPicture === 'off'): what is behind the glass -
// the picture, Black / Colour / Picture, its blur and its brightness - is this laptop's own. It is
// then neither sent nor taken: this laptop passes on the values it last RECEIVED for those keys
// (prefs.themeRemotePic), so its other changes never drag its background onto the phone.
const PICKEYS = ['glassBg', 'glassBlur', 'glassShade', 'glassImageFile'];
const ownPic = p => p.glassSyncPicture === 'off';

let unsub = null, known = '', applying = false, wasOwn = false, busy = Promise.resolve();
const meta = s => (s.prefs.themeSync ||= { seen: 0, localAt: 0, dirty: false });
const pointer = uid => doc(firestore(), 'users', uid, 'sync', 'theme');
const queue = fn => (busy = busy.then(fn).catch(e => console.warn('theme sync', e?.code || e?.message || e)));

/** This laptop's theme as one string - the same keys in the same order every time. */
function pack(p) {
  const tone = v => (WGB.includes(v) ? v : 'auto');
  const o = {
    style: p.colorStyle || 'dark', customColor: p.customColor || '', look: p.look === 'pro' ? 'pro' : 'default',
    glassBg: p.glassBg || 'colour', glassPalette: p.glassPalette || 'graphite',
    glassHue: Number.isFinite(p.glassHue) ? p.glassHue : 222, glassSat: Number.isFinite(p.glassSat) ? p.glassSat : 45,
    glassBlur: Number.isFinite(p.glassBlur) ? p.glassBlur : 9, glassMotion: p.glassMotion !== false,
    glassShade: ['natural', 'bright'].includes(p.glassShade) ? p.glassShade : 'dim', glassTiles: p.glassTiles === 'glass' ? 'glass' : 'clear',
    glassHead: tone(p.glassHead), glassInk: tone(p.glassInk), glassDim: tone(p.glassDim), glassRim: tone(p.glassRim), glassLine: tone(p.glassLine),
    // Only once the picture on screen is the one that name stands for (see uploadPicture).
    glassImageFile: p.glassImage && p.glassImageOf === p.glassImage ? (p.glassImageFile || '') : '',
    tones: {}
  };
  for (const st of ['custom', 'wb']) {
    o.tones[st] = {};
    for (const k of TONES) if (WGB.includes(p.tones?.[st]?.[k])) o.tones[st][k] = p.tones[st][k];
  }
  if (ownPic(p) && p.themeRemotePic) for (const k of PICKEYS) if (k in p.themeRemotePic) o[k] = p.themeRemotePic[k];
  return JSON.stringify(o);
}

/** The phone's theme, written into this laptop's preferences. */
function unpack(p, json) {
  const o = JSON.parse(json);
  if (['dark', 'white', 'red', 'gray', 'wb', 'glass', 'custom'].includes(o.style)) p.colorStyle = o.style;
  if (/^#[0-9a-f]{6}$/i.test(o.customColor || '')) p.customColor = o.customColor;
  if (o.look) p.look = o.look === 'pro' ? 'pro' : 'default';
  for (const k of GLASS) if (k in o && !(ownPic(p) && PICKEYS.includes(k))) p[k] = o[k];
  p.themeRemotePic = Object.fromEntries(PICKEYS.filter(k => k in o).map(k => [k, o[k]]));
  if (o.tones) {
    p.tones ||= {};
    for (const st of ['custom', 'wb']) {
      p.tones[st] = {};
      for (const k of TONES) if (WGB.includes(o.tones[st]?.[k])) p.tones[st][k] = o.tones[st][k];
    }
  }
}

const PIC = /^glass_\d{10,16}\.(jpg|png|webp)$/;
const PIC_EXT = { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp' };
const PIC_TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const picPath = (uid, name) => `users/${uid}/backup_media/theme/${name}`;

/** A picture chosen on this laptop that the cloud does not have yet goes up before the theme does. */
async function uploadPicture(user) {
  const p = getState().prefs;
  if (ownPic(p) || !p.glassImage || p.glassImageOf === p.glassImage) return;
  const ext = PIC_EXT[(p.glassImage.split('.').pop() || '').toLowerCase()];
  if (!ext) return;
  const bytes = new Uint8Array(await (await fetch(p.glassImage)).arrayBuffer());
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) return;   // too big: it stays on this laptop
  const name = `glass_${Date.now()}.${ext}`, old = p.glassImageFile, local = p.glassImage;
  await put(picPath(user.uid, name), bytes, PIC_TYPE[ext], p.glassImage);
  applying = true;
  try { update(s => { s.prefs.glassImageFile = name; s.prefs.glassImageOf = local; }, { silent: true }); } finally { applying = false; }
  if (old && old !== name) { try { await remove(picPath(user.uid, old)); } catch (_) { /* already gone */ } }
}

/** The phone chose a picture this laptop does not have: fetch it. Returns the prefs to set, or null. */
async function downloadPicture(user, name) {
  if (!PIC.test(name || '') || name === getState().prefs.glassImageFile || !window.desktop?.themeDownload) return null;
  const url = `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(`users/${user.uid}/backup_media/theme/${name}`)}?alt=media`;
  const uri = await download(window.desktop.themeDownload, url);
  return uri ? { glassImage: uri, glassImageFile: name, glassImageOf: uri } : null;
}

async function push() {
  const user = cloudUser(); if (!user) return;
  try { await uploadPicture(user); } catch (e) { console.warn('theme picture upload', e?.code || e?.message || e); }
  const s = getState(), m = meta(s);
  const at = m.localAt || Date.now();
  const theme = pack(s.prefs);
  await setDoc(pointer(user.uid), { updatedAt: at, chunkCount: 0, theme, by: 'laptop', v: 1 });
  known = theme;
  const sent = JSON.parse(theme);
  update(x => { Object.assign(meta(x), { dirty: false, seen: at }); x.prefs.themeRemotePic = Object.fromEntries(PICKEYS.map(k => [k, sent[k]])); }, { silent: true });
}

async function pull(at, theme) {
  const m = meta(getState());
  if (m.dirty && m.localAt >= at) return;
  let pic = null;
  try { if (!ownPic(getState().prefs)) pic = await downloadPicture(cloudUser(), JSON.parse(theme).glassImageFile); } catch (e) { console.warn('theme picture download', e?.code || e?.message || e); }
  applying = true;
  try {
    update(s => { unpack(s.prefs, theme); if (pic) Object.assign(s.prefs, pic); Object.assign(meta(s), { dirty: false, seen: at }); });
    known = pack(getState().prefs);
  } finally { applying = false; }
  // The other device had no picture to name, this one has: say so, or it never gets it.
  const mine = JSON.parse(known).glassImageFile, theirs = JSON.parse(theme).glassImageFile || '';
  const p = getState().prefs;
  if (!ownPic(p) && ((mine && mine !== theirs) || (p.glassImage && p.glassImageOf !== p.glassImage))) {
    update(s => { Object.assign(meta(s), { localAt: Date.now(), dirty: true }); }, { silent: true });
    return push();
  }
}

function onPointer(snap) {
  if (snap.metadata?.hasPendingWrites) return;
  const at = snap.exists() ? (snap.data().updatedAt || 0) : 0;
  const theme = snap.exists() ? (snap.data().theme || '') : '';
  queue(async () => {
    const m = meta(getState());
    if (m.dirty && m.localAt >= at) return push();
    // Nothing up there yet: whichever device comes first says what the theme is.
    if (!snap.exists()) { update(s => { meta(s).localAt = Date.now(); }, { silent: true }); return push(); }
    if (at > (m.seen || 0) && theme) return pull(at, theme);
    // A picture chosen before pictures travelled: send it once.
    const p = getState().prefs;
    if (!ownPic(p) && p.glassImage && p.glassImageOf !== p.glassImage) { update(s => { meta(s).localAt = Date.now(); }, { silent: true }); return push(); }
  });
}

/** The switch went back ON: take what the other device has behind the glass (its picture included). */
async function adoptRemote() {
  const remote = getState().prefs.themeRemotePic, user = cloudUser();
  if (!remote || !user) return;
  let pic = null;
  try { pic = await downloadPicture(user, remote.glassImageFile); } catch (e) { console.warn('theme picture download', e?.code || e?.message || e); }
  applying = true;
  try {
    update(s => { for (const k of ['glassBg', 'glassBlur', 'glassShade']) if (k in remote) s.prefs[k] = remote[k]; if (pic) Object.assign(s.prefs, pic); });
    known = pack(getState().prefs);
  } finally { applying = false; }
}

export function startThemeSync() {
  initCloud();
  known = pack(getState().prefs);
  wasOwn = ownPic(getState().prefs);
  // Settings changed something about the look: that is a local change to send.
  onAnyChange(s => {
    if (applying) return;
    const own = ownPic(s.prefs);
    if (wasOwn && !own && s.prefs.themeRemotePic) { wasOwn = own; queue(adoptRemote); return; }
    // Just switched OFF with nothing remembered yet: what was shared until now is what stays shared.
    if (own && !wasOwn && !s.prefs.themeRemotePic && known) { const k0 = JSON.parse(known); s.prefs.themeRemotePic = Object.fromEntries(PICKEYS.map(k => [k, k0[k]])); }
    wasOwn = own;
    const now = pack(s.prefs);
    if (now === known) return;
    known = now;
    Object.assign(meta(s), { localAt: Date.now(), dirty: true });
    if (cloudUser()) queue(push);
  });
  onUser(u => {
    unsub?.(); unsub = null;
    if (u) unsub = onSnapshot(pointer(u.uid), onPointer, e => console.warn('theme listen', e?.code || e?.message));
  });
}
