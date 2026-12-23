// App Preferences, the notification switches, the Accountability Mirror and the dream's goal, the
// same on the laptop and on the phone - the laptop's half of the phone's sync/SettingsSync.kt
// (keep the two in step: same keys, same value shapes, same seeds).
//
// One document next to the sync manifests, users/{uid}/sync/settings:
//   {updatedAt, chunkCount: 0, by, v, vals: {key: value}, ats: {key: millis}}
// Every key carries its OWN stamp - a sound switched on the phone must not undo a Mirror line
// typed here a minute earlier - and every write is a MERGE of the keys that changed. Newest wins,
// per key.
//
// SEEDS. A key nobody has changed since this feature arrived is stamped 2 when the phone sends it
// and 1 when the laptop does, and only when it differs from the default. So the first start after
// the update does not flatten the other device's choices with defaults, and when both devices had
// their own the phone's wins. Real changes are stamped with the clock, far above both.
//
// THE MIRROR'S PHOTO OR VIDEO travels as a file: Storage users/{uid}/backup_media/mirrorframe/
// mirror_<millis>.<jpg|png|webp|mp4>, its name as vals.mirrorFile ('' = no picture). A photo up to
// 10 MB, an mp4 up to 40 MB; anything else stays on the device it was chosen on.
//
// What this laptop knows is kept in state.settingsSync.
import { doc, onSnapshot, setDoc } from '../vendor/firebase.js';
import { put, remove, download } from './mediastore.js';
import { getState, update, onAnyChange } from './store.js';
import { initCloud, syncUser as cloudUser, firestore, onSyncUser as onUser } from './cloud.js';
import { firebaseConfig } from './firebase-config.js';

const SEED = 1;                       // the phone seeds with 2
const NAME = /^mirror_\d{10,16}\.(jpg|png|webp|mp4)$/;
const MAX_IMAGE = 10 * 1024 * 1024, MAX_VIDEO = 40 * 1024 * 1024;
const EXT = { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', mp4: 'mp4' };
const TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4' };
const FILE = 'mirrorFile';

const pad = n => String(n).padStart(2, '0');
const ymd = ms => { if (!(ms > 0)) return ''; const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fromYmd = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]).getTime() : null; };
const hhmm = /^\d{2}:\d{2}$/;
const jsonText = name => ({
  get: s => { const o = s.prefs[name]; return o && typeof o === 'object' && Object.keys(o).length ? JSON.stringify(o) : '{}'; },
  set: (s, v) => { let o = {}; try { o = JSON.parse(v || '{}'); } catch (_) { /* keep empty */ } s.prefs[name] = o && typeof o === 'object' && !Array.isArray(o) ? o : {}; },
  def: '{}'
});
const bool = (name, def = true) => ({ get: s => !!s.prefs[name], set: (s, v) => { s.prefs[name] = !!v; }, def });

