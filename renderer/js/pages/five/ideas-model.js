// Daedalus pages in the PHONE's own shape (IdeaPage / IdeaBlock), so the laptop edits the same
// blocks the phone does instead of a text copy of them.
//
//   page:  { id, title, coverUri, blocks, pinned, pinnedOrder, inboxDay, createdAt, updatedAt }
//   block: { id, type, text, mediaUri, headingLevel, checked, colorHex, url, number, target,
//            dateMillis, videoNote, description }
//
// `type` is a plain string (a block type from a newer phone build survives here untouched), and
// every block carries every field with its "not set" value, exactly as Gson writes them.
//
// MEDIA STAYS WHERE IT WAS MADE. A photo, picture from the web or voice note added on the laptop
// is a media:// file in this app's folder - the phone could not open it - so such blocks are held
// back from the cloud and kept in place when the phone's version of the page comes in. Photos
// from the phone arrive as content:// addresses the laptop cannot open, and show as "on your phone".

export const T = {
  TEXT: 'text', HEADING: 'heading', TODO: 'todo', BULLET: 'bullet', NUMBERED: 'numbered', QUOTE: 'quote',
  CALLOUT: 'callout', DIVIDER: 'divider', COUNTER: 'counter', TARGET: 'target', DATE: 'date',
  LINK: 'link', PLACE: 'place', IMAGE: 'image', VOICE: 'voice', VIDEO: 'video',
  // A page inside this page, or a link to another page. `url` holds the other page's id. It syncs
  // like any block: the phone keeps `type` as a string, so a build that does not know it shows
  // the title as a plain line (IdeaBlocksAdapter falls back to text) and carries it back whole.
  PAGE: 'page'
};
/** Blocks with a line of text the caret can sit in. */
export const TEXTUAL = [T.TEXT, T.HEADING, T.TODO, T.BULLET, T.NUMBERED, T.QUOTE, T.CALLOUT];
/** IdeaBlockType.TEXTLESS - no preview text comes from these. */
export const TEXTLESS = [T.DIVIDER, T.IMAGE, T.VIDEO];

export function block(type = T.TEXT, extra = {}) {
  return {
    id: crypto.randomUUID(), type, text: '', mediaUri: null, headingLevel: 1, checked: false, colorHex: null,
    url: null, number: 0, target: 0, dateMillis: null, videoNote: false, description: '', indent: 0, ...extra
  };
}

export function page(extra = {}) {
  const now = Date.now();
  return { id: crypto.randomUUID(), title: '', coverUri: null, blocks: [], pinned: false, pinnedOrder: 0, inboxDay: null, createdAt: now, updatedAt: now, ...extra };
}

/** A media:// file of this laptop - never sent to the phone. */
export const laptopOnly = b => /^media:/.test(b?.mediaUri || '');
/** A phone file (content://, file://) - the laptop can only say it exists. */
export const phoneOnly = uri => !!uri && !/^(media:|https?:|data:)/.test(uri);

// A PAGE'S PHOTOS, VIDEOS AND VOICE NOTES travel the way the journal's do (chatmedia.js): the file
// goes to Storage, and the cloud block names it in `cloudFile` (+ `cloudMime`) and carries no
// device path. Each device points the block at its own copy. state.sync.media maps a local file to
// its cloud name - the same map the journal uses. The phone's half is LiveSync's IDEAS adapter.
export const MEDIA_BLOCKS = ['image', 'video', 'voice'];
const cloudNameOf = (s, uri) => s.sync?.media?.[uri] || null;
export const localOfCloud = (s, name) => Object.keys(s.sync?.media || {}).find(u => s.sync.media[u] === name) || null;
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', m4a: 'audio/mp4', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };
/** The mime of a media:// file of a page block, from its extension and the block's type. */
export function blockMime(b) {
  const ext = (b.mediaUri || '').split('?')[0].split('.').pop().toLowerCase();
  const m = MIME[ext] || '';
  if (b.type === 'voice' && m.startsWith('video/')) return m.replace('video/', 'audio/');
  return m;
}

// ---------- Words in their own colour or weight inside one line ----------
// block.runs = [{ s, e, c, b }]: from character s to e the words are in colour c (a hex, or null)
// and bold when b is set. Laptop only, like indent and align: the phone writes a block back
// without them, and they are kept here for as long as the line's text is still the same.
export function sliceRuns(runs, from, to = Infinity) {
  return (runs || []).map(r => ({ ...r, s: Math.max(r.s, from) - from, e: Math.min(r.e, to) - from })).filter(r => r.e > r.s);
}
export const shiftRuns = (runs, by) => (runs || []).map(r => ({ ...r, s: r.s + by, e: r.e + by }));

