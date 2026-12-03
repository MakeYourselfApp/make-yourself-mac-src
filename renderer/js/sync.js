// Phone <-> laptop sync.
//
// TWO CHANNELS, both under users/{uid} in the phone's Firestore project:
//   tasks/{id}        - the phone's existing per-task documents (SyncRepository). Newest
//                       lastModified wins; a document that disappears was deleted on the phone.
//   sync/{kind}       - one bundle per kind of data (journal, books, ideas, completions, focus,
//                       quotes, progress, taskdel, money, sport), sliced into sync/{kind}~0..n chunks. Both apps
//                       read-merge-write it inside a transaction, so neither overwrites the other.
//
// THE MERGE (identical on the phone, sync/LiveSync.kt). Each device remembers what every item
// looked like the last time it synced ("base"). An item that differs from base changed HERE; a
// cloud item that differs from what we have changed THERE. Only one side changed -> that side
// wins; both changed -> the edit made here (the later one) wins.
//
// DELETIONS ARE EXPLICIT. An item missing locally is never taken to mean "deleted" - it is put
// back from the cloud. Only a delete the user actually made (a tombstone recorded at the delete)
// removes it everywhere. A bug that loses an item locally can therefore never erase it on the
// other device too.
import { getState, update as storeUpdate, onAnyChange, replaceAll } from './store.js';
import { firestore, onSyncUser, syncUser, initCloud, cloudUser, wipeCloudData } from './cloud.js';
import { doc, collection, onSnapshot, runTransaction, setDoc, deleteDoc, getDoc, writeBatch } from '../vendor/firebase.js';
import { STR } from './ui.js';
import { ensureMoney, ensureSport } from './pages/five/data.js';
import { ideasAdapter } from './pages/five/ideas-model.js';
import { NAME, attachments, cloudMediaOf, localUri, setLocalMedia, pushMedia, fetchMedia, cloudNames, deleteCloud } from './chatmedia.js';

const CHUNK = 180000;              // characters per chunk (worst case 4 bytes each < 1 MiB)
const TOMB_DAYS = 90;
// Ticked-off habits and deleted tasks first: a round runs the kinds one after another, and a
// check-off used to wait behind the journal, the books and the pages (their files) - seconds.
const KINDS = ['completions', 'taskdel', 'progress', 'focus', 'quotes', 'journal', 'books', 'ideas', 'money', 'sport', 'health'];

// The engine's own writes must not look like user edits that need syncing.
let applying = 0;
function update(fn, opts) { applying++; try { storeUpdate(fn, opts); } finally { applying--; } }

// ---------- Helpers ----------
function stable(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
}
function hash(v) {
  const s = stable(v);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + ':' + s.length;
}
const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));

function syncState(s) {
  if (!s.sync) s.sync = {};
  const y = s.sync;
  for (const k of ['base', 'raw', 'tomb', 'seen', 'taskPushed']) if (!y[k]) y[k] = {};
  return y;
}

/** Records a delete the user made, so it reaches the other device. */
export function tombstone(s, kind, id) {
  const y = syncState(s);
  (y.tomb[kind] = y.tomb[kind] || {})[id] = Date.now();
}

/** Takes a delete back (Undo) before it has gone anywhere. */
export function untombstone(s, kind, id) {
  const t = syncState(s).tomb[kind];
  if (t) delete t[id];
}

// ---------- Task ids ----------
// The phone's tasks are Room rows with numeric ids, and the cloud documents are named by them,
// so a laptop task needs a number too. Timestamp x 1000 + random stays far above the phone's
// own counter and never meets another laptop id in practice.
let lastTaskId = 0;
export function newTaskId() {
  let id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  if (id <= lastTaskId) id = lastTaskId + 1;
  lastTaskId = id;
  return String(id);
}

function migrateTaskIds(s) {
  const map = {};
  for (const t of s.tasks) if (!/^\d+$/.test(String(t.id))) { const n = newTaskId(); map[t.id] = n; t.id = n; }
  if (Object.keys(map).length) {
    for (const c of s.completions) if (map[c.taskId]) c.taskId = map[c.taskId];
  }
  for (const c of s.completions) c.taskId = String(c.taskId);
}