// Laptop name -> how it reads and writes here. The phone maps the same names onto its own keys.
const KEYS = {
  // Aurelius: what stands typed in the field but not sent yet.
  chatDraft: { get: s => s.prefs.chatDraft || '', set: (s, v) => { s.prefs.chatDraft = String(v || '').slice(0, 20000); }, def: '' },
  notifications: bool('notifications'),
  reminders: bool('reminders'),                 // Task Deadline Alerts
  notifSummary: bool('notifSummary'),
  notifStreak: bool('notifStreak'),
  notifMissed: bool('notifMissed'),
  notifPostponed: bool('notifPostponed'),       // the phone's "stalled task"
  animations: bool('animations'),
  sounds: bool('sounds', false),
  focusStartSound: bool('focusStartSound', false),
  focusEndSound: bool('focusEndSound', false),
  autoOpenLastPage: bool('autoOpenLastPage', false),
  welcomeScreen: bool('welcomeScreen'),
  streakVariant: { get: s => s.prefs.streakVariant === 'woman' ? 'woman' : 'man', set: (s, v) => { s.prefs.streakVariant = v === 'woman' ? 'woman' : 'man'; }, def: 'man' },
  // "HH:MM-HH:MM", or '' when there are no silent hours.
  silent: {
    get: s => { const { silentFrom: f, silentTo: t } = s.prefs; return hhmm.test(f || '') && hhmm.test(t || '') && f !== t ? `${f}-${t}` : ''; },
    set: (s, v) => { const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(v || ''); s.prefs.silentFrom = m ? m[1] : ''; s.prefs.silentTo = m ? m[2] : ''; },
    def: ''
  },
  dreamTitle: { get: s => (s.dream.title || '').trim(), set: (s, v) => { s.dream.title = String(v || '').slice(0, 200); }, def: '' },
  dreamDeadline: { get: s => ymd(s.dream.deadline), set: (s, v) => { s.dream.deadline = fromYmd(v); }, def: '' },
  focusModes: {
    get: s => (s.focus.modes || []).filter(t => typeof t === 'string' && t.trim()),
    set: (s, v) => {
      const l = Array.isArray(v) ? [...new Set(v.filter(t => typeof t === 'string' && t.trim()).map(t => t.trim()))].slice(0, 16) : [];
      if (!l.length) return;
      s.focus.modes = l;
      if (!l.includes(s.focus.mode)) s.focus.mode = l[0];
    },
    def: []
  },
  mirrorItems: {
    get: s => (s.mirror.items || []).filter(t => typeof t === 'string' && t.trim()),
    set: (s, v) => { s.mirror.items = Array.isArray(v) ? v.filter(t => typeof t === 'string' && t.trim()).slice(0, 500) : []; },
    def: []
  },
  mirrorClean: {
    get: s => { const c = s.mirror.clean || {}; return { startedAt: c.startedAt || 0, bestMs: c.bestMs || 0, relapses: c.relapses || 0 }; },
    set: (s, v) => { s.mirror.clean = { startedAt: +v?.startedAt || 0, bestMs: +v?.bestMs || 0, relapses: +v?.relapses || 0 }; },
    def: { startedAt: 0, bestMs: 0, relapses: 0 }
  },
  // Sent as JSON TEXT, not as maps: a merge write deep-merges maps, so a star or a week taken away
  // would never leave the cloud. {quote words: 1..5} / {week name: [plan rows]} / the week in use.
  scrollStreak: jsonText('scrollStreak'),   // from the phone only
  quoteStars: jsonText('quoteStars'),
  planPresets: jsonText('planPresets'),
  planPreset: { get: s => s.prefs.planPreset || '', set: (s, v) => { s.prefs.planPreset = String(v || '').slice(0, 80); }, def: '' },
  mirrorAudio: { get: s => s.mirror.audio !== false, set: (s, v) => { s.mirror.audio = v !== false; }, def: true },
  // Daedalus overview: true = "With cover", false = "Name only" (phone pref_ideas_show_covers).
  ideaCovers: { get: s => s.prefs.ideaCovers !== false, set: (s, v) => { s.prefs.ideaCovers = v !== false; }, def: true },
  ideaMap: jsonText('ideaMap'),
  // The 3D graph of pages: its shape and whether names show (phone idea_graph_shape / idea_graph_names).
  graphShape: { get: s => s.prefs.graphShape || 'free', set: (s, v) => { s.prefs.graphShape = String(v || 'free').slice(0, 20); }, def: 'free' },
  graphNames: { get: s => s.prefs.graphNames !== false, set: (s, v) => { s.prefs.graphNames = v !== false; }, def: true },
  // Habit challenges (habitstats.js): { taskId: "yyyy-MM-dd|len" }, phone app_preferences habit_challenges.
  habitChallenges: jsonText('habitChallenges'),
  // Goals: the whole list as JSON text (the phone's goals_prefs/goals_v2); '[]' = untouched.
  goals: {
    get: s => (Array.isArray(s.prefs.goalsV2) && s.prefs.goalsV2.length ? JSON.stringify(s.prefs.goalsV2) : '[]'),
    set: (s, v) => { let a = []; try { a = JSON.parse(v || '[]'); } catch (_) { /* keep empty */ } s.prefs.goalsV2 = Array.isArray(a) ? a : []; },
    def: '[]'
  },
  // The optional Bible (pages/five/bible.js): on/off, where you stopped ("GEN:3"), what is read ({GEN:[0,1]} - merged as a union).
  bibleOn: bool('bible', false),
  biblePlace: { get: s => s.prefs.biblePlace || '', set: (s, v) => { if (/^[0-9A-Z]{3}:\d{1,3}$/.test(v || '')) s.prefs.biblePlace = v; }, def: '' },
  // Bible in a year: "startMillis:chaptersReadAtStart", '' = no plan.
  bibleYear: {
    get: s => (s.prefs.bibleYear ? `${s.prefs.bibleYear.start}:${s.prefs.bibleYear.base}` : ''),
    set: (s, v) => { const m = /^(\d+):(\d+)$/.exec(v || ''); if (m) s.prefs.bibleYear = { start: +m[1], base: +m[2] }; else if (v === '') delete s.prefs.bibleYear; },
    def: ''
  },
  // Bible reading time: each device counts its own and only shows the other's.
  bibleMinLaptop: { get: s => s.prefs.bibleMinLaptop | 0, set: (s, v) => { s.prefs.bibleMinLaptop = Math.max(s.prefs.bibleMinLaptop | 0, v | 0); }, def: 0 },
  bibleMinPhone: { get: s => s.prefs.bibleMinPhone | 0, set: (s, v) => { s.prefs.bibleMinPhone = v | 0; }, def: 0 },
  bibleRead: {
    get: s => { const r = s.prefs.bibleRead || {}, o = {}; for (const k of Object.keys(r).sort()) { const a = [...new Set(r[k] || [])].sort((x, y) => x - y); if (a.length) o[k] = a; } return JSON.stringify(o); },
    set: (s, v) => { let o = {}; try { o = JSON.parse(v || '{}'); } catch (_) { return; } const r = (s.prefs.bibleRead ||= {}); for (const k of Object.keys(o)) if (/^[0-9A-Z]{3}$/.test(k) && Array.isArray(o[k])) r[k] = [...new Set([...(r[k] || []), ...o[k].filter(n => Number.isInteger(n))])].sort((x, y) => x - y); },
    def: '{}'
  },
  cleanHistory: jsonText('cleanHistory'),   // Mirror: { run start ms: broken at ms }
  grayscale: jsonText('grayscale'),         // { on, from: "06:55", to: "22:00" } - the whole device in black and white   // Daedalus map: where each page sits and its size
};

