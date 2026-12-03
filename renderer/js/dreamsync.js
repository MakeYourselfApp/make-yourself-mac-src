// YOUR DREAM's photo or video, the same on the laptop and on the phone - the laptop's half of the
// phone's sync/DreamSync.kt (keep the two in step).
//
// sync.js carries text. The dream picture is one FILE, so it travels differently:
//   - the file sits in Storage at users/{uid}/dream/dream_<millis>.<jpg|png|webp|mp4>, one at a
//     time (the previous one is deleted when a new one goes up);
//   - a pointer sits next to the sync manifests at users/{uid}/sync/dream:
//     {updatedAt, chunkCount: 0, file, by}. An empty `file` means "the dream has no picture".
// The newest change wins. A photo up to 10 MB syncs for every signed-in account, a video (mp4, up
// to 60 MB) only on Pro; anything over the line stays on the device it was added on.
//
// What this laptop knows is kept in state.dream.cloud = { seen, localAt, dirty, file }.
import { doc, onSnapshot, setDoc } from '../vendor/firebase.js';
import { put, remove, download } from './mediastore.js';
import { getState, update, onAnyChange } from './store.js';
import { initCloud, syncUser as cloudUser, firestore, onSyncUser as onUser } from './cloud.js';
import { firebaseConfig } from './firebase-config.js';

const NAME = /^dream_\d{10,16}\.(jpg|png|webp|mp4)$/;
const MAX_IMAGE = 10 * 1024 * 1024, MAX_VIDEO = 60 * 1024 * 1024;
const EXT = { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', mp4: 'mp4' };
const TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4' };

let unsub = null, known = null, applying = false, busy = Promise.resolve();
const cloudOf = s => (s.dream.cloud ||= { seen: 0, localAt: 0, dirty: false, file: '' });
const pointer = uid => doc(firestore(), 'users', uid, 'sync', 'dream');
const queue = fn => (busy = busy.then(fn).catch(e => console.warn('dream sync', e?.code || e?.message || e)));

async function push() {
  const user = cloudUser(); if (!user) return;
  const d = getState().dream, c = { ...cloudOf(getState()) };
  const at = c.localAt || Date.now();
  let file = '';
  if (d.imageUri) {
    const ext = EXT[(d.imageUri.split('.').pop() || '').toLowerCase()];
    const bytes = ext ? new Uint8Array(await (await fetch(d.imageUri)).arrayBuffer()) : null;
    const video = ext === 'mp4';
    const allowed = bytes && bytes.length > 0 && (video ? bytes.length <= MAX_VIDEO : bytes.length <= MAX_IMAGE);
    if (!allowed) {   // too big or another format: it stays on this laptop
      update(s => { cloudOf(s).dirty = false; }, { silent: true });
      return;
    }
    file = `dream_${at}.${ext}`;
    await put(`users/${user.uid}/dream/${file}`, bytes, TYPE[ext], d.imageUri);
  }
  await setDoc(pointer(user.uid), { updatedAt: at, chunkCount: 0, file, by: 'laptop', v: 1 });
  if (c.file && c.file !== file) { try { await remove(`users/${user.uid}/dream/${c.file}`); } catch (_) { /* already gone */ } }
  update(s => { Object.assign(cloudOf(s), { dirty: false, seen: at, file }); }, { silent: true });
}

async function pull(at, file) {
  const user = cloudUser(); if (!user) return;
  const c = cloudOf(getState());
  if (c.dirty && c.localAt >= at) return;
  let uri = null;
  if (file) {
    if (!NAME.test(file)) return;
    const url = `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(`users/${user.uid}/dream/${file}`)}?alt=media`;
    const bytes = await download(window.desktop.dreamDownload, url);
    if (!bytes) return;   // not there yet / offline: the next snapshot or start tries again
    uri = await window.desktop.saveMedia(bytes, '.' + file.split('.').pop());
  }
  applying = true;
  try {
    update(s => {
      s.dream.imageUri = uri; s.dream.video = !!file && file.endsWith('.mp4'); s.dream.ratio = null;
      Object.assign(cloudOf(s), { dirty: false, seen: at, file: file || '' });
    });
    known = uri;
  } finally { applying = false; }
}

function onPointer(snap) {
  const at = snap.exists() ? (snap.data().updatedAt || 0) : 0;
  const file = snap.exists() ? (snap.data().file || '') : '';
  queue(async () => {
    const s = getState(), c = cloudOf(s);
    if (c.dirty && c.localAt >= at) return push();
    if (!snap.exists() && s.dream.imageUri) return push();   // a picture from before this feature
    if (at > (c.seen || 0)) return pull(at, file);
  });
}

export function startDreamSync() {
  if (!window.desktop?.dreamDownload) return;
  initCloud();
  known = getState().dream.imageUri || null;
  // The Motivation page sets or deletes the picture: that is a local change to send.
  onAnyChange(s => {
    const now = s.dream.imageUri || null;
    if (applying || now === known) return;
    known = now;
    Object.assign(cloudOf(s), { localAt: Date.now(), dirty: true });
    if (cloudUser()) queue(push);
  });
  onUser(u => {
    unsub?.(); unsub = null;
    if (u) unsub = onSnapshot(pointer(u.uid), onPointer, e => console.warn('dream listen', e?.code || e?.message));
  });
}