// ---------- Adapters: laptop model <-> cloud item ----------
// items(s, raw) -> { id: cloudItem }   what this laptop has, in the phone's format
// apply(s, id, item | null, raw)       put a cloud item (or its deletion) into the laptop model
const ADAPTERS = {
  journal: {
    items(s, raw) {
      const out = {};
      for (const m of s.messages) {
        const r = raw[m.id] || {};
        // Photos and recordings: once every file of the message is in the cloud (chatmedia.js)
        // the item names them in cloudMedia and carries no device path. Until then - still going
        // up, too big, a video without Pro - the files stay here and only the words travel.
        const laptopMedia = /^(media|blob):/.test(m.mediaUri || '') || (m.mediaGroup || []).some(g => /^(media|blob):/.test(g.uri || ''));
        const files = attachments(m);
        const cm = files && cloudMediaOf(s, files, r.cloudMedia);
        // (A message the cloud already has is never left out: left out, the merge would read it
        // as lost here and put the cloud's older files back over the new ones.)
        if (laptopMedia && !cm && !m.text && !raw[m.id]) continue;
        const o = out[m.id] = { ...r, id: m.id, createdAt: m.createdAt, isPinned: !!m.isPinned };
        // Nothing is written as null: the phone leaves an empty field out, and the same message
        // must look the same from both devices.
        const text = m.text ?? r.text ?? null;
        if (text == null) delete o.text; else o.text = text;
        if (cm) {
          delete o.mediaUri; delete o.mediaMime; delete o.mediaGroup; delete o.isRecordedInAppVideo;
          o.cloudMedia = cm;
        }
        // A voice note's name and description (Edit Voice Message); the phone names every voice note.
        const voice = cm && cm.length === 1 && (cm[0].m || '').startsWith('audio/');
        if (m.audioTitle || voice) o.audioTitle = m.audioTitle || r.audioTitle || 'Voice message';
        if (m.audioTitle) { if (m.audioDescription) o.audioDescription = m.audioDescription; else delete o.audioDescription; }
      }
      return out;
    },
    apply(s, id, x) {
      const i = s.messages.findIndex(m => m.id === id);
      if (!x) { if (i >= 0) s.messages.splice(i, 1); return; }
      const m = i >= 0 ? s.messages[i] : { id };
      Object.assign(m, { text: x.text ?? null, createdAt: x.createdAt || Date.now(), isPinned: !!x.isPinned, audioTitle: x.audioTitle || null, audioDescription: x.audioDescription || null });
      const cm = Array.isArray(x.cloudMedia) && x.cloudMedia.length && x.cloudMedia.every(e => e && NAME.test(e.f || '')) ? x.cloudMedia : null;
      if (cm) {
        // Files in the cloud: shown from this laptop's copies. Any not here yet are fetched by
        // wantMedia() after the round; until then the row says so.
        const uris = cm.map(e => localUri(s, e.f));
        if (uris.every(Boolean)) { setLocalMedia(m, cm, uris); m.phoneMedia = null; }
        else if (!attachments(m)) m.phoneMedia = { uri: null, mime: cm[0].m || '', count: cm.length, video: !!cm[0].r, loading: true };
      } else if (x.mediaUri || (x.mediaGroup && x.mediaGroup.length)) {
        // A file that exists only on the phone (not uploaded: too big, or a video without Pro).
        if (!attachments(m)) m.phoneMedia = {
          uri: x.mediaUri || x.mediaGroup?.[0]?.uri || null,
          mime: x.mediaMime || x.mediaGroup?.[0]?.mime || '',
          count: x.mediaGroup?.length || 1,
          video: !!x.isRecordedInAppVideo
        };
      } else m.phoneMedia = null;
      if (i < 0) s.messages.push(m);
      s.messages.sort((a, b) => a.createdAt - b.createdAt);
    }
  },
  books: {
    items(s, raw) {
      const out = {};
      for (const b of s.books) {
        const r = raw[b.id] || {};
        out[b.id] = { ...r, id: b.id, name: b.name, author: b.author || r.author || undefined, pagesRead: b.pagesRead | 0, timeInvestedMinutes: b.timeInvestedMinutes | 0,
          isRead: !!b.isRead, isFavorite: !!b.isFavorite, createdAt: b.createdAt, imageUri: r.imageUri ?? (/^https:/.test(b.imageUri || '') ? b.imageUri : '') };
      }
      return out;
    },
    apply(s, id, x) {
      const i = s.books.findIndex(b => b.id === id);
      if (!x) { if (i >= 0) s.books.splice(i, 1); return; }
      const b = i >= 0 ? s.books[i] : { id, cover: null };
      Object.assign(b, { name: x.name || 'Untitled', author: x.author || b.author || '', pagesRead: x.pagesRead | 0, timeInvestedMinutes: x.timeInvestedMinutes | 0,
        isRead: !!x.isRead, isFavorite: !!x.isFavorite, createdAt: x.createdAt || Date.now(), imageUri: /^https:/.test(x.imageUri || '') ? x.imageUri : null });
      if (i < 0) s.books.unshift(b);
    }
  },
  // Pages travel in the phone's own block format - see pages/five/ideas-model.js.
  ideas: ideasAdapter,
  completions: {
    items(s) {
      const out = {};
      for (const c of s.completions) {
        const id = `${c.taskId}@${c.completionDate}`;
        out[id] = { taskId: Number(c.taskId), completionDate: c.completionDate, completedAt: c.completedAt, pointsEarned: 10 };
      }
      return out;
    },
    apply(s, id, x) {
      const [taskId, date] = id.split('@');
      const i = s.completions.findIndex(c => String(c.taskId) === taskId && c.completionDate === date);
      if (!x) { if (i >= 0) s.completions.splice(i, 1); return; }
      if (i < 0) s.completions.push({ id: id, taskId, completionDate: date, completedAt: x.completedAt || Date.now() });
    }
  },
  focus: {
    items(s) {
      const out = {};
      for (const f of s.focus.sessions) out[String(f.endedAt)] = { t: f.endedAt, d: f.ms, m: f.mode || 'Focus', ...(f.source ? { s: f.source } : {}) };
      return out;
    },
    apply(s, id, x) {
      const i = s.focus.sessions.findIndex(f => String(f.endedAt) === id);
      if (!x) { if (i >= 0) s.focus.sessions.splice(i, 1); return; }
      const f = { ms: x.d | 0, endedAt: x.t, mode: x.m || 'Focus', ...(x.s ? { source: x.s } : {}) };
      if (i >= 0) s.focus.sessions[i] = { ...f, ...(s.focus.sessions[i].laptop ? { laptop: true } : {}) }; else s.focus.sessions.push(f);
      s.focus.sessions.sort((a, b) => a.endedAt - b.endedAt);
    }
  },
  quotes: {
    items(s) {
      const out = {};
      for (const q of s.savedQuotes) { const key = `${q.text}|||${q.author}`; out[key] = { key, savedAt: q.savedAt || 0 }; }
      return out;
    },
    apply(s, id, x) {
      const [text, author] = id.split('|||');
      const i = s.savedQuotes.findIndex(q => q.text === text && q.author === author);
      if (!x) { if (i >= 0) s.savedQuotes.splice(i, 1); return; }
      if (i >= 0) { s.savedQuotes[i].savedAt = x.savedAt || s.savedQuotes[i].savedAt; return; }
      s.savedQuotes.push({ text, author: author || 'Anonymous', category: findCategory(text), savedAt: x.savedAt || Date.now() });
      s.savedQuotes.sort((a, b) => b.savedAt - a.savedAt);
    }
  },
  progress: {
    readOnly: true,   // written by the phone's end-of-day snapshot; the laptop only reads it
    items(s, raw) { return clone(raw); },
    apply(s, id, x) {
      const i = s.progress.findIndex(p => p.date === id);
      if (!x) { if (i >= 0) s.progress.splice(i, 1); return; }
      const p = { date: id, tasksCompleted: x.tasksCompleted | 0, tasksTotal: x.tasksTotal | 0, successPercentage: +x.successPercentage || 0, extraTasksCompleted: x.extraTasksCompleted | 0 };
      if (i >= 0) s.progress[i] = p; else s.progress.push(p);
    }
  },
  health: {
    // The phone's watch data (Garmin / Strava through Health Connect), one item per day
    // "h:yyyyMMdd" plus "origins". Phone -> laptop only: the laptop has no Health Connect.
    readOnly: true,
    items(s, raw) { return clone(raw); },
    apply(s, id, x) {
      if (!s.health || typeof s.health !== 'object') s.health = {};
      if (x) s.health[id] = x; else delete s.health[id];
    }
  },
  taskdel: {
    // Tasks deleted on the laptop: the phone does not remove a local task just because its
    // cloud document went away, so the laptop says so here and the phone deletes it.
    items(s, raw) { return clone(raw); },
    apply(s, id, x) {
      if (!x) return;
      const i = s.tasks.findIndex(t => String(t.id) === id);
      if (i >= 0) { s.tasks.splice(i, 1); s.completions = s.completions.filter(c => String(c.taskId) !== id); }
    }
  }
};

