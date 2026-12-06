// SHARED PAGES, live. A page (with its sub-pages) shared with a friend lives in two places: the
// page in each person's own Daedalus, and one Firestore document per page (shared_pages/{id}) that
// everybody with access listens to. The editor never knows: it edits the local page as always, and
// this module pushes the change out and pulls the others' changes in.
//
// Two people typing at once cannot overwrite each other: a push is a transaction that merges by
// BLOCK (three-way: what we last agreed on, what we have, what the cloud has now). Different lines
// both survive; the same line edited twice keeps this device's version.
//
// Who is in, and what role, is decided only by the `shares` function (functions/lib/shares.js).
// v1 sends text blocks only: photos, videos and voice notes stay on the device that made them.
import { firestore, syncUser, onSyncUser, callShares } from './cloud.js';
import { getState, update, onAnyChange } from './store.js';
import { collection, query, where, onSnapshot, doc, runTransaction, setDoc, deleteDoc } from '../vendor/firebase.js';
import { page as newPage } from './pages/five/ideas-model.js';

const MEDIA = ['image', 'video', 'voice'];
const PUSH_DELAY = 1200;
const PUSH_GAP = 2200;               // the rules allow one write per page every 2 s: never faster than this
const lastPushAt = new Map();
let unsub = null, applying = 0, uidNow = null;
const timers = new Map();
const appliedFns = new Set();
export const onSharedApplied = fn => { appliedFns.add(fn); return () => appliedFns.delete(fn); };

// ---------- the page as it travels ----------
const stable = v => (v === null || typeof v !== 'object') ? JSON.stringify(v ?? null)
  : Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
  : '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
export const pack = p => ({
  id: p.id, title: p.title || '', parentId: p.parentId ?? null, createdAt: p.createdAt, color: p.color ?? null,
  blocks: (p.blocks || []).filter(b => !MEDIA.includes(b.type)).map(b => JSON.parse(JSON.stringify(b)))
});
const same = (a, b) => stable(a) === stable(b);

/** Three-way merge of two versions of a page against what they both started from. */
export function merge3(base, loc, rem) {
  const b0 = base || { title: '', blocks: [] };
  const bm = new Map(b0.blocks.map(b => [b.id, b])), lm = new Map(loc.blocks.map(b => [b.id, b])), rm = new Map(rem.blocks.map(b => [b.id, b]));
  const out = [];
  for (const r of rem.blocks) {
    const l = lm.get(r.id), b = bm.get(r.id);
    if (!l) { if (b && same(r, b)) continue; out.push(r); continue; }          // deleted here: gone, unless they edited it
    if (b && same(l, b)) out.push(r);                                           // untouched here: theirs
    else out.push(l);                                                           // changed here: ours
  }
  // lines only we have (new, or edited after they removed it): after the line that stood before them
  loc.blocks.forEach((l, i) => {
    if (rm.has(l.id)) return;
    const b = bm.get(l.id);
    if (b && same(l, b)) return;                                                // they removed a line we never touched
    const prev = loc.blocks.slice(0, i).reverse().find(x => out.some(o => o.id === x.id));
    out.splice(prev ? out.findIndex(o => o.id === prev.id) + 1 : 0, 0, l);
  });
  const title = same(loc.title, b0.title) ? rem.title : loc.title;
  return { ...rem, title, color: same(loc.color, b0.color) ? rem.color : loc.color, blocks: out };
}

// ---------- local pages ----------
const find = id => getState().ideas.find(p => p.id === id);
const quiet = fn => { applying++; try { update(fn, { silent: true }); } finally { applying--; } };

function applyToLocal(id, obj) {
  quiet(s => {
    const p = s.ideas.find(x => x.id === id); if (!p) return;
    const keep = (p.blocks || []).filter(b => MEDIA.includes(b.type));
    const merged = obj.blocks.map(b => ({ ...b }));
    // this device's own photos / voice notes stay where they stood
    (p.blocks || []).forEach((b, i) => {
      if (!MEDIA.includes(b.type) || !keep.includes(b)) return;
      const prev = p.blocks.slice(0, i).reverse().find(o => merged.some(m => m.id === o.id));
      merged.splice(prev ? merged.findIndex(m => m.id === prev.id) + 1 : 0, 0, b);
    });
    p.title = obj.title; p.blocks = merged; p.color = obj.color ?? undefined;
    if (obj.parentId !== undefined) p.parentId = obj.parentId;
    p.updatedAt = Date.now();
    p.shared.hash = hashOf(pack(p));
  });
  appliedFns.forEach(fn => { try { fn(id); } catch (e) { console.warn(e); } });
}
const hashOf = o => { const s = stable(o); let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + ':' + s.length; };
const setBase = (id, obj) => { const p = find(id); if (p?.shared) { p.shared.base = JSON.stringify(obj); } };

