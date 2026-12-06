// Firebase for the laptop: one app, one signed-in user (the same Google account as the phone),
// one Firestore. Sign-in itself happens in the user's browser (see main.js "auth:google").
import {
  initializeApp, initializeAuth, indexedDBLocalPersistence, GoogleAuthProvider,
  signInWithCredential, onAuthStateChanged, signOut, initializeFirestore,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, deleteUser,
  getFunctions, httpsCallable, doc, getDoc, setDoc, collection, getDocs, deleteDoc, getStorage, storageRef, listAll, deleteObject
} from '../vendor/firebase.js';
import { firebaseConfig } from './firebase-config.js';

let app = null, auth = null, db = null;
let user = null;
const listeners = new Set();

export function initCloud() {
  if (app) return;
  app = initializeApp(firebaseConfig);
  auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
  db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  onAuthStateChanged(auth, u => { user = u; listeners.forEach(fn => fn(u)); syncListeners.forEach(fn => fn(syncUser())); if (u) deviceCheck(); });
}

export const cloudUser = () => user;
export const firestore = () => db;
export function onUser(fn) { listeners.add(fn); fn(user); return () => listeners.delete(fn); }

/**
 * FULL PRIVACY MODE (prefs.privacyMode, this laptop only). The account stays signed in - Pro is
 * still read from it - but every module that carries the person's data (sync, settings, theme,
 * profile, dream, journal media, Evolve, cloud dictation) asks syncUser(), which is null while the
 * mode is on: nothing they write, record or attach leaves this laptop and nothing is scanned.
 * Deleting what is already in the cloud still works (it uses the real cloudUser).
 */
let privacy = false;
const syncListeners = new Set();
export const syncUser = () => (privacy ? null : user);
export const privacyMode = () => privacy;
/**
 * WHAT WAS MADE IN PRIVATE STAYS PRIVATE: every stretch the mode was on ([from, to], to 0 = still
 * on, prefs.privacyWindows), and a file born inside one is never uploaded - not even after the mode
 * is off. Text syncs again; the files stay here. A file's birth is the 13-digit time in its name
 * (media://<millis>-..., evo_<millis>.jpg). mediastore.put asks this.
 */
let windows = [];
export function setPrivacyWindows(w) { windows = Array.isArray(w) ? w : []; }
export function madeWhilePrivate(src) {
  const m = /(\d{13})/.exec(String(src || ''));
  if (!m) return false;
  const t = +m[1];
  return windows.some(([a, b]) => t >= a && (!b || t <= b));
}
export function onSyncUser(fn) { syncListeners.add(fn); fn(syncUser()); return () => syncListeners.delete(fn); }
export function setPrivacyMode(on) {
  if (!!on === privacy) return;
  privacy = !!on;
  syncListeners.forEach(fn => fn(syncUser()));
}

/** Opens the browser sign-in, waits for the Google token, signs this app in with it. */
export async function signInWithGoogle() {
  initCloud();
  if (!window.desktop?.googleSignIn) throw new Error('Sign-in works in the installed app.');
  const tokens = await window.desktop.googleSignIn();
  if (!tokens) return null;
  const cred = GoogleAuthProvider.credential(tokens.idToken, tokens.accessToken);
  const result = await signInWithCredential(auth, cred);
  return result.user;
}

export async function signOutCloud() {
  if (auth) await signOut(auth);
}

// ---------- Email and password (the phone's LoginActivity) ----------
/** Firebase's error codes as the phone words them (AuthMessage). */
export function authMessage(e) {
  const c = String(e?.code || '');
  if (c.includes('invalid-email')) return 'That does not look like an email address.';
  if (c.includes('weak-password')) return 'Passwords are at least 6 characters.';
  if (c.includes('email-already-in-use')) return 'That email already has an account. Log in instead.';
  if (c.includes('user-not-found') || c.includes('wrong-password') || c.includes('invalid-credential')) return 'Wrong email or password.';
  if (c.includes('too-many-requests')) return 'Too many tries. Wait a minute and try again.';
  if (c.includes('network')) return 'No connection - check the internet and try again.';
  if (c.includes('requires-recent-login')) return 'For safety this needs a fresh sign-in. Sign out, sign back in, and try again.';
  return e?.message || 'Something went wrong.';
}
export async function signInWithEmail(email, password) { initCloud(); return (await signInWithEmailAndPassword(auth, email, password)).user; }
export async function signUpWithEmail(email, password) { initCloud(); return (await createUserWithEmailAndPassword(auth, email, password)).user; }
export async function sendReset(email) { initCloud(); await sendPasswordResetEmail(auth, email); }
/** How this account signs in: 'google' or 'password'. */
export const signInMethod = () => (user?.providerData || []).some(p => p.providerId === 'password') ? 'password' : 'google';