let unsub = null, applying = false, busy = Promise.resolve(), timer = 0;
const mine = s => (s.settingsSync ||= { at: {}, dirty: {}, seen: {}, last: {}, file: '' });
const json = v => JSON.stringify(v);
// The Mirror's picture is compared by its local uri; the cloud only ever sees the file name.
const localOf = (s, k) => k === FILE ? (s.mirror.mediaUri || '') : json(KEYS[k].get(s));
const pointer = uid => doc(firestore(), 'users', uid, 'sync', 'settings');
const path = (uid, file) => `users/${uid}/backup_media/mirrorframe/${file}`;
const queue = fn => (busy = busy.then(fn).catch(e => console.warn('settings sync', e?.code || e?.message || e)));
const ALL = [...Object.keys(KEYS), FILE];

/** Sends every key marked dirty (and the seeds in [seeds]) in one merge. */
async function push(seeds = []) {
  const user = cloudUser(); if (!user) return;
  const c = mine(getState()), vals = {}, ats = {};
  const keys = new Set([...ALL.filter(k => c.dirty[k]), ...seeds]);
  if (!keys.size) return;
  for (const k of keys) {
    const at = c.dirty[k] ? (c.at[k] || Date.now()) : SEED;
    if (k === FILE) {
      const file = await uploadMirror(user, at);
      if (file == null) { keys.delete(k); continue; }
      vals[k] = file;
    } else vals[k] = KEYS[k].get(getState());
    ats[k] = at;
  }
  if (!Object.keys(ats).length) return;
  await setDoc(pointer(user.uid), { updatedAt: Date.now(), chunkCount: 0, by: 'laptop', v: 1, vals, ats }, { merge: true });
  update(x => {
    const m = mine(x);
    for (const k of Object.keys(ats)) {
      if (m.dirty[k] && (m.at[k] || 0) > ats[k]) continue;    // changed again while this was going up
      m.dirty[k] = false; m.at[k] = ats[k]; m.seen[k] = ats[k];
    }
  }, { silent: true });
}

/** The Mirror's picture into Storage. The file name, '' for none, or null when it stays here. */
async function uploadMirror(user, at) {
  const s = getState(), c = mine(s), uri = s.mirror.mediaUri;
  let file = '';
  if (uri) {
    const ext = EXT[(uri.split('?')[0].split('.').pop() || '').toLowerCase()];
    const bytes = ext ? new Uint8Array(await (await fetch(uri)).arrayBuffer()) : null;
    if (!bytes || !bytes.length || bytes.length > (ext === 'mp4' ? MAX_VIDEO : MAX_IMAGE)) {
      update(x => { const m = mine(x); m.dirty[FILE] = false; m.localOnlyAt = at; }, { silent: true });   // too big / webm: it stays here - and an older picture from the cloud may not replace it
      return null;
    }
    file = `mirror_${at > 2 ? at : Date.now()}.${ext}`;
    await put(path(user.uid, file), bytes, TYPE[ext], uri);
  }
  if (c.file && c.file !== file) { try { await remove(path(user.uid, c.file)); } catch (_) { /* already gone */ } }
  update(x => { mine(x).file = file; }, { silent: true });
  return file;
}