// ---------- pushing ----------
function schedulePush(id) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => push(id), PUSH_DELAY));
}
async function push(id) {
  timers.delete(id);
  const p = find(id), fs = firestore(), u = syncUser();
  if (!p?.shared || p.shared.role !== 'edit' || !fs || !u) return;
  const wait = PUSH_GAP - (Date.now() - (lastPushAt.get(id) || 0));
  if (wait > 0) { timers.set(id, setTimeout(() => push(id), wait)); return; }
  lastPushAt.set(id, Date.now());
  const ref = doc(fs, 'shared_pages', id);
  let merged;
  try {
    await runTransaction(fs, async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('gone');
      const d = snap.data(), rem = d.json ? JSON.parse(d.json) : null;
      const loc = pack(find(id));
      const base = p.shared.base ? JSON.parse(p.shared.base) : null;
      merged = rem ? merge3(base, loc, rem) : loc;
      const js = JSON.stringify(merged);
      if (d.json !== js) tx.update(ref, { json: js, updatedAt: Date.now(), by: u.uid });
    });
  } catch (e) {
    // A removed member is told by the listener (the page leaves their query). A permission error
    // here is more often the 2-second write throttle meeting another person's write: try again.
    if (/gone/i.test(String(e && (e.message || e.code)))) { unmark(id); return; }
    console.warn('share push', e && e.message); timers.set(id, setTimeout(() => push(id), 3000)); return;
  }
  setBase(id, merged);
  const q = find(id);
  if (q && hashOf(merged) !== hashOf(pack(q))) applyToLocal(id, merged); else if (q?.shared) q.shared.hash = hashOf(pack(q));
}
function unmark(id) { quiet(s => { const p = s.ideas.find(x => x.id === id); if (p) delete p.shared; }); }

// ---------- watching local edits ----------
function scan(s) {
  if (applying || !syncUser()) return;
  for (const p of s.ideas) {
    if (p.shared) {
      if (p.shared.role !== 'edit') continue;
      const h = hashOf(pack(p));
      if (h !== p.shared.hash) { p.shared.hash = h; schedulePush(p.id); }
    } else if (p.parentId) {
      const par = s.ideas.find(x => x.id === p.parentId);
      if (par?.shared?.role === 'edit' && !adopting.has(p.id)) adopt(par.shared.root, p.id);
    }
  }
}
const adopting = new Set();
async function adopt(rootId, pageId) {
  adopting.add(pageId);
  try {
    await callShares({ action: 'adopt', rootId, pageId });
    const par = find(find(pageId)?.parentId);
    quiet(s => { const p = s.ideas.find(x => x.id === pageId); if (p && par?.shared) p.shared = { root: rootId, owner: par.shared.owner, role: 'edit', base: null, hash: '' }; });
    schedulePush(pageId);
  } catch (e) { console.warn('adopt', e && e.message); } finally { adopting.delete(pageId); }
}

// ---------- listening ----------
function onDocs(snap) {
  const u = syncUser(); if (!u) return;
  for (const ch of snap.docChanges()) {
    if (ch.doc.metadata.hasPendingWrites) continue;
    const id = ch.doc.id, d = ch.doc.data();
    if (ch.type === 'removed') { unmark(id); continue; }
    const role = d.members?.[u.uid] === 'edit' ? 'edit' : 'view';
    let p = find(id);
    const rem = d.json ? JSON.parse(d.json) : null;
    if (!p) {
      if (!rem) continue;                                          // content comes with the next snapshot
      quiet(s => { s.ideas.push(newPage({ id, title: rem.title, parentId: rem.parentId ?? null, createdAt: rem.createdAt || Date.now(), blocks: [] })); });
      p = find(id);
    }
    if (!p.shared) quiet(s => { find(id).shared = { root: d.rootId, owner: d.ownerUid, role, base: null, hash: '' }; });
    else quiet(s => { Object.assign(find(id).shared, { root: d.rootId, owner: d.ownerUid, role }); });
    p = find(id);
    if (!rem) { if (role === 'edit') schedulePush(id); continue; }  // just shared: our copy is the first version
    const loc = pack(p), base = p.shared.base ? JSON.parse(p.shared.base) : null;
    const merged = role === 'view' ? rem : (base || p.blocks.length ? merge3(base, loc, rem) : rem);
    if (hashOf(merged) !== hashOf(loc)) applyToLocal(id, { ...merged, parentId: rem.parentId });
    else p.shared.hash = hashOf(pack(find(id)));
    setBase(id, rem);
    if (role === 'edit' && hashOf(merged) !== hashOf(rem)) schedulePush(id);
  }
}