// ---------- Pages inside pages, and links between them ----------
const norm = t => (t || '').trim().toLowerCase();
/** [[Page name]] written anywhere in a line of text. */
export const MENTION = /\[\[([^\[\]]+)\]\]/g;
/** The ids of the pages this page points at: its page blocks and every [[name]] in its text. */
// One index for a whole pass over the pages: a search per page made 1000 pages a million steps a time.
// Dropped as soon as the pass ends, so an edit is never missed.
let idx = null;
function indexOf(ideas) {
  if (idx?.ideas === ideas && idx.n === ideas.length) return idx;
  idx = { ideas, n: ideas.length, byId: new Map(), byTitle: new Map(), kids: new Map() };
  for (const x of ideas) {
    idx.byId.set(x.id, x);
    if (norm(x.title)) idx.byTitle.set(norm(x.title), x.id);
    if (x.parentId) (idx.kids.get(x.parentId) || idx.kids.set(x.parentId, []).get(x.parentId)).push(x.id);
  }
  queueMicrotask(() => { idx = null; });
  return idx;
}
export function linksOf(p, ideas) {
  const out = new Set();
  const { byId, byTitle, kids } = indexOf(ideas);
  for (const b of p.blocks || []) {
    if (b.type === T.PAGE) { if (b.url && byId.has(b.url)) out.add(b.url); continue; }
    for (const m of (b.text || '').matchAll(MENTION)) { const id = byTitle.get(norm(m[1])); if (id) out.add(id); }
  }
  for (const id of kids.get(p.id) || []) out.add(id);
  out.delete(p.id);
  return [...out];
}
/** The page this one lives inside. The link block in the parent is not required: it gets lost, and a page inside must not jump out onto the overview. */
export function parentOf(p, ideas) {
  if (!p?.parentId) return null;
  const par = indexOf(ideas).byId.get(p.parentId);
  return par && par !== p && par.parentId !== p.id ? par : null;
}

// ---------- Reading a page ----------
export function previewText(p) {
  const b = (p.blocks || []).find(x => !TEXTLESS.includes(x.type) && (x.text || '').trim());
  return b ? b.text.trim().replace(/\s+/g, ' ') : '';
}
export const taskCount = p => (p.blocks || []).filter(b => b.type === T.TODO).length;
export const doneCount = p => (p.blocks || []).filter(b => b.type === T.TODO && b.checked).length;
export function wordCount(p) {
  return [p.title, ...(p.blocks || []).map(b => b.text)].join(' ').trim().split(/\s+/).filter(Boolean).length;
}
export function haystack(p) {
  return [p.title, ...(p.blocks || []).map(b => `${b.text || ''} ${b.url || ''}`)].join(' ').toLowerCase();
}
export function isEmpty(p) {
  return !(p.title || '').trim() && !p.coverUri && !(p.blocks || []).some(b => (b.text || '').trim() || b.mediaUri || b.url);
}
/** The number a numbered row shows: counts back to the start of this run of numbered blocks. */
export function ordinal(blocks, i) {
  let n = 1;
  for (let k = i - 1; k >= 0 && blocks[k].type === T.NUMBERED; k--) n++;
  return n;
}