/**
 * Deletes the account and everything stored under it - synced data, backups, uploaded media -
 * the cloud data FIRST, then the sign-in (AuthRepository.deleteAccount: once the account is gone
 * nothing is allowed to delete its data any more). What is on this laptop stays.
 */
export async function deleteAccountEverywhere() {
  await wipeCloudData();
  await deleteUser(user);
}

/**
 * Everything stored under the account - synced data, backups, uploaded media. The sign-in stays.
 * profile: false leaves the small users/{uid} document (only "last seen") - the account lives on.
 */
export async function wipeCloudData({ profile = true } = {}) {
  if (!user) throw new Error('Not logged in.');
  const uid = user.uid;
  // Friends (score, links, notes, invites) lives on the server too and goes first; nothing to wipe when it was never used.
  try { await httpsCallable(getFunctions(app, 'europe-west1'), 'friends')({ action: 'erase' }); try { localStorage.removeItem('friends_on'); localStorage.removeItem('friends_seen'); localStorage.removeItem('friends_invite'); } catch { /* ignore */ } }
  catch (e) { if (localStorage.getItem('friends_on') === '1') throw e; }
  // R2 first: it needs the account signed in, and nothing below depends on it.
  await (await import('./mediastore.js')).wipeR2();
  for (const name of ['tasks', 'backups', 'sync']) {
    const snap = await getDocs(collection(db, 'users', uid, name));
    for (const d of snap.docs) await deleteDoc(d.ref);
  }
  if (profile) await deleteDoc(doc(db, 'users', uid));
  const storage = getStorage(app);
  const wipe = async r => { const l = await listAll(r); for (const it of l.items) await deleteObject(it); for (const p of l.prefixes) await wipe(p); };
  try { await wipe(storageRef(storage, `users/${uid}`)); } catch (e) { if (!String(e?.code || '').includes('not-found')) throw e; }
}

/**
 * The phone's cloud backup (CloudBackupRepository.restoreAllData): users/{uid}/backups/latest is
 * either the payload itself (older phones) or a manifest pointing at chunk_0..n documents whose
 * "data" strings join into one JSON. Returns { updatedAt, text } or null when there is none.
 */
export async function fetchPhoneBackup() {
  if (!user) throw new Error('Sign in first.');
  const col = collection(db, 'users', user.uid, 'backups');
  const head = await getDoc(doc(col, 'latest'));
  if (!head.exists()) return null;
  const h = head.data();
  if (h.format === 'chunked-v1' && h.chunkCount) {
    let text = '';
    for (let i = 0; i < h.chunkCount; i++) {
      const c = await getDoc(doc(col, `chunk_${i}`));
      const part = c.exists() ? c.data().data : null;
      if (typeof part !== 'string') throw new Error('Part of the cloud backup is missing.');
      text += part;
    }
    return { updatedAt: h.updatedAt || 0, text };
  }
  return { updatedAt: h.updatedAt || 0, text: JSON.stringify({ preferences: h.preferences, roomStats: h.roomStats }) };
}

/** Consent to offers by e-mail (users/{uid}.marketingOptIn) - the same field the phone switch writes. */
export async function getOffersOptIn() {
  if (!user) return false;
  return (await getDoc(doc(db, "users", user.uid))).get("marketingOptIn") === true;
}
export async function setOffersOptIn(on) {
  if (!user) return;
  await setDoc(doc(db, "users", user.uid), { marketingOptIn: !!on, marketingOptInAt: Date.now() }, { merge: true });
}

/**
 * Device bans (functions deviceCheck): a ban covers this Windows install, not just the e-mail.
 * Banned - this account, or a new one on a banned machine - means signed out at once; nothing on
 * the laptop is deleted.
 */
async function deviceCheck() {
  try {
    const deviceId = await window.desktop?.deviceId?.();
    if (!deviceId) return;
    const r = await httpsCallable(getFunctions(app, "europe-west1"), "deviceCheck")({ deviceId, platform: "windows" });
    if (r.data && r.data.banned) {
      await signOut(auth);
      alert("This account has been banned for breaking the Terms of Service.");
    }
  } catch (e) { console.warn("deviceCheck", e && e.message); }
}

/**
 * FRIENDS (functions/lib/friends.js). The laptop never reads another person's data: it asks the
 * `friends` function, and writes only its OWN score document (users/{uid}/friendscore/today).
 */
export async function callFriends(data) {
  if (!user) throw new Error('Sign in first');
  return (await httpsCallable(getFunctions(app, "europe-west1"), "friends")(data)).data;
}
export async function publishFriendScore(fields) {
  if (!user) return;
  await setDoc(doc(db, "users", user.uid, "friendscore", "today"), fields);
}

/** Shared pages (Cloud Function `shares`): share / setrole / adopt / unshare / leave / list. */
export async function callShares(data) {
  if (!user) throw new Error('Sign in first');
  return (await httpsCallable(getFunctions(app, "europe-west1"), "shares")(data)).data;
}