export function startSharing() {
  onAnyChange(scan);
  onSyncUser(u => {
    unsub?.(); unsub = null; uidNow = u?.uid || null;
    const fs = firestore();
    if (!u || !fs) return;
    unsub = onSnapshot(query(collection(fs, 'shared_pages'), where('memberUids', 'array-contains', u.uid)), onDocs,
      e => console.warn('shared pages', e && e.message));
  });
}

// ---------- what the sheet needs ----------
/** The top page of the shared tree this page is part of (or the page itself, to share it). */
export const rootOf = p => p.shared ? find(p.shared.root) || p : p;
export const isShared = p => !!p?.shared;
export const myRole = p => p?.shared?.role || null;
export const amOwner = p => !!p?.shared && p.shared.owner === uidNow;
export function treeIds(rootId) {
  const ids = [rootId], all = getState().ideas;
  for (let i = 0; i < ids.length; i++) for (const x of all) if (x.parentId === ids[i] && !ids.includes(x.id)) ids.push(x.id);
  return ids;
}

/** Share the page and everything inside it with a friend. role: 'edit' | 'view'. */
export async function shareWith(rootPage, friendUid, role) {
  const root = rootPage.shared ? rootOf(rootPage) : rootPage;
  const ids = treeIds(root.id);
  const r = await callShares({ action: 'share', rootId: root.id, ids, friendUid, role });
  quiet(s => {
    for (const id of ids) { const p = s.ideas.find(x => x.id === id); if (p && !p.shared) p.shared = { root: root.id, owner: syncUser().uid, role: 'edit', base: null, hash: '' }; }
  });
  ids.forEach(schedulePush);
  return r;
}
export const setRole = (rootId, friendUid, role) => callShares({ action: 'setrole', rootId, friendUid, role });
export const stopSharing = (rootId, friendUid) => callShares({ action: 'unshare', rootId, friendUid });
export async function leaveShare(rootId) { await callShares({ action: 'leave', rootId }); treeIds(rootId).forEach(unmark); }
export const listShares = async () => (await callShares({ action: 'list' })).shares || [];

// ====================================================================== who is here
// One small document per person per OPEN shared page: shared_pages/{id}/presence/{uid} =
// {name, av (a 64 px JPEG, ~3 KB, sent once), blockId (the line the caret is in), typing, t}.
// Written only while the page is open on screen, at most every 2.5 s, plus a heartbeat every 20 s;
// removed when the page closes. Read by everyone else on that page (the rules cap the rate).
const GAP = 2500, HEARTBEAT = 20000, LIVE_FOR = 50000, TYPING_FOR = 8000;
let pres = null;                          // { id, unsub, people: Map, state, lastAt, trail, hb, tick }
const presListeners = new Set();
export const onPresence = fn => { presListeners.add(fn); return () => presListeners.delete(fn); };
const ping = () => presListeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } });

let avatarCache = null, avatarKey = '';
async function myAvatar() {
  const uri = getState().profile?.mediaUri || '';
  if (!uri) return null;
  if (uri === avatarKey && avatarCache !== undefined) return avatarCache;
  avatarKey = uri; avatarCache = null;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    let el, w, h;
    if (/\.(mp4|webm)(\?|$)/i.test(uri)) {
      el = document.createElement('video'); el.muted = true; el.src = uri; el.preload = 'auto';
      await new Promise((ok, no) => { el.onloadeddata = ok; el.onerror = no; setTimeout(no, 6000); });
      el.currentTime = 0.1; await new Promise(ok => { el.onseeked = ok; setTimeout(ok, 1500); });
      w = el.videoWidth; h = el.videoHeight;
    } else {
      el = new Image(); el.src = uri;
      await new Promise((ok, no) => { el.onload = ok; el.onerror = no; setTimeout(no, 6000); });
      w = el.naturalWidth; h = el.naturalHeight;
    }
    const k = Math.min(w, h);
    g.drawImage(el, (w - k) / 2, (h - k) / 2, k, k, 0, 0, 64, 64);
    for (const q of [0.6, 0.4, 0.25]) { const d = c.toDataURL('image/jpeg', q); if (d.length <= 11000) { avatarCache = d; break; } }
  } catch (e) { console.warn('avatar', e && e.message); }
  return avatarCache;
}
const myName = () => ((getState().prefs.name || syncUser()?.displayName || (syncUser()?.email || '').split('@')[0] || 'Friend').trim().split(/\s+/)[0] || 'Friend').slice(0, 24);

async function writePresence(force) {
  if (!pres || !syncUser()) return;
  const u = syncUser(), fs = firestore(), now = Date.now();
  const { blockId, typing } = pres.state;
  const sig = blockId + '|' + typing;
  if (!force && sig === pres.lastSig && now - pres.lastAt < HEARTBEAT) return;
  if (now - pres.lastAt < GAP) { clearTimeout(pres.trail); pres.trail = setTimeout(() => writePresence(false), GAP - (now - pres.lastAt) + 20); return; }
  pres.lastAt = now; pres.lastSig = sig;
  const body = { name: myName(), blockId: blockId || '', typing: typing ? 1 : 0, t: now };
  if (!pres.avSent) { const av = await myAvatar(); if (av) body.av = av; pres.avSent = true; }
  try { await setDoc(doc(fs, 'shared_pages', pres.id, 'presence', u.uid), body, { merge: true }); }
  catch (e) { pres.lastAt = 0; console.warn('presence', e && e.code); }
}

/** The editor opened a shared page: start telling the others where I am, and listen to them. */
export function joinPresence(id) {
  if (pres?.id === id) return;
  leavePresence();
  const fs = firestore(), u = syncUser();
  if (!fs || !u) return;
  pres = { id, people: new Map(), state: { blockId: '', typing: false }, lastAt: 0, lastSig: '', avSent: false };
  pres.unsub = onSnapshot(collection(fs, 'shared_pages', id, 'presence'), snap => {
    if (!pres || pres.id !== id) return;
    for (const ch of snap.docChanges()) {
      if (ch.doc.id === u.uid) continue;
      if (ch.type === 'removed') pres.people.delete(ch.doc.id);
      else pres.people.set(ch.doc.id, { ...ch.doc.data(), uid: ch.doc.id, seen: Date.now() });
    }
    ping();
  }, e => console.warn('presence listen', e && e.code));
  pres.hb = setInterval(() => { if (document.hasFocus()) writePresence(true); }, HEARTBEAT);
  pres.tick = setInterval(ping, 5000);                  // people whose heartbeat stopped fade out
  writePresence(true);
}
export function leavePresence() {
  if (!pres) return;
  const { id, unsub, hb, tick, trail } = pres;
  unsub?.(); clearInterval(hb); clearInterval(tick); clearTimeout(trail);
  const u = syncUser(), fs = firestore();
  pres = null;
  if (u && fs) deleteDoc(doc(fs, 'shared_pages', id, 'presence', u.uid)).catch(() => {});
  ping();
}
/** The caret moved to this line. */
export function presenceCaret(blockId) {
  if (!pres || pres.state.blockId === blockId) return;
  pres.state.blockId = blockId || '';
  writePresence(false);
}
let typingOff = 0;
/** The person is typing in the open shared page. */
export function presenceTyping() {
  if (!pres) return;
  clearTimeout(typingOff);
  typingOff = setTimeout(() => { if (pres) { pres.state.typing = false; writePresence(false); } }, 4000);
  if (!pres.state.typing) { pres.state.typing = true; writePresence(false); }
}
/** Everybody else who is live on the open page: [{uid, name, av, blockId, typing}]. */
export function peopleHere() {
  if (!pres) return [];
  const now = Date.now();
  return [...pres.people.values()].filter(p => now - p.seen < LIVE_FOR)
    .map(p => ({ uid: p.uid, name: p.name || 'Friend', av: p.av || '', blockId: p.blockId || '', typing: !!p.typing && now - p.seen < TYPING_FOR }));
}