// ---------- Midas and Spartan: the phone's ledger / log, one item per row ----------
// Keys as in LiveSync.kt: "t:<id>" a transaction, "c:" a category ... plus "meta" / "profile".
// The laptop keeps these objects exactly as the phone wrote them, so nothing is translated.
const MONEY_ROWS = { t: 'transactions', c: 'categories', a: 'accounts', g: 'goals', r: 'recurring' };
const SPORT_ROWS = { d: 'disciplines', e: 'exercises', p: 'plan', s: 'sessions', f: 'foods', fe: 'foodEntries', w: 'weighIns', sl: 'sleep' };

function rowItems(obj, rows) {
  const out = {};
  for (const [k, field] of Object.entries(rows)) for (const r of obj[field] || []) out[`${k}:${r.id}`] = r;
  return out;
}
function applyRow(obj, rows, key, x) {
  const i = key.indexOf(':');
  const field = rows[key.slice(0, i)];
  if (!field) return false;
  const id = key.slice(i + 1);
  const list = obj[field] || (obj[field] = []);
  const at = list.findIndex(r => r.id === id);
  if (!x) { if (at >= 0) list.splice(at, 1); return true; }
  if (at >= 0) list[at] = x; else list.push(x);
  return true;
}

ADAPTERS.money = {
  cloudFirst: true,
  items(s) {
    ensureMoney(s);
    return { meta: { currencyCode: s.money.currencyCode }, ...rowItems(s.money, MONEY_ROWS) };
  },
  apply(s, key, x) {
    ensureMoney(s);
    if (key === 'meta') { if (x && x.currencyCode) s.money.currencyCode = x.currencyCode; return; }
    applyRow(s.money, MONEY_ROWS, key, x);
  }
};
ADAPTERS.sport = {
  cloudFirst: true,
  items(s) {
    ensureSport(s);
    const out = { profile: s.sport.profile, ...rowItems(s.sport, SPORT_ROWS) };
    for (const [day, ml] of Object.entries(s.sport.waterByDay || {})) out[`wd:${day}`] = { day, ml };
    return out;
  },
  apply(s, key, x) {
    ensureSport(s);
    if (key === 'profile') { if (x) s.sport.profile = x; return; }
    if (key.startsWith('wd:')) {
      const day = key.slice(3);
      if (x && x.ml > 0) s.sport.waterByDay[day] = x.ml; else delete s.sport.waterByDay[day];
      return;
    }
    if (applyRow(s.sport, SPORT_ROWS, key, x)) {
      for (const v of s.sport.sessions) if (!Array.isArray(v.sets)) v.sets = [];
      for (const v of s.sport.plan) if (!Array.isArray(v.exerciseIds)) v.exerciseIds = [];
    }
  }
};

