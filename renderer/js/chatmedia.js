// The journal's photos, voice notes and videos, the same on the laptop and on the phone - the
// laptop's half of the phone's sync/ChatMediaSync.kt (keep the two in step).
//
// sync.js carries a message's words. Its FILES travel here:
//   - each file sits in Storage at users/{uid}/backup_media/livechat/<name> - a folder the deployed
//     storage.rules already accept (own account only, capped by type), so nothing new to deploy;
//   - the message's cloud item names them: cloudMedia: [{ f: name, m: mime, r: round video note }].
//     Once every file of a message is in the cloud the item carries NO device path at all, so both
//     devices write the very same item and the merge has nothing to argue about.
// A device that receives such an item downloads the files and shows the message as its own.
//
// state.sync.media = { 'media://<file on this laptop>': '<cloud name>' } - filled when a file goes
// up AND when one comes down, so either way a local file answers to its cloud name.
//
// LIMITS: photos and voice notes for every signed-in account, videos on Pro only (real storage,
// the same line the dream picture draws). Anything over the cap stays on this laptop.
import { doc, getDoc } from '../vendor/firebase.js';
import { put, remove, download } from './mediastore.js';
import { getState, update } from './store.js';
import { syncUser as cloudUser, firestore, madeWhilePrivate } from './cloud.js';
import { firebaseConfig } from './firebase-config.js';
import { plan } from './pro.js';
import { MEDIA_BLOCKS, blockMime } from './pages/five/ideas-model.js';

const FOLDER = 'backup_media/livechat';
export const NAME = /^[A-Za-z0-9_-]{3,90}\.[a-z0-9]{2,5}$/;
const MB = 1024 * 1024;
const MAX = { image: 24 * MB, audio: 48 * MB, video: 190 * MB };   // just under storage.rules' caps
// Without a paid plan (Free, and the 7-day trial) the files are small and so is the total: the
// cloud copy is rent nobody but the owner pays. The phone's CloudLimits.FREE_MAX_* are the same.
const FREE_MAX = { image: 10 * MB, audio: 10 * MB, video: 40 * MB };
const FREE_TOTAL = 1024 * MB;
const paid = () => ['play', 'tester'].includes(plan().source);
let usage = { at: 0, bytes: 0 };
/** What the account holds in the cloud, as the server counts it (storage_usage/{uid}); a minute old at most. */
async function cloudBytes(uid) {
  if (Date.now() - usage.at < 60000) return usage.bytes;
  try { const d = await getDoc(doc(firestore(), 'storage_usage', uid)); usage = { at: Date.now(), bytes: d.exists() ? d.data().totalBytes || 0 : 0 }; }
  catch (_) { usage = { at: Date.now(), bytes: usage.bytes }; }
  return usage.bytes;
}

const names = s => ((s.sync ||= {}).media ||= {});
const plain = mime => (mime || '').split(';')[0].trim().toLowerCase();

/** The file on this laptop that holds the cloud file [name], if there is one. */
export function localUri(s, name) {
  for (const [uri, n] of Object.entries(names(s))) if (n === name) return uri;
  return null;
}