async function pullMirror(user, file) {
  if (!file) return { uri: null, video: false };
  if (!NAME.test(file)) return undefined;
  const url = `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(path(user.uid, file))}?alt=media`;
  const uri = await download(window.desktop.profileDownload, url);
  return uri ? { uri, video: file.endsWith('.mp4') } : undefined;   // undefined: not there yet, try again later
}

function onPointer(snap) {
  const d = snap.exists() ? snap.data() : {};
  const vals = d.vals || {}, ats = d.ats || {};
  queue(async () => {
    const user = cloudUser(); if (!user) return;
    const s = getState(), c = mine(s);
    const seeds = [], take = {};
    for (const k of ALL) {
      let at = +ats[k] || 0;
      if (k === 'mirrorClean' && k in vals) {
        // not decided by clocks: more relapses = newer; same: running beats stopped; both running: the earlier start
        const a = KEYS[k].get(s), b = vals[k] || {};
        const cmp = (a.relapses || 0) !== (+b.relapses || 0) ? Math.sign((a.relapses || 0) - (+b.relapses || 0))
          : (a.startedAt || 0) === (+b.startedAt || 0) ? Math.sign((a.bestMs || 0) - (+b.bestMs || 0))
          : ((a.startedAt || 0) > 0) !== ((+b.startedAt || 0) > 0) ? ((a.startedAt || 0) > 0 ? 1 : -1)
          : ((a.startedAt || 0) < (+b.startedAt || 0) ? 1 : -1);
        if (cmp >= 0) { if (cmp > 0 && !c.dirty[k]) { c.dirty[k] = true; c.at[k] = Date.now(); } continue; }
        at = Math.max(at, (c.seen[k] || 0) + 1);
      } else
      if (c.dirty[k] && (c.at[k] || 0) >= at) continue;                    // ours is newer: push() sends it
      if (k === FILE && (c.localOnlyAt || 0) >= at) continue;              // a newer picture kept on this laptop only
      if (at > (c.seen[k] || 0)) take[k] = at;
      else if (!at && !(c.seen[k] > 0) && !c.dirty[k]) {
        // Never sent from anywhere: seed it when this laptop has something of its own.
        const own = k === FILE ? !!s.mirror.mediaUri : json(KEYS[k].get(s)) !== json(KEYS[k].def);
        if (own) seeds.push(k);
      }
    }
    if (Object.keys(take).length) {
      let mirror;
      if (take[FILE] != null) { mirror = await pullMirror(user, vals[FILE] || ''); if (mirror === undefined) delete take[FILE]; }
      applying = true;
      try {
        update(x => {
          const m = mine(x);
          for (const k of Object.keys(take)) {
            if (k === FILE) { x.mirror.mediaUri = mirror.uri; x.mirror.video = mirror.video; m.file = vals[FILE] || ''; }
            else if (k in vals) KEYS[k].set(x, vals[k]);
            m.seen[k] = take[k]; m.dirty[k] = false; m.last[k] = localOf(x, k);
            // our reading was ahead of the phone's copy: the union has to go back up
            if (k === 'bibleRead' && json(KEYS[k].get(x)) !== json(vals[k])) { m.dirty[k] = true; m.at[k] = Date.now(); }
          }
        });
      } finally { applying = false; }
    }
    await push(seeds);
  });
}

export function startSettingsSync() {
  if (!window.desktop?.profileDownload) return;
  initCloud();
  { const s = getState(), c = mine(s); for (const k of ALL) if (c.last[k] == null) c.last[k] = localOf(s, k); }
  // Settings, the Mirror page or the dream sheet changed something: a local change to send.
  onAnyChange(s => {
    if (applying) return;
    const c = mine(s);
    let changed = false;
    for (const k of ALL) {
      const v = localOf(s, k);
      if (v === c.last[k]) continue;
      c.last[k] = v; c.at[k] = Date.now(); c.dirty[k] = true; changed = true;
    }
    if (changed && cloudUser()) { clearTimeout(timer); timer = setTimeout(() => queue(() => push()), 600); }
  });
  onUser(u => {
    unsub?.(); unsub = null;
    // Another account: what was seen and sent belonged to the last one.
    if (u && mine(getState()).uid !== u.uid) update(x => { Object.assign(mine(x), { uid: u.uid, at: {}, dirty: {}, seen: {}, file: '' }); }, { silent: true });
    if (u) unsub = onSnapshot(pointer(u.uid), onPointer, e => console.warn('settings listen', e?.code || e?.message));
  });
}
