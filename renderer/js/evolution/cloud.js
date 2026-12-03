// EVOLUTION IN THE CLOUD (Pro) - the phone's EvolutionCloud against the SAME folder,
// users/{uid}/evolution/evo_<millis>.jpg. That shared folder is what makes phone and laptop one
// collection: a photo taken on either comes down to the other on the next sync.
//
// The laptop keeps its own copy (the film and the grid read local files). A sync:
//   1. carries out deletions made here (tombstones) first, so step 3 cannot resurrect them;
//   2. lists what is up there;
//   3. downloads what is up there and not here (through main.js - see evo:download);
//   4. uploads what is here and not up there.
// Like the phone, a photo missing from the cloud is NEVER taken as "deleted elsewhere": when Pro
// lapses the server clears the folder, and that must not wipe anyone's laptop.
import { put, remove, download, list } from '../mediastore.js';
import { initCloud, syncUser as cloudUser } from '../cloud.js';
import { isPro } from '../pro.js';
import { firebaseConfig } from '../firebase-config.js';
import { E, set, all, refresh, adopt } from './store.js';

const NAME = /^evo_\d{10,16}\.jpg$/;
let running = null;
let syncing = false;

export const available = () => isPro() && !!cloudUser();

/** 'free' | 'signed-out' | 'syncing' | 'error' | 'pending' | 'ok' - the settings line. */
export function state() {
  if (!isPro()) return 'free';
  if (!cloudUser()) return 'signed-out';
  if (syncing) return 'syncing';
  if (E().lastError) return 'error';
  return pendingCount() > 0 ? 'pending' : 'ok';
}
export const pendingCount = () => { const up = new Set(E().uploaded || []); return all().filter(p => !up.has(p.name)).length; };
export const uploadedCount = () => { const up = new Set(E().uploaded || []); return all().filter(p => up.has(p.name)).length; };

/** Resolves with how many photos came down (so a screen can redraw). Never throws. */
export function sync() {
  if (!available() || !window.desktop?.evo) return Promise.resolve(0);
  if (running) return running.then(() => sync());
  running = run().finally(() => { running = null; syncing = false; });
  return running;
}

async function run() {
  syncing = true;
  initCloud();
  const user = cloudUser();
  const dir = `users/${user.uid}/evolution`;
  let restored = 0;
  try {
    // 1. Deletions first.
    const tomb = new Set(E().tombstones || []);
    for (const name of [...tomb]) {
      try { await remove(`${dir}/${name}`); tomb.delete(name); }
      catch (_) { /* next time */ }
    }
    set(e => { e.tombstones = [...tomb]; });

    // 2. What is up there.
    const remote = new Set(await list(dir));
    await refresh();
    const local = new Map(all().map(p => [p.name, p]));
    const up = new Set((E().uploaded || []).filter(n => local.has(n)));
    for (const n of remote.keys()) if (local.has(n)) up.add(n);

    // 3. Down: up there, not here, not deleted here.
    for (const name of remote) {
      if (local.has(name) || tomb.has(name) || !NAME.test(name)) continue;
      const url = `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(`users/${user.uid}/evolution/${name}`)}?alt=media`;
      const bytes = await download(window.desktop.evo.download, url);
      if (bytes && await adopt(name, bytes)) { up.add(name); restored++; }
    }

    // 4. Up: here, not up there.
    for (const name of local.keys()) {
      if (up.has(name) || remote.has(name)) continue;
      try {
        const bytes = await window.desktop.evo.read(name);
        if (bytes) { await put(`${dir}/${name}`, bytes, 'image/jpeg', name); up.add(name); }
      } catch (_) { /* next time */ }
    }

    if (restored) await refresh();
    const bytes = all().filter(p => up.has(p.name)).reduce((s, p) => s + p.size, 0);
    set(e => { e.uploaded = [...up]; e.remoteBytes = bytes; e.lastSync = Date.now(); e.lastError = null; });
  } catch (e) {
    set(x => { x.lastError = String(e?.code || e?.message || 'error'); });
  }
  return restored;
}

/** "Delete all": the cloud copies too, in one go. */
export async function deleteAllRemote() {
  if (!cloudUser()) return;
  initCloud();
  try {
    const dir = `users/${cloudUser().uid}/evolution`;
    for (const name of await list(dir)) { try { await remove(`${dir}/${name}`); } catch (_) { /* gone */ } }
  } catch (_) { /* offline: tombstones carry it */ }
}