function findCategory(text) {
  const cats = [['PAIN', 'quotes_pain'], ['BRUTAL', 'quotes_brutal'], ['DISCIPLINE', 'quotes_discipline'], ['NO EXUSES', 'quotes_no_excuses'], ['FOCUS', 'quotes_focus'], ['WAR MINDSET', 'quotes_war_mindset']];
  for (const [c, k] of cats) if ((STR.arrays[k] || []).includes(text)) return c;
  return '';
}

// ---------- Engine ----------
let uid = null;
let unsubs = [];
let timer = null;
let running = false;
let again = false;
const pendingKinds = new Set();
const status = { state: 'off', lastAt: null, error: null };
const statusListeners = new Set();
export const syncStatus = () => ({ ...status });
export function onSyncStatus(fn) { statusListeners.add(fn); return () => statusListeners.delete(fn); }
function setStatus(patch) { Object.assign(status, patch); statusListeners.forEach(fn => fn({ ...status })); }

const manifestRef = kind => doc(firestore(), 'users', uid, 'sync', kind);
const chunkRef = (kind, i) => doc(firestore(), 'users', uid, 'sync', `${kind}~${i}`);

function localDirty(s, kind) {
  const y = syncState(s);
  const a = ADAPTERS[kind];
  if (a.readOnly) return false;
  if (Object.keys(y.tomb[kind] || {}).length) return true;
  const base = y.base[kind] || {};
  const items = a.items(s, y.raw[kind] || {});
  const ids = Object.keys(items);
  if (ids.length !== Object.keys(base).length) return true;
  return ids.some(id => base[id] !== hash(items[id]));
}

// What the cloud held for each kind after this laptop's last sync of it: { updatedAt, chunkCount,
// items }. While the manifest listener still reports that same updatedAt, the cloud has not moved,
// so a change made here can be merged against this copy and written straight away - see FAST
// COMMIT in syncKind. In memory only: after a restart the first sync of a kind reads the cloud.
const lastRemote = {};
// On since 2026-10-02: firestore.rules with the `prev` check is deployed.
// Never run this against rules without that check - nothing else guards the batch.
const FAST_COMMIT = true;

