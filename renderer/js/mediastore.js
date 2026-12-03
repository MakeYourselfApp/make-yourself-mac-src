// WHERE AN ACCOUNT'S FILES LIVE: Firebase Storage or Cloudflare R2 (R2_MIGRATION_PLAN.md).
// The phone's half is sync/MediaStore.kt - keep the two in step.
//
// users/{uid}.mediaStore says which: "r2" or anything else (= Firebase). Only the server's
// migration sets it, after it has copied the account's files over.
//   - WRITE goes where the flag points.
//   - READ on an R2 account tries R2 first and falls back to Firebase, so a file nobody copied yet
//     (an old app version still uploading to Firebase) still opens.
//   - DELETE on an R2 account clears both places.
// R2 is reached only through the `mediaUrl` function, which hands out one presigned URL per file;
// this app never holds an R2 key.
import {
  getStorage, storageRef, uploadBytes, deleteObject, listAll, doc, getDoc, getFunctions, httpsCallable,
} from '../vendor/firebase.js';
import { cloudUser, firestore, privacyMode, madeWhilePrivate } from './cloud.js';

let mode = { uid: null, at: 0, r2: false };
/** True when this account's files live in R2 (cached for five minutes). */
export async function onR2() {
  const user = cloudUser();
  if (!user) return false;
  if (mode.uid === user.uid && Date.now() - mode.at < 300000) return mode.r2;
  try {
    const d = await getDoc(doc(firestore(), 'users', user.uid));
    mode = { uid: user.uid, at: Date.now(), r2: d.exists() && d.data().mediaStore === 'r2' };
  } catch (_) { mode = { uid: user.uid, at: Date.now(), r2: mode.uid === user.uid && mode.r2 }; }
  return mode.r2;
}

/** Forget the cached flag (after the account was moved, or on sign-out). */
export function forgetMode() { mode = { uid: null, at: 0, r2: false }; }

const call = (data) => httpsCallable(getFunctions(undefined, 'europe-west1'), 'mediaUrl', { timeout: 60000 })(data).then(r => r.data);

/** Uploads [bytes] to [path] (users/<uid>/...). Throws when refused, like uploadBytes does. */
export async function put(path, bytes, type, src) {
  // the last door: nothing while the mode is on, and never a file made while it was on
  if (privacyMode() || madeWhilePrivate(src)) throw new Error('Full Privacy Mode: this file stays on the laptop');
  if (!(await onR2())) return uploadBytes(storageRef(getStorage(), path), bytes, { contentType: type });
  const { url } = await call({ op: 'put', path, size: bytes.length, contentType: type });
  if (!(await window.desktop.r2Put(url, bytes, type))) throw new Error('r2 upload failed');
}

/**
 * Downloads a file through one of main.js's checked download handlers ([fn] = e.g.
 * window.desktop.dreamDownload). [fbUrl] is the file's Firebase URL: what the handler checks, and
 * where the path is read from.
 */
export async function download(fn, fbUrl) {
  const user = cloudUser();
  const path = decodeURIComponent((/\/o\/([^?]+)\?alt=media$/.exec(fbUrl) || [])[1] || '');
  if (await onR2()) {
    try {
      const { url } = await call({ op: 'get', path });
      const got = await fn(fbUrl, { r2: url });
      if (got) return got;
    } catch (_) { /* fall back to Firebase */ }
  }
  return fn(fbUrl, await user.getIdToken());
}

/** Removes [path]. A file that is already gone is not an error. */
export async function remove(path) {
  if (await onR2()) await call({ op: 'delete', path });
  try { await deleteObject(storageRef(getStorage(), path)); }
  catch (e) { if (!String(e?.code || '').includes('not-found')) throw e; }
}

/** The file names directly under [dir] (no sub-folders): union of both places on an R2 account. */
export async function list(dir) {
  const names = new Set();
  if (await onR2()) for (const it of (await call({ op: 'list', path: dir })).items) names.add(it.name);
  try { for (const r of (await listAll(storageRef(getStorage(), dir))).items) names.add(r.name); }
  catch (e) { if (!(await onR2())) throw e; }
  return [...names];
}

/**
 * Everything under users/<uid>/ in R2 (the Firebase half is wiped by the caller). Not gated on the
 * flag: a wipe must not leave files behind because users/{uid} was already gone.
 */
export async function wipeR2() {
  await call({ op: 'wipe' });
}