/** The page as plain text for Copy - markdown-ish, like IdeaPage.toPlainText. */
export function toPlainText(p) {
  const out = [];
  if (p.title) out.push(p.title, '');
  (p.blocks || []).forEach((b, i) => {
    switch (b.type) {
      case T.HEADING: out.push('#'.repeat(Math.min(3, Math.max(1, b.headingLevel || 1))) + ' ' + b.text, ''); break;
      case T.TODO: out.push(`${b.checked ? '[x]' : '[ ]'} ${b.text}`); break;
      case T.BULLET: out.push(`- ${b.text}`); break;
      case T.NUMBERED: out.push(`${ordinal(p.blocks, i)}. ${b.text}`); break;
      case T.QUOTE: out.push(`> ${b.text}`, ''); break;
      case T.CALLOUT: out.push(`! ${b.text}`, ''); break;
      case T.DIVIDER: out.push('---', ''); break;
      case T.COUNTER: out.push(`${b.text || 'Count'}: ${b.number}`); break;
      case T.TARGET: out.push(`${b.text || 'Target'}: ${b.number}/${b.target}`); break;
      case T.DATE: out.push(`${b.text || 'Date'}: ${dateLabel(b)}`); break;
      case T.LINK: case T.PLACE: out.push(b.text || b.url || ''); break;
      case T.IMAGE: out.push('[image]'); break;
      case T.VOICE: out.push(`[voice note] ${b.text || 'Voice note'}`); break;
      case T.VIDEO: out.push(`[video] ${b.text || 'Video'}`); break;
      default: if ((b.text || '').trim()) out.push(b.text, '');
    }
  });
  return out.join('\n').trim();
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "12 Mar 2026 · in 5 days" - IdeaBlock.dateLabel, compared by calendar day. */
export function dateLabel(b) {
  if (!b.dateMillis) return 'Pick a date…';
  const d = new Date(b.dateMillis);
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const days = Math.round((day(d) - day(new Date())) / 864e5);
  const rel = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : days > 0 ? `in ${days} days` : `${-days} days ago`;
  return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()} · ${rel}`;
}

// ---------- The old laptop format (title + body text) ----------
function lineBlock(line) {
  let m;
  if ((m = line.match(/^(#{1,3}) (.*)$/))) return block(T.HEADING, { headingLevel: m[1].length, text: m[2] });
  if ((m = line.match(/^\[( |x|X)\] ?(.*)$/))) return block(T.TODO, { checked: m[1] !== ' ', text: m[2] });
  if ((m = line.match(/^[-*•] (.*)$/))) return block(T.BULLET, { text: m[1] });
  if ((m = line.match(/^\d+[.)] (.*)$/))) return block(T.NUMBERED, { text: m[1] });
  if ((m = line.match(/^> ?(.*)$/))) return block(T.QUOTE, { text: m[1] });
  if ((m = line.match(/^! (.*)$/))) return block(T.CALLOUT, { text: m[1] });
  if (/^-{3,}$/.test(line)) return block(T.DIVIDER);
  return block(T.TEXT, { text: line });
}

/**
 * Pages saved by laptop builds before 0.10 kept only { title, body }. They become blocks once -
 * from the phone's last copy of the page when there is one (it has the photos and links the old
 * laptop could not show), otherwise from the text.
 */
export function ensureIdeas(s) {
  const raw = s.sync?.raw?.ideas || {};
  for (const p of s.ideas || []) {
    if (Array.isArray(p.blocks)) { delete p.body; delete p.hasMedia; continue; }
    const cloud = raw[p.id];
    const lines = String(p.body || '').split('\n');
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    const fromText = lines.map(lineBlock);
    const cloudText = cloud?.blocks ? cloud.blocks.filter(b => TEXTUAL.includes(b.type) || b.type === T.DIVIDER).map(b => b.text || '').join('\n') : null;
    p.blocks = cloud?.blocks && cloudText === fromText.map(b => b.text).join('\n')
      ? cloud.blocks.map(b => ({ ...block(b.type), ...b }))
      : fromText.length ? fromText : [];
    if (p.coverUri === undefined) p.coverUri = cloud?.coverUri ?? null;
    if (p.pinnedOrder === undefined) p.pinnedOrder = cloud?.pinnedOrder ?? 0;
    if (p.inboxDay === undefined) p.inboxDay = cloud?.inboxDay ?? null;
    delete p.body; delete p.hasMedia;
  }
}

// ---------- Layout the other side must not wipe ----------
// A phone that stored a page with an older build (no `cols` field) sends every line back with
// cols: 0 after it updates - a value, not an absence, so it used to win. 0 / false on a line with
// words therefore means "not known": ours stays. A real "back to one column" from another device
// is cols: 1, or 0 on an empty line (the phone's Enter that ends the columns).
function keptLayout(o, b) {
  const out = {};
  if (!o || !(b.text || '')) return out;
  if (o.cols > 1 && !b.cols) out.cols = o.cols;
  if (o.indent && !b.indent) out.indent = o.indent;
  if (o.inline && !b.inline) out.inline = true;
  return out;
}

/** Puts lost columns back from older copies of the pages (newest first). Only pages that have no
 *  column line left at all are touched. Returns the number of lines restored. */
export function restoreColumns(ideas, olderCopies) {
  let n = 0;
  for (const p of ideas || []) {
    if ((p.blocks || []).some(b => b.cols > 1)) continue;
    const had = olderCopies.map(list => (list || []).find(x => x.id === p.id)).find(x => x?.blocks?.some(b => b.cols > 1));
    if (!had) continue;
    const cols = new Map(had.blocks.filter(b => b.cols > 1).map(b => [b.id, b.cols]));
    let hit = 0;
    for (const b of p.blocks) if (cols.has(b.id)) { b.cols = cols.get(b.id); hit++; }
    if (hit) { p.updatedAt = Date.now(); n += hit; }
  }
  return n;
}

// ---------- Sync (used by sync.js) ----------
/** The cover as it travels: a web address as it is, a file here by its cloud name. */
function coverOut(s, p, r) {
  if (!/^media:/.test(p.coverUri || '')) return { coverUri: p.coverUri ?? null, coverCloud: p.coverUri ? null : (p.coverCloud ?? null), coverMime: p.coverUri ? null : (p.coverMime ?? null) };
  const name = cloudNameOf(s, p.coverUri);
  if (!name) return { coverUri: r.coverUri ?? null, coverCloud: r.coverCloud ?? null, coverMime: r.coverMime ?? null };
  return { coverUri: null, coverCloud: name, coverMime: p.coverMime || 'image/jpeg' };
}

export const ideasAdapter = {
  items(s, raw) {
    const out = {};
    for (const p of s.ideas) {
      const r = raw[p.id] || {};
      out[p.id] = {
        ...r, id: p.id, title: p.title || '',
        // A laptop cover is a file here: it goes out by its cloud name once uploaded (chatmedia
        // pushMedia), and until then the phone keeps whatever cover it had.
        ...coverOut(s, p, r),
        // A laptop file goes out once it is in the cloud (named, no path); until then it stays here.
        blocks: (p.blocks || []).flatMap(b => {
          if (!laptopOnly(b)) return [b];
          const name = cloudNameOf(s, b.mediaUri);
          if (!name || !MEDIA_BLOCKS.includes(b.type)) return [];
          const { mediaUri, ...rest } = b;
          return [{ ...rest, cloudFile: name, cloudMime: b.cloudMime || blockMime(b) }];
        }),
        pinned: !!p.pinned, pinnedOrder: p.pinnedOrder | 0, inboxDay: p.inboxDay ?? null,
        parentId: p.parentId ?? null,
        createdAt: p.createdAt, updatedAt: p.updatedAt
      };
    }
    return out;
  },
  apply(s, id, x) {
    const i = s.ideas.findIndex(v => v.id === id);
    if (!x) { if (i >= 0) s.ideas.splice(i, 1); return; }
    const v = i >= 0 ? s.ideas[i] : page({ id });
    // The phone writes a block back without the fields it does not know: the indent, align and
    // size (a list line in a heading's size) stay ours.
    const old = v.blocks || [];
    const was = new Map(old.map(b => [b.id, b]));
    const incoming = (x.blocks || []).map(b => {
      const o = was.get(b.id), same = o && (o.text || '') === (b.text || '');
      const out = { ...block(b.type), indent: o?.indent || 0, ...(o?.inline ? { inline: true } : {}), ...(o?.align ? { align: o.align } : {}), ...(o?.size ? { size: o.size } : {}), ...(o?.cols ? { cols: o.cols } : {}), ...(same && o.runs?.length ? { runs: o.runs } : {}), ...b, ...keptLayout(o, b) };
      // A file in the cloud: this laptop's copy, or nothing yet (sync.js wantMedia fetches it).
      if (b.cloudFile) out.mediaUri = localOfCloud(s, b.cloudFile) || (laptopOnly(o) && cloudNameOf(s, o.mediaUri) === b.cloudFile ? o.mediaUri : null);
      return out;
    });
    // Put this laptop's own blocks (media, page links) back after the block that stood before them.
    const merged = [...incoming];
    old.forEach((b, k) => {
      // Phones up to 1.0.31 drop page rows when they read a page and send it back with the same
      // edit time (2026-12-04): no edit, so the row was not removed by anyone - it stays.
      if (!laptopOnly(b) && !(b.type === T.PAGE && x.updatedAt === v.updatedAt)) return;
      const prevId = old.slice(0, k).reverse().find(o => merged.some(m => m.id === o.id))?.id;
      const at = prevId ? merged.findIndex(m => m.id === prevId) + 1 : 0;
      const alreadyPlaced = merged.some(m => m.id === b.id);
      if (!alreadyPlaced) merged.splice(at, 0, b);
    });
    Object.assign(v, {
      title: x.title || '', blocks: merged, pinned: !!x.pinned, pinnedOrder: x.pinnedOrder | 0, inboxDay: x.inboxDay ?? null,
      // A cover from the phone's files comes by its cloud name (sync.js wantMedia fetches it).
      coverUri: x.coverCloud ? (localOfCloud(s, x.coverCloud) || (/^media:/.test(v.coverUri || '') && cloudNameOf(s, v.coverUri) === x.coverCloud ? v.coverUri : null))
        : (/^media:/.test(v.coverUri || '') && !x.coverUri ? v.coverUri : (x.coverUri ?? null)),
      coverCloud: x.coverCloud ?? null, coverMime: x.coverMime ?? null,
      // a phone build that does not know parentId writes the page back without it: ours stays
      parentId: x.parentId ?? v.parentId ?? null,
      createdAt: x.createdAt || v.createdAt || Date.now(), updatedAt: x.updatedAt || Date.now()
    });
    if (i < 0) s.ideas.push(v);
  }
};