async function syncKind(kind) {
  const a = ADAPTERS[kind];
  const s0 = getState();
  const y0 = syncState(s0);
  const remoteSeen = y0.seen[kind] || 0;
  const work = async (tx, known = null) => {
    const s = getState();
    const y = syncState(s);
    // The manifest and the first chunk are asked for TOGETHER: each read inside a transaction is
    // its own trip to the server (~0.3 s from here), and nearly every bundle is a single chunk.
    const [mSnap, first] = known ? [null, null] : await Promise.all([tx.get(manifestRef(kind)), tx.get(chunkRef(kind, 0))]);
    const manifest = known ? known.manifest : (mSnap.exists() ? mSnap.data() : null);
    let remote = known ? known.items : {};
    if (!known && manifest && manifest.chunkCount > 0) {
      // all chunks at once - one after another, each was its own trip to the server
      const chunks = await Promise.all(Array.from({ length: manifest.chunkCount }, (_, i) => (i === 0 ? first : tx.get(chunkRef(kind, i)))));
      const text = chunks.map(c => (c.exists() ? (c.data().data || '') : '')).join('');
      try { remote = JSON.parse(text).items || {}; } catch (_) { remote = {}; }
    }
    const now = Date.now();
    const base = y.base[kind] || {};
    const raw = y.raw[kind] || {};
    const tombs = { ...(y.tomb[kind] || {}) };
    const local = a.items(s, raw);
    const localHash = {};
    for (const id of Object.keys(local)) localHash[id] = hash(local[id]);
    const result = { ...remote };
    const toApply = {};           // id -> item | null
    let changed = false;
    const orphans = [];           // journal files whose message is deleted in this round

    const ids = new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(tombs)]);
    for (const id of ids) {
      const R = remote[id];
      const L = local[id];
      const T = tombs[id];
      // cloudFirst (Midas, Spartan): a row both sides have but this laptop never synced is a
      // seeded one (same fixed id on both devices) - the phone's copy, with its names in the
      // phone's language and its photos, wins over the laptop's English seed.
      const firstContact = a.cloudFirst && base[id] === undefined && R && !R.d;
      const localChanged = !a.readOnly && L !== undefined && hash(L) !== base[id] && !firstContact;
      if (T) {
        if (R && !R.d && R.u > T) { toApply[id] = R.x; continue; }      // edited there after we deleted
        if (!R || !R.d) { result[id] = { u: Math.max(T, now), d: 1 }; changed = true; }
        if (L !== undefined) toApply[id] = null;
        if (kind === 'journal') orphans.push(...cloudNames(R && R.x), ...cloudNames(L), ...cloudNames(raw[id]));
        continue;
      }
      if (R && R.d) {
        // Put back after a delete (the phone's LiveSync has the same rule): here, not here at the
        // last sync, and this laptop already took that deletion in - it is new, so it goes up.
        const readded = L !== undefined && !a.readOnly && base[id] === undefined && remoteSeen >= (R.u ?? Infinity);
        if ((localChanged && L !== undefined && base[id] !== undefined) || readded) { result[id] = { u: now, x: L }; changed = true; }  // edited here after it was deleted there
        else if (L !== undefined) { toApply[id] = null; if (kind === 'journal') orphans.push(...cloudNames(L), ...cloudNames(raw[id])); }
        continue;
      }
      if (R && L !== undefined) {
        if (localChanged && hash(R.x) !== hash(L)) { result[id] = { u: now, x: L }; changed = true; }
        else if (!localChanged && hash(R.x) !== hash(L)) toApply[id] = R.x;
        continue;
      }
      if (R) { toApply[id] = R.x; continue; }                          // missing here: put it back
      if (L !== undefined && !a.readOnly) { result[id] = { u: now, x: L }; changed = true; }
    }
    // Forget old tombstones.
    for (const [id, v] of Object.entries(result)) if (v.d && v.u < now - TOMB_DAYS * 864e5) { delete result[id]; changed = true; }

    let updatedAt = manifest ? manifest.updatedAt : 0;
    if (changed) {
      const text = JSON.stringify({ v: 1, items: result });
      const parts = [];
      for (let i = 0; i < text.length; i += CHUNK) parts.push(text.slice(i, i + CHUNK));
      if (parts.length > 60) throw new Error(`${kind} is too large to sync`);
      parts.forEach((p, i) => tx.set(chunkRef(kind, i), { data: p }));
      for (let i = parts.length; i < (manifest?.chunkCount || 0); i++) tx.delete(chunkRef(kind, i));
      updatedAt = now;
      tx.set(manifestRef(kind), { updatedAt, chunkCount: parts.length, by: 'laptop', v: 1 });
    }
    const chunkCount = changed ? Math.ceil(JSON.stringify({ v: 1, items: result }).length / CHUNK) : (manifest?.chunkCount || 0);
    return { result, toApply, updatedAt, tombIds: Object.keys(tombs), changed, localHash, oldBase: base, chunkCount, orphans };
  };
  // SPEED. Nothing to send (the phone changed something and this laptop only has to take it): read
  // the bundle with plain reads, fetched together - one trip to the server instead of a
  // transaction's three. If the merge turns out to want to write after all, that attempt is thrown
  // away and the real transaction runs.
  let plan = null;
  if (!localDirty(s0, kind)) {
    let wrote = false;
    // the manifest and the first chunk (nearly every bundle is one chunk) are asked for together
    const pre = new Map([manifestRef(kind), chunkRef(kind, 0)].map(r => [r.path, getDoc(r)]));
    const reader = { get: ref => pre.get(ref.path) || getDoc(ref), set() { wrote = true; }, delete() { wrote = true; } };
    try { const p = await work(reader); if (!wrote) plan = p; } catch (_) { /* fall through to the transaction */ }
  }
  // FAST COMMIT. Something to send, and the cloud has not moved since this laptop last synced the
  // kind: merge against the remembered copy (no reads) and write manifest + chunks in ONE batch on
  // the connection that is already open - about a third of a transaction's time. The manifest
  // carries `prev` = the updatedAt it was merged against, and firestore.rules refuses the batch
  // if the cloud's updatedAt is no longer that (the phone wrote first). Refused, timed out or
  // offline: the transaction below does it the careful way.
  const lr = lastRemote[kind];
  if (FAST_COMMIT && !plan && lr && lr.updatedAt === (remoteUpdated[kind] ?? -1)) {
    try {
      const batch = writeBatch(firestore());
      const mPath = manifestRef(kind).path;
      const collector = { set: (ref, data) => batch.set(ref, ref.path === mPath ? { ...data, prev: lr.updatedAt } : data), delete: ref => batch.delete(ref) };
      const p = await work(collector, { manifest: lr.updatedAt ? { updatedAt: lr.updatedAt, chunkCount: lr.chunkCount } : null, items: lr.items });
      if (p.changed) await Promise.race([batch.commit(), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))]);
      plan = p;
    } catch (_) { plan = null; delete lastRemote[kind]; }
  }
  if (!plan) plan = await runTransaction(firestore(), work);
  lastRemote[kind] = { updatedAt: plan.updatedAt, chunkCount: plan.chunkCount, items: plan.result };

  // Committed - now it is safe to change the laptop's own data.
  // Committed: the files of deleted journal messages leave the cloud too - never one that a
  // message still in the journal names.
  if (kind === 'journal' && plan.orphans && plan.orphans.length) {
    const inUse = new Set();
    for (const v of Object.values(plan.result)) if (v && !v.d) cloudNames(v.x).forEach(n => inUse.add(n));
    deleteCloud(plan.orphans.filter(n => !inUse.has(n)));
  }
  const touched = Object.keys(plan.toApply).length > 0;
  update(s => {
    const y = syncState(s);
    for (const [id, x] of Object.entries(plan.toApply)) a.apply(s, id, x ? clone(x) : null, y.raw[kind] || {});
    const raw = {};
    for (const [id, v] of Object.entries(plan.result)) if (!v.d) raw[id] = v.x;
    y.raw[kind] = raw;
    // Base = what is now in step with the cloud. An item edited here WHILE the transaction ran
    // keeps its old base, so it differs from base and goes out next time.
    const after = a.items(s, raw);
    const base = {};
    for (const [id, v] of Object.entries(plan.result)) {
      if (v.d || after[id] === undefined) continue;
      const h = hash(after[id]);
      if (id in plan.toApply) base[id] = h;
      else if (plan.localHash[id] === h) base[id] = h;
      else if (plan.oldBase[id] !== undefined) base[id] = plan.oldBase[id];
    }
    y.base[kind] = base;
    if (y.tomb[kind]) { for (const id of plan.tombIds) delete y.tomb[kind][id]; }
    y.seen[kind] = plan.updatedAt;
  }, { silent: !touched });
  return { kind, pulled: Object.keys(plan.toApply).length, pushed: plan.changed, remoteSeen };
}