/** A message's files, when ALL of them live on this laptop - else null. */
export function attachments(m) {
  const list = m.mediaGroup?.length ? m.mediaGroup.map(g => ({ uri: g.uri, mime: g.mime, round: false }))
    : m.mediaUri ? [{ uri: m.mediaUri, mime: m.mediaMime, round: m.kind === 'video-note' }] : [];
  return list.length && list.every(a => /^media:\/\//.test(a.uri || '')) ? list : null;
}

/** The cloud's list for these files, or null while any of them is not up yet. [prev] = the list
 *  the cloud item already has: kept as it is when it names the same files. */
export function cloudMediaOf(s, list, prev) {
  const f = list.map(a => names(s)[a.uri]);
  if (!f.every(Boolean)) return null;
  if (Array.isArray(prev) && prev.length === f.length && prev.every((e, i) => e && e.f === f[i])) return prev;
  return list.map((a, i) => ({ f: f[i], m: plain(a.mime), r: !!a.round }));
}

/** Points a message at the downloaded copies of its cloud files. */
export function setLocalMedia(m, cm, uris) {
  if (cm.length === 1) {
    const mime = cm[0].m || '';
    Object.assign(m, { mediaUri: uris[0], mediaMime: mime });
    if (mime.startsWith('video/') && cm[0].r) m.kind = 'video-note';
    else if (mime.startsWith('audio/')) m.kind = 'voice';
    else delete m.kind;
    delete m.mediaGroup;
  } else {
    m.mediaGroup = cm.map((e, i) => ({ uri: uris[i], mime: e.m || '' }));
    delete m.mediaUri; delete m.mediaMime; delete m.kind;
  }
}

// ---------- Up ----------
const busy = new Set();
const refused = new Set();      // too big or not a media file: not asked again until the next start
let chain = Promise.resolve();

async function upload(user, a) {
  const type = plain(a.mime), kind = type.split('/')[0];
  const file = a.uri.slice('media://'.length);
  const dot = file.lastIndexOf('.');
  const name = `l_${file.slice(0, dot).replace(/[^A-Za-z0-9_-]/g, '_')}.${file.slice(dot + 1).toLowerCase()}`;
  if (!MAX[kind] || dot < 1 || !NAME.test(name) || madeWhilePrivate(a.uri)) { refused.add(a.uri); return; }
  const bytes = new Uint8Array(await (await fetch(a.uri)).arrayBuffer());
  // Not remembered as refused: a paid plan may arrive a moment later, and files get deleted.
  if (!paid()) {
    if (bytes.length > FREE_MAX[kind]) return;
    if (await cloudBytes(user.uid) + bytes.length > FREE_TOTAL) return;
    usage.bytes += bytes.length;
  }
  if (!bytes.length || bytes.length > MAX[kind]) { refused.add(a.uri); return; }
  await put(`users/${user.uid}/${FOLDER}/${name}`, bytes, type, a.uri);
  // A change like any other: sync.js sees the message differ from what it last sent and sends it.
  update(s => { names(s)[a.uri] = name; }, { silent: true });
}

/** Sends up every journal file that is not in the cloud yet. Returns at once. */
export function pushMedia() {
  const user = cloudUser();
  if (!user) return;
  const s = getState();
  // The journal's files, and the photos, videos and voice notes on Daedalus pages (ideas-model.js).
  const pageFiles = (s.ideas || []).flatMap(p => (p.blocks || [])
    .filter(b => MEDIA_BLOCKS.includes(b.type) && /^media:\/\//.test(b.mediaUri || ''))
    .map(b => ({ uri: b.mediaUri, mime: b.cloudMime || blockMime(b) })))
    // and their covers
    .concat((s.ideas || []).filter(p => (p.coverUri || '').startsWith('media://')).map(p => ({ uri: p.coverUri, mime: p.coverMime || 'image/jpeg' })));
  for (const a of [...s.messages.flatMap(m => attachments(m) || []), ...pageFiles]) {
    if (names(s)[a.uri] || busy.has(a.uri) || refused.has(a.uri)) continue;
    busy.add(a.uri);
    chain = chain.then(() => upload(user, a)).catch(e => console.warn('chat media up', e?.code || e?.message || e)).finally(() => busy.delete(a.uri));
  }
}

// ---------- Deleted ----------
/** The cloud file names a cloud item carries (cloudMedia[].f) - none for a text message. */
export function cloudNames(x) {
  return Array.isArray(x?.cloudMedia) ? x.cloudMedia.map(e => e && e.f).filter(f => typeof f === 'string' && NAME.test(f)) : [];
}

/**
 * Removes the cloud copies of [list] - the files of journal messages that were deleted. They are
 * rent for as long as they sit there, and nothing else ever removed them. This laptop's own files
 * are not touched; the name map forgets them, so the same file sent again is uploaded again.
 * (ChatMediaSync.deleteCloud is the phone's half.)
 */
export async function deleteCloud(list) {
  const gone = [...new Set(list)].filter(n => NAME.test(n));
  const user = cloudUser();
  if (!gone.length || !user) return;
  update(s => { const n = names(s); for (const uri of Object.keys(n)) if (gone.includes(n[uri])) delete n[uri]; }, { silent: true });
  for (const name of gone) {
    try { await remove(`users/${user.uid}/${FOLDER}/${name}`); }
    catch (e) { console.warn('chat media delete', name, e?.message || e); }
  }
}

// ---------- Down ----------
const pulling = new Map();      // cloud name -> promise of the local uri

/** The cloud file [name] as a file on this laptop (media://...), or null if it cannot be had now. */
export function fetchMedia(name) {
  const have = localUri(getState(), name);
  if (have) return Promise.resolve(have);
  const user = cloudUser();
  if (!user || !NAME.test(name) || !window.desktop?.chatDownload) return Promise.resolve(null);
  if (!pulling.has(name)) {
    pulling.set(name, (async () => {
      const url = `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(`users/${user.uid}/${FOLDER}/${name}`)}?alt=media`;
      const uri = await download(window.desktop.chatDownload, url);
      if (uri) update(s => { names(s)[uri] = name; }, { silent: true });
      return uri || null;
    })().catch(() => null).finally(() => pulling.delete(name)));
  }
  return pulling.get(name);
}
