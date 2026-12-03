// The name ("of ...") and the profile photo or video, the same on the laptop and on the phone -
// the laptop's half of the phone's sync/ProfileSync.kt (keep the two in step).
//
// Built like dreamsync.js: a pointer next to the sync manifests at users/{uid}/sync/profile and
// one file in Storage at users/{uid}/backup_media/profile/profile_<millis>.<jpg|png|webp|mp4>.
// The pointer carries TWO values, each with its own stamp, because they are changed apart (a name
// typed here must not undo a video set on the phone a minute earlier):
//   {updatedAt, chunkCount: 0, name, nameAt, file, fileAt, by}
// Every write is a MERGE of the half that changed. The newest change wins, per value. A photo up
// to 10 MB, an mp4 up to 40 MB; anything else stays on the device it was chosen on.
//
// What this laptop knows is kept in state.profileSync.
import { doc, onSnapshot, setDoc } from '../vendor/firebase.js';
import { put, remove, download } from './mediastore.js';
import { getState, update, onAnyChange } from './store.js';
import { initCloud, syncUser as cloudUser, firestore, onSyncUser as onUser } from './cloud.js';
import { firebaseConfig } from './firebase-config.js';

const NAME = /^profile_\d{10,16}\.(jpg|png|webp|mp4)$/;
const MAX_IMAGE = 10 * 1024 * 1024, MAX_VIDEO = 40 * 1024 * 1024, MAX_NAME = 40;
const EXT = { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', mp4: 'mp4' };
const TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4' };

let unsub = null, knownName = '', knownUri = null, applying = false, busy = Promise.resolve();
const mine = s => (s.profileSync ||= { nameAt: 0, nameDirty: false, nameSeen: 0, fileAt: 0, fileDirty: false, fileSeen: 0, file: '' });
const nameOf = s => (s.prefs.name || '').trim().slice(0, MAX_NAME);
const uriOf = s => s.profile?.mediaUri || null;
const pointer = uid => doc(firestore(), 'users', uid, 'sync', 'profile');
const path = (uid, file) => `users/${uid}/backup_media/profile/${file}`;
const queue = fn => (busy = busy.then(fn).catch(e => console.warn('profile sync', e?.code || e?.message || e)));

async function pushName() {
  const user = cloudUser(); if (!user) return;
  const s = getState(), at = mine(s).nameAt || Date.now();
  await setDoc(pointer(user.uid), { updatedAt: at, chunkCount: 0, name: nameOf(s), nameAt: at, by: 'laptop', v: 1 }, { merge: true });
  update(x => { Object.assign(mine(x), { nameDirty: false, nameAt: at, nameSeen: at }); }, { silent: true });
}

function pullName(at, name) {
  const c = mine(getState());
  if (c.nameDirty && c.nameAt >= at) return;
  applying = true;
  try {
    knownName = String(name || '').trim().slice(0, MAX_NAME);
    update(s => { s.prefs.name = knownName; Object.assign(mine(s), { nameDirty: false, nameSeen: at }); });
  } finally { applying = false; }
}

async function pushMedia() {
  const user = cloudUser(); if (!user) return;
  const s = getState(), c = { ...mine(s) }, uri = uriOf(s);
  const at = c.fileAt || Date.now();
  let file = '';
  if (uri) {
    const ext = EXT[(uri.split('.').pop() || '').toLowerCase()];
    const bytes = ext ? new Uint8Array(await (await fetch(uri)).arrayBuffer()) : null;
    const allowed = bytes && bytes.length > 0 && bytes.length <= (ext === 'mp4' ? MAX_VIDEO : MAX_IMAGE);
    if (!allowed) {   // too big or a format the phone does not take (gif, webm, mov): it stays here
      update(x => { mine(x).fileDirty = false; }, { silent: true });
      return;
    }
    file = `profile_${at}.${ext}`;
    await put(path(user.uid, file), bytes, TYPE[ext], uri);
  }
  await setDoc(pointer(user.uid), { updatedAt: at, chunkCount: 0, file, fileAt: at, by: 'laptop', v: 1 }, { merge: true });
  if (c.file && c.file !== file) { try { await remove(path(user.uid, c.file)); } catch (_) { /* already gone */ } }
  update(x => { Object.assign(mine(x), { fileDirty: false, fileAt: at, fileSeen: at, file }); }, { silent: true });
}

async function pullMedia(at, file) {
  const user = cloudUser(); if (!user) return;
  const c = mine(getState());
  if (c.fileDirty && c.fileAt >= at) return;
  let uri = null;
  if (file) {
    if (!NAME.test(file)) return;
    const url = `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(path(user.uid, file))}?alt=media`;
    uri = await download(window.desktop.profileDownload, url);
    if (!uri) return;   // not there yet / offline: the next snapshot or start tries again
  }
  applying = true;
  try {
    knownUri = uri;
    update(s => {
      s.profile = { mediaUri: uri, mediaIsVideo: !!file && file.endsWith('.mp4') };
      Object.assign(mine(s), { fileDirty: false, fileSeen: at, file: file || '' });
    });
  } finally { applying = false; }
}

function onPointer(snap) {
  const d = snap.exists() ? snap.data() : {};
  const nameAt = d.nameAt || 0, fileAt = d.fileAt || 0;
  queue(async () => {
    const s = getState(), c = mine(s);
    if (c.nameDirty && c.nameAt >= nameAt) await pushName();
    else if (!nameAt && nameOf(s)) await pushName();          // a name from before this feature
    else if (nameAt > (c.nameSeen || 0)) pullName(nameAt, d.name);
  });
  queue(async () => {
    const s = getState(), c = mine(s);
    if (c.fileDirty && c.fileAt >= fileAt) await pushMedia();
    else if (!fileAt && uriOf(s)) await pushMedia();          // a picture from before this feature
    else if (fileAt > (c.fileSeen || 0)) await pullMedia(fileAt, d.file || '');
  });
}

export function startProfileSync() {
  if (!window.desktop?.profileDownload) return;
  initCloud();
  knownName = nameOf(getState()); knownUri = uriOf(getState());
  // Settings changes the name or the picture: that is a local change to send.
  onAnyChange(s => {
    if (applying) return;
    const name = nameOf(s), uri = uriOf(s);
    if (name !== knownName) {
      knownName = name;
      Object.assign(mine(s), { nameAt: Date.now(), nameDirty: true });
      if (cloudUser()) queue(pushName);
    }
    if (uri !== knownUri) {
      knownUri = uri;
      Object.assign(mine(s), { fileAt: Date.now(), fileDirty: true });
      if (cloudUser()) queue(pushMedia);
    }
  });
  onUser(u => {
    unsub?.(); unsub = null;
    if (u) unsub = onSnapshot(pointer(u.uid), onPointer, e => console.warn('profile listen', e?.code || e?.message));
  });
}