// ---------- Tasks (the phone's own per-task documents) ----------
const TASK_FIELDS = ['name', 'description', 'category', 'createdAt', 'completedAt', 'isCompleted', 'points', 'isRecurring', 'daysOfWeek', 'taskType', 'reminderAt', 'lastModified'];
function taskToDoc(t) {
  return {
    id: Number(t.id), name: t.name || '', description: t.description || '', category: t.category || 'OTHER', createdAt: t.createdAt,
    completedAt: t.completedAt || 0, isCompleted: !!t.isCompleted, points: t.points || 10, isRecurring: !!t.isRecurring,
    daysOfWeek: (t.daysOfWeek || []).map(Number), taskType: t.taskType || 'TASK', userId: uid, reminderAt: t.reminderAt || 0,
    lastModified: t.lastModified || t.createdAt
  };
}
function docToTask(d, local) {
  const t = local || { id: String(d.id), timerMs: 0 };
  Object.assign(t, {
    name: d.name || '', description: d.description || '', category: d.category || 'OTHER', createdAt: d.createdAt || Date.now(),
    completedAt: d.completedAt || null, isCompleted: !!d.isCompleted, points: d.points || 10, isRecurring: !!d.isRecurring,
    daysOfWeek: (d.daysOfWeek || []).map(Number), taskType: d.taskType || 'TASK', reminderAt: d.reminderAt || null,
    lastModified: d.lastModified || 0, cloud: true
  });
  return t;
}

let tasksSeen = false;
function onTasksSnapshot(snap) {
  const remote = new Map();
  snap.forEach(d => { if (/^\d+$/.test(d.id)) remote.set(d.id, d.data()); });
  let changed = false;
  update(s => {
    const y = syncState(s);
    const deleted = y.tomb.tasks || {};
    for (const [id, d] of remote) {
      if (deleted[id]) continue;
      const local = s.tasks.find(t => String(t.id) === id);
      if (!local) { s.tasks.push(docToTask(d)); changed = true; }
      else if ((d.lastModified || 0) > (local.lastModified || 0)) { docToTask(d, local); changed = true; }
      y.taskPushed[id] = Math.max(y.taskPushed[id] || 0, d.lastModified || 0);
    }
    // Gone from the cloud = deleted on the phone (only for tasks that were in the cloud before).
    if (tasksSeen || !snap.metadata.fromCache) {
      const before = s.tasks.length;
      s.tasks = s.tasks.filter(t => !t.cloud || remote.has(String(t.id)) || (y.taskPushed[String(t.id)] || 0) < (t.lastModified || 0));
      if (s.tasks.length !== before) changed = true;
      tasksSeen = true;
    }
  }, { silent: !changed });
  pushTasks();
}

async function pushTasks() {
  const s = getState();
  const y = syncState(s);
  const jobs = [];
  for (const t of s.tasks) {
    const id = String(t.id);
    if (!/^\d+$/.test(id)) continue;
    if (!t.lastModified) t.lastModified = t.createdAt || Date.now();
    if ((y.taskPushed[id] || 0) >= t.lastModified) continue;
    const lm = t.lastModified;
    jobs.push(setDoc(doc(firestore(), 'users', uid, 'tasks', id), taskToDoc(t)).then(() => {
      update(x => { const yy = syncState(x); yy.taskPushed[id] = lm; const tt = x.tasks.find(q => String(q.id) === id); if (tt) tt.cloud = true; }, { silent: true });
    }));
  }
  for (const id of Object.keys(y.tomb.tasks || {})) {
    jobs.push(deleteDoc(doc(firestore(), 'users', uid, 'tasks', id)).then(() => {
      update(x => { const yy = syncState(x); delete yy.tomb.tasks[id]; delete yy.taskPushed[id]; tombstone(x, 'taskdel-pending', id); }, { silent: true });
    }));
  }
  if (jobs.length) {
    try { await Promise.all(jobs); } catch (e) { setStatus({ state: 'error', error: e.message }); }
  }
}

// ---------- Running it ----------
// How long to wait after the last change before syncing. A click (a task ticked, added, deleted)
// goes almost at once; while a text field has the caret the wait is longer, so typing a page does
// not rewrite its bundle in the cloud after every word. A change that came FROM the cloud (the
// listeners below pass 0) is fetched immediately. Target: about one second end to end.
let lastTyped = 0;
addEventListener('input', () => { lastTyped = Date.now(); }, true);
/** Text is being typed right now (a character in the last 300 ms) - not merely "a field has the caret". */
function typingNow() { return Date.now() - lastTyped < 300; }
export function requestSync(kinds = KINDS, delay = null) {
  kinds.forEach(k => pendingKinds.add(k));
  clearTimeout(timer);
  timer = setTimeout(runPending, delay ?? (typingNow() ? 400 : 60));
}

/** Journal files the cloud has and this laptop does not: fetch them, then show the message whole. */
function wantMedia() {
  const s = getState();
  const raw = syncState(s).raw.journal || {};
  for (const m of s.messages) {
    // Not only rows marked as loading: an older version of this app may have taken the item in
    // without knowing what cloudMedia is.
    const cm = !attachments(m) && raw[m.id]?.cloudMedia;
    if (!Array.isArray(cm) || !cm.length || !cm.every(e => e && NAME.test(e.f || ''))) continue;
    Promise.all(cm.map(e => fetchMedia(e.f))).then(uris => {
      if (!uris.every(Boolean)) return;      // offline or not there yet: the next round asks again
      update(x => {
        const y = x.messages.find(q => q.id === m.id);
        if (y && !attachments(y)) { setLocalMedia(y, cm, uris); y.phoneMedia = null; }
      });
    });
  }
  // Page covers chosen on the phone, by their cloud names.
  for (const p of s.ideas || []) {
    if (p.coverUri || !NAME.test(p.coverCloud || '')) continue;
    fetchMedia(p.coverCloud).then(uri => {
      if (!uri) return;
      update(x => { const y = x.ideas.find(q => q.id === p.id); if (y && !y.coverUri && y.coverCloud === p.coverCloud) y.coverUri = uri; });
    });
  }
  // Daedalus page files the cloud named and this laptop has not fetched yet.
  for (const p of s.ideas || []) for (const b of p.blocks || []) {
    if (b.mediaUri || !NAME.test(b.cloudFile || '')) continue;
    fetchMedia(b.cloudFile).then(uri => {
      if (!uri) return;
      update(x => {
        const y = x.ideas.find(q => q.id === p.id)?.blocks?.find(q => q.id === b.id);
        if (y && !y.mediaUri && y.cloudFile === b.cloudFile) y.mediaUri = uri;
      });
    });
  }
}

async function runPending() {
  if (!uid) return;
  pushMedia();
  if (running) { again = true; return; }
  running = true;
  setStatus({ state: 'syncing', error: null });
  const kinds = [...pendingKinds];
  pendingKinds.clear();
  try {
    await pushTasks();
    // Tasks deleted here become taskdel items for the phone.
    const s = getState();
    const y = syncState(s);
    const pendingDel = Object.keys(y.tomb['taskdel-pending'] || {});
    if (pendingDel.length) {
      update(x => {
        const yy = syncState(x);
        const raw = yy.raw.taskdel = yy.raw.taskdel || {};
        for (const id of pendingDel) raw[id] = { id: Number(id), at: Date.now() };
        delete yy.tomb['taskdel-pending'];
      }, { silent: true });
      kinds.push('taskdel');
    }
    for (const kind of new Set(kinds)) {
      const st = getState();
      const yy = syncState(st);
      if (!localDirty(st, kind) && yy.seen[kind] === remoteUpdated[kind] && kind !== 'taskdel') continue;
      await syncKind(kind);
    }
    setStatus({ state: 'ok', lastAt: Date.now() });
    update(x => { syncState(x).lastSyncAt = Date.now(); }, { silent: true });
    wantMedia();
  } catch (e) {
    console.error('sync failed', e);
    // A dropped connection is the usual cause - try again shortly instead of waiting for an edit.
    setTimeout(() => requestSync(), 30000);
    setStatus({ state: 'error', error: e.code === 'permission-denied' ? 'The cloud refused the sync (rules not deployed yet?)' : (e.message || String(e)) });
  } finally {
    running = false;
    if (again) { again = false; requestSync([]); }
  }
}

const remoteUpdated = {};

// What belongs to the laptop, not to the person: how the app looks and behaves here.
const PERSONAL_PREFS = ['name', 'entitlement', 'billingLog', 'taskOrder', 'sportIcons', 'sportCardOrder', 'focusHiddenModes', 'lastSnapshotAt'];

/**
 * Another account signed in on this laptop: it starts empty - no tasks, journal, photo or name
 * of the one before (they used to stay AND be uploaded into the new account). The old data is
 * kept in snapshots/account-<time>.json and is still in its own cloud.
 */
function freshFor(u) {
  const old = getState();
  window.desktop?.snapshot('account', JSON.stringify(old));
  const prefs = { ...old.prefs };
  for (const k of PERSONAL_PREFS) delete prefs[k];
  replaceAll({ prefs, sync: { uid: u.uid, email: u.email } });
}

/**
 * Empties the account without removing it: the cloud first (with the sync stopped, so nothing
 * here is pushed back while it is being deleted), then this laptop. Another device that still
 * holds the data and is signed in to this account will upload it again.
 */
export async function eraseAccountData() {
  const u = cloudUser();
  if (!u) throw new Error('Not logged in.');
  stop();
  try { await wipeCloudData({ profile: false }); freshFor(u); }
  finally { if (syncUser()) start(u); }
}

/**
 * CLEARS WHAT CAME ALONG, KEEPS WHAT IS HIS: journal, ideas, books, saved quotes, money rows and
 * the Spartan log go, and Focus sessions from before today; tasks (with their ticks and history),
 * today's Focus time, the name and photo, and how
 * this laptop is set up stay. Unlike eraseAccountData it does not wipe the cloud - a phone that
 * still holds the data would simply upload it again. Every item is DELETED, the way a single
 * delete is: a tombstone goes to the cloud, and the phone removes its copy on its next sync.
 * The lists the app needs to work (sports, exercises, foods, money categories and accounts) stay.
 * A copy of everything is put in snapshots/account-<time>.json first.
 */
const CLEARED = {
  journal: () => true, ideas: () => true, books: () => true, quotes: () => true,
  money: id => /^(t|g|r):/.test(id),
  sport: id => /^(p|s|fe|w|sl|wd):/.test(id),
  // Focus keeps TODAY only: what is older came along from the account this laptop held before
  focus: id => Number(id) < new Date().setHours(0, 0, 0, 0)
};
export function eraseExceptTasksAndFocus() {
  window.desktop?.snapshot('account', JSON.stringify(getState()));
  let n = 0;
  storeUpdate(s => {
    const y = syncState(s);
    for (const [kind, goes] of Object.entries(CLEARED)) {
      const a = ADAPTERS[kind], raw = y.raw[kind] || {};
      const ids = new Set([...Object.keys(a.items(s, raw)), ...Object.keys(y.base[kind] || {})]);
      for (const id of ids) if (goes(id)) { tombstone(s, kind, id); a.apply(s, id, null, raw); n++; }
    }
  });
  if (uid) requestSync(Object.keys(CLEARED), 0);
  return n;
}

function start(u) {
  stop();
  const before = getState().sync?.uid;
  if (before && before !== u.uid) freshFor(u);
  uid = u.uid;
  update(s => {
    const y = syncState(s);
    migrateTaskIds(s);
    if (y.uid && y.uid !== uid) { y.base = {}; y.raw = {}; y.seen = {}; y.taskPushed = {}; }  // another account: start over
    y.uid = uid; y.email = u.email;
    // The taskdel kind carries laptop deletions; its own raw is the list, so treat it as local.
  }, { silent: true });
  // The taskdel adapter's items come from raw, which it owns - keep raw for it across merges.
  // "This account was here today" - once a day. The server clears the cloud files of an unpaid
  // account that has not been seen for a month (functions: freeIdleSweep).
  const seenDay = Math.floor(Date.now() / 864e5);
  if (syncState(getState()).seenDay !== seenDay) {
    setDoc(doc(firestore(), 'users', uid), { lastSeenAt: Date.now() }, { merge: true })
      .then(() => update(s => { syncState(s).seenDay = seenDay; }, { silent: true })).catch(() => {});
  }
  unsubs.push(onSnapshot(collection(firestore(), 'users', uid, 'tasks'), onTasksSnapshot, e => setStatus({ state: 'error', error: e.message })));
  for (const kind of KINDS) {
    unsubs.push(onSnapshot(manifestRef(kind), snap => {
      remoteUpdated[kind] = snap.exists() ? snap.data().updatedAt : 0;
      if (remoteUpdated[kind] !== (syncState(getState()).seen[kind] || 0)) requestSync([kind], 0);
    }, e => setStatus({ state: 'error', error: e.code === 'permission-denied' ? 'The cloud refused the sync (rules not deployed yet?)' : e.message })));
  }
  requestSync();
}

function stop() {
  unsubs.forEach(f => f());
  unsubs = [];
  uid = null;
  tasksSeen = false;
  setStatus({ state: 'off' });
}

export function startSync() {
  initCloud();
  onSyncUser(u => (u ? start(u) : stop()));
  // Every local change: sync soon after (debounced).
  onAnyChange(() => { if (uid && !applying) requestSync(); });
  // Sleep or a dropped connection can leave the listeners quietly stale: on 2026-11-01 the laptop
  // showed 40% in the morning while the phone had 71%, and caught up only once the phone was
  // opened. So on every return (window focus, back online, the screen waking) and every 5 minutes,
  // the listeners are set up again, which re-reads the tasks and every kind from the cloud.
  let lastKick = Date.now();
  const catchUp = () => {
    if (!uid || Date.now() - lastKick < 60e3) return;
    lastKick = Date.now();
    const u = { uid, email: syncState(getState()).email };
    start(u);
  };
  window.addEventListener('focus', catchUp);
  window.addEventListener('online', catchUp);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) catchUp(); });
  setInterval(catchUp, 5 * 60e3);
}
