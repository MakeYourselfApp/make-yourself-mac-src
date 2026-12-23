// THE BOOK'S OWN FILE - a Socrates book with an EPUB or PDF attached (book.file = media://…,
// book.fileType = 'epub' | 'pdf') opens here as a full-window reader.
// It counts by itself, so nothing is typed by hand:
//  - PAGES: the page you are on is written to book.pagesRead (the furthest reached, never less) and
//    the book's length to book.totalPages. A PDF has real pages; an EPUB has none, so its pages are
//    PRINTED-PAGE SIZED (PAGE_CHARS characters each) - the count stays the same at any window or
//    type size.
//  - TIME: a second counts only while the window is in front and someone touched it in the last
//    IDLE ms. Whole minutes go onto book.timeInvestedMinutes as they pass, and the reading lands
//    in Focus as a session in the "Reading" mode (created if missing) - on close, and every
//    BANK_MS on a long sitting, so a crash loses little. Those sessions sync to the phone like any.
//    The pill at the foot shows that clock live.
//  - PLACE: book.readPos ({ chapter, at } for EPUB, { page } for PDF) - it reopens there.
// MARKS: select text -> a bar with marker colours, underline, "Quote" (also into Saved Quotes, the
// book as its author) and ★. book.highlights = [{ id, color, text, fav, quote, at, ...where }],
// where = { ch, start, end } (character offsets in the chapter's clean text) for EPUB and
// { page, rects: [[x, y, w, h] as fractions of the page] } for PDF. Local to this laptop.
// ZOOM: PDF - touchpad pinch (Chromium sends it as Ctrl+wheel), Ctrl +/-/0, the − % + buttons; the
// page is drawn again sharp at the new size. EPUB - the same keys change the type size.
import { getState, update } from '../../store.js';
import { esc, toast } from '../../ui.js';
import { openScreen } from '../../screen.js';
import { play } from '../../sound.js';
import { openEpub } from './epub.js';
import { openMarks } from './marks.js';
import { flashPlace } from './flash.js';
import { wireTranslate } from './wordtr.js';

const PAGE_CHARS = 1800;
const IDLE = 5 * 60000;
const BANK_MS = 15 * 60000;
const MODE = 'Reading';
const SIZES = [16, 18, 20, 22, 25, 28, 32, 36, 40];
const ZOOM_MIN = 0.5, ZOOM_MAX = 6;
const COLORS = ['yellow', 'green', 'blue', 'pink', 'line'];
const VENDOR = new URL('../../../vendor/pdfjs/', import.meta.url).href;

const bookOf = (s, id) => s.books.find(b => b.id === id);
const marksOf = id => bookOf(getState(), id)?.highlights || [];
const editMarks = (id, fn) => update(s => { const b = bookOf(s, id); if (b) { b.highlights = b.highlights || []; fn(b.highlights, b); } }, { silent: true });
const clockText = ms => { const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s).padStart(2, '0')}`; };

/** The reading clock for one sitting, with its pill. stop() banks what is left. */
export function clock(id, layer) {
  let readMs = 0, banked = 0, minutes = 0, last = Date.now();
  const pill = document.createElement('div');
  pill.className = 'rd-pill';
  pill.innerHTML = '<i></i><span>READING</span><b>0:00</b>';
  layer.appendChild(pill);
  requestAnimationFrame(() => pill.classList.add('show'));
  const touch = () => { last = Date.now(); };
  ['keydown', 'wheel', 'pointermove', 'pointerdown'].forEach(t => layer.addEventListener(t, touch, { passive: true }));
  const bank = () => {
    const ms = readMs - banked;
    banked = readMs;
    if (ms < 30000) return;
    update(s => {
      if (!s.focus.modes.includes(MODE) && s.focus.modes.length < 16) s.focus.modes.push(MODE);
      let t = Date.now();
      while (s.focus.sessions.some(f => f.endedAt === t)) t++;   // endedAt is the session's sync id
      s.focus.sessions.push({ ms, endedAt: t, mode: MODE });
    }, { silent: true });
  };
  const addMinutes = n => {
    if (n <= minutes) return;
    const d = n - minutes; minutes = n;
    update(s => { const b = bookOf(s, id); if (b) b.timeInvestedMinutes = (b.timeInvestedMinutes | 0) + d; if (id === null) s.prefs.bibleMinLaptop = (s.prefs.bibleMinLaptop | 0) + d; }, { silent: true });
  };
  const timer = setInterval(() => {
    if (!layer.isConnected) return stop();
    const live = document.hasFocus() && !document.hidden && Date.now() - last <= IDLE;
    pill.classList.toggle('paused', !live);
    pill.querySelector('span').textContent = live ? 'READING' : 'PAUSED';
    if (!live) return;
    readMs += 1000;
    pill.querySelector('b').textContent = clockText(readMs);
    addMinutes(Math.floor(readMs / 60000));
    if (readMs - banked >= BANK_MS) bank();
  }, 1000);
  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    pill.remove();
    addMinutes(Math.round(readMs / 60000));
    bank();
  }
  return { stop, ms: () => readMs };
}

/** Writes where the reader is: the page (furthest kept), the length, the place to reopen. */
function placeWriter(id) {
  let t = 0, pending = null;
  const flush = () => {
    clearTimeout(t);
    if (!pending) return;
    const { page, total, pos } = pending; pending = null;
    update(s => {
      const b = bookOf(s, id);
      if (!b) return;
      b.totalPages = total;
      b.pagesRead = Math.max(b.pagesRead | 0, page);
      b.readPos = pos;
    }, { silent: true });
  };
  return { set(p) { pending = p; clearTimeout(t); t = setTimeout(flush, 400); }, flush };
}

/** opts.mark = a mark id to open the book at (the marks browser). */
export async function openBookFile(id, opts = {}) {
  const book = bookOf(getState(), id);
  if (!book?.file) return;
  let buf;
  try {
    const r = await fetch(book.file);
    if (!r.ok) throw new Error(String(r.status));
    buf = await r.arrayBuffer();
  } catch (_) { return toast('The book file is missing - add it again'); }
  try {
    if (book.fileType === 'pdf') await readPdf(book, buf, opts);
    else await readEpub(book, buf, opts);
  } catch (e) {
    console.warn('reader:', e);
    toast(`Cannot open this book: ${e.message || e}`);
  }
}

/** Title, author and cover out of an EPUB, for the Add a book sheet. */
export async function epubInfo(uri) {
  try {
    const bk = await openEpub(await (await fetch(uri)).arrayBuffer());
    let cover = null;
    if (bk.coverBytes && window.desktop?.saveMedia) { const b = await bk.coverBytes(); if (b) cover = await window.desktop.saveMedia(b, bk.coverExt); }
    bk.close();
    return { title: bk.title, author: bk.author, cover };
  } catch (_) { return {}; }
}

/** Title, author and a cover (page 1 drawn small) out of a PDF, for the Add a book sheet. */
export async function pdfInfo(uri) {
  try {
    const doc = await pdfDoc(await (await fetch(uri)).arrayBuffer());
    const { info } = await doc.getMetadata().catch(() => ({ info: {} }));
    let cover = null;
    if (window.desktop?.saveMedia) {
      const p = await doc.getPage(1);
      const vp = p.getViewport({ scale: 600 / p.getViewport({ scale: 1 }).width });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      await p.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.86));
      if (blob) cover = await window.desktop.saveMedia(new Uint8Array(await blob.arrayBuffer()), '.jpg');
    }
    doc.destroy();
    return { title: (info?.Title || '').trim(), author: (info?.Author || '').trim(), cover };
  } catch (_) { return {}; }
}

function frame(book, extra) {
  return `<div class="rd">
    <header class="rd-bar">
      <div class="rd-t" data-close-title><b>${esc(book.name)}</b>${book.author ? `<span>${esc(book.author)}</span>` : ''}</div>
      <div class="rd-tools">${extra}<button class="rd-btn rd-marker" data-act="marker" title="Marker - select words to mark them${book.fileType === 'pdf' ? ', or drag a box on the page' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h7M14.5 4.5l5 5L11 18H6v-5z"/></svg><i class="rd-sw c-${esc(getState().prefs.readerMarker || 'yellow')}"></i>Marker</button><button class="rd-btn" data-act="marks" title="Every mark and quote - this book or all books">Marks</button><button class="rd-btn rd-like ${book.isFavorite ? 'on' : ''}" data-act="like" title="Liked books show under Liked in Socrates">${book.isFavorite ? '♥ Liked' : '♡ Like'}</button><span class="rd-page" id="rd-page"></span><button class="rd-btn" data-act="done" hidden>Finished</button></div>
    </header>
    <div class="rd-body"></div>
    <div class="rd-progress"><i id="rd-prog"></i></div>
  </div>`;
}

function finish(id, close) {
  update(s => { const b = bookOf(s, id); if (b) { b.isRead = true; if (b.totalPages) b.pagesRead = b.totalPages; } });
  play('coin');
  close();
}

/** The parts both readers share: Like, the marks bar, the marks list, Saved Quotes. */
function marksKit({ id, el, layer, pdf = false, jump, repaint }) {
  const book = () => bookOf(getState(), id);
  const like = el.querySelector('[data-act="like"]');
  like.onclick = () => {
    update(s => { const b = bookOf(s, id); if (b) b.isFavorite = !b.isFavorite; }, { silent: true });
    const on = !!book()?.isFavorite;
    like.classList.toggle('on', on); like.textContent = on ? '♥ Liked' : '♡ Like';
    play('pop');
  };

  const source = () => { const b = book(); return `${b.name}${b.author ? ' - ' + b.author : ''}`; };
  const toQuotes = (text, on) => update(s => {
    s.savedQuotes = s.savedQuotes || [];
    const same = q => q.text === text && q.author === source();
    if (on && !s.savedQuotes.some(same)) s.savedQuotes.unshift({ text, author: source(), category: 'Books', savedAt: Date.now() });
    if (!on) s.savedQuotes = s.savedQuotes.filter(q => !same(q));
  }, { silent: true });

  let bar = null;
  const hide = () => { bar?.remove(); bar = null; };
  // `sel` = { text, ...where } for a fresh selection, or an existing mark's id.
  const open = (rect, sel, hlId) => {
    hide();
    const h = hlId ? marksOf(id).find(x => x.id === hlId) : null;
    bar = document.createElement('div');
    bar.className = 'rd-selbar';
    bar.innerHTML = `${COLORS.map(c => `<button class="rd-sw c-${c} ${h?.color === c ? 'on' : ''}" data-c="${c}" title="${c === 'line' ? 'Underline' : 'Marker'}">${c === 'line' ? 'U' : ''}</button>`).join('')}
      <span class="rd-sep"></span><button class="rd-sb ${h?.quote ? 'on' : ''}" data-q>${h?.quote ? 'Quote ✓' : 'Quote'}</button><button class="rd-sb ${h?.fav ? 'on' : ''}" data-f title="Favourite">${h?.fav ? '★' : '☆'}</button>${h ? '<button class="rd-sb" data-x title="Remove the mark">✕</button>' : ''}`;
    layer.appendChild(bar);
    const bw = bar.offsetWidth, bh = bar.offsetHeight;
    const lr = layer.getBoundingClientRect();
    let top = rect.top - lr.top - bh - 10;
    if (top < 60) top = rect.bottom - lr.top + 10;
    top = Math.min(lr.height - bh - 80, Math.max(60, top));   // a tall selection must not push it off the window
    bar.style.left = `${Math.min(lr.width - bw - 12, Math.max(12, rect.left - lr.left + rect.width / 2 - bw / 2))}px`;
    bar.style.top = `${top}px`;
    const ensure = color => {
      if (h) return h.id;
      const nid = crypto.randomUUID();
      editMarks(id, list => list.push({ id: nid, color: color || 'yellow', fav: false, quote: false, at: Date.now(), ...sel }));
      window.getSelection()?.removeAllRanges();
      return nid;
    };
    bar.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
      const nid = ensure(b.dataset.c);
      editMarks(id, list => { const x = list.find(y => y.id === nid); if (x) x.color = b.dataset.c; });
      repaint(); hide(); play('tap');
    });
    bar.querySelector('[data-q]').onclick = () => {
      const nid = ensure();
      let on = false, text = '';
      editMarks(id, list => { const x = list.find(y => y.id === nid); if (x) { x.quote = !x.quote; on = x.quote; text = x.text; } });
      toQuotes(text, on);
      repaint(); hide();
      if (on) { play('coin'); toast('Saved to your quotes'); }
    };
    bar.querySelector('[data-f]').onclick = () => {
      const nid = ensure();
      editMarks(id, list => { const x = list.find(y => y.id === nid); if (x) x.fav = !x.fav; });
      repaint(); hide(); play('pop');
    };
    bar.querySelector('[data-x]')?.addEventListener('click', () => {
      if (h.quote) toQuotes(h.text, false);
      editMarks(id, list => { const i = list.findIndex(y => y.id === h.id); if (i >= 0) list.splice(i, 1); });
      repaint(); hide();
    });
  };
  layer.addEventListener('pointerdown', e => { if (bar && !e.target.closest('.rd-selbar')) hide(); });
  layer.addEventListener('scroll', hide, { passive: true });

  // THE MARKER: on, a selection is marked at once in the marker's colour (no bar); on a PDF page a
  // drag that does not start on a word draws a box (a scanned page has no words at all).
  const markerBtn = el.querySelector('[data-act="marker"]');
  let marking = false;
  const color = () => getState().prefs.readerMarker || 'yellow';
  const palette = () => {
    el.querySelector('.rd-pal')?.remove();
    if (!marking) return;
    const pal = document.createElement('div');
    pal.className = 'rd-pal';
    pal.innerHTML = `${COLORS.map(c => `<button class="rd-sw c-${c} ${c === color() ? 'on' : ''}" data-c="${c}" title="${c === 'line' ? 'Underline' : c}">${c === 'line' ? 'U' : ''}</button>`).join('')}<span class="rd-pal-hint">${pdf ? 'Select words, or drag a box' : 'Select words to mark them'}</span>`;
    el.querySelector('.rd-bar').appendChild(pal);
    pal.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
      update(s => { s.prefs.readerMarker = b.dataset.c; }, { silent: true });
      markerBtn.querySelector('.rd-sw').className = `rd-sw c-${b.dataset.c}`;
      palette(); play('tap');
    });
  };
  markerBtn.onclick = () => {
    marking = !marking;
    markerBtn.classList.toggle('on', marking);
    layer.classList.toggle('marking', marking);
    palette();
    play('tap');
  };
  /** A fresh selection: marked at once with the Marker on, else the bar opens for it. */
  const selected = (rect, sel) => {
    if (!marking) return open(rect, sel);
    editMarks(id, list => list.push({ id: crypto.randomUUID(), color: color(), fav: false, quote: false, at: Date.now(), ...sel }));
    window.getSelection()?.removeAllRanges();
    repaint(); play('tap');
  };

  // Marks: the browser - this book or all books, with a search (marks.js).
  el.querySelector('[data-act="marks"]').onclick = () => openMarks({
    bookId: id,
    onPick: (h, b) => { if (b.id === id) jump(h); else openBookFile(b.id, { mark: h.id }); }
  });
  return { open, hide, selected, marking: () => marking };
}

/** Rectangles of a range's TEXT only (an element fully inside a range would add its own box).
 *  out.text = the words, one space between pieces (a PDF's lines are separate spans with no space). */
function textRects(range) {
  const out = []; const words = [];
  const root = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.currentNode.nodeType === 3 ? w.currentNode : w.nextNode(); n; n = w.nextNode()) {
    if (!range.intersectsNode(n)) continue;
    const r = document.createRange();
    r.setStart(n, n === range.startContainer ? range.startOffset : 0);
    r.setEnd(n, n === range.endContainer ? range.endOffset : n.nodeValue.length);
    words.push(r.toString());
    for (const x of r.getClientRects()) if (x.width > 1 && x.height > 1) out.push(x);
  }
  out.text = words.join(' ').replace(/\s+/g, ' ').trim();
  return out;
}

// ---------- EPUB ----------
async function readEpub(book, buf, opts = {}) {
  const bk = await openEpub(buf);
  const id = book.id;
  const totalChars = bk.lengths.reduce((a, b) => a + b, 0);
  const before = bk.lengths.map((_, i) => bk.lengths.slice(0, i).reduce((a, b) => a + b, 0));
  const total = Math.max(1, Math.ceil(totalChars / PAGE_CHARS));
  const pageAt = (ch, chars) => Math.min(total, 1 + Math.floor((before[ch] + chars) / PAGE_CHARS));
  const pos = book.readPos && book.fileType !== 'pdf' ? book.readPos : { chapter: 0, at: 0 };
  let i = Math.min(Math.max(0, pos.chapter | 0), bk.spine.length - 1);
  const goMark = opts.mark ? (book.highlights || []).find(h => h.id === opts.mark && h.ch != null) : null;
  if (goMark) i = Math.min(goMark.ch, bk.spine.length - 1);
  let tick = null, place = null;
  openScreen((el, close) => {
    const layer = el.closest('.screen');
    layer.classList.add('rd-screen');
    tick = clock(id, layer);
    place = placeWriter(id);
    el.innerHTML = frame(book, `${bk.toc.length ? '<button class="rd-btn" data-act="toc">Contents</button>' : ''}<span class="rd-aa"><button class="rd-btn" data-size="-1" aria-label="Smaller type">A−</button><button class="rd-btn" data-size="1" aria-label="Larger type">A+</button></span>`);
    const body = el.querySelector('.rd-body');
    const pageEl = el.querySelector('#rd-page'), prog = el.querySelector('#rd-prog'), done = el.querySelector('[data-act="done"]');
    const size = () => SIZES[getState().prefs.readerFont ?? 2] || SIZES[2];
    const frac = () => layer.scrollHeight - layer.clientHeight > 4 ? layer.scrollTop / (layer.scrollHeight - layer.clientHeight) : 1;
    const content = () => body.querySelector('.rd-content');
    const show = () => {
      const at = frac();
      const page = pageAt(i, at * bk.lengths[i]);
      pageEl.textContent = `${page} / ${total}`;
      prog.style.setProperty('--p', `${(page / total) * 100}%`);
      done.hidden = !(i === bk.spine.length - 1 && at > 0.9);
      place.set({ page, total, pos: { chapter: i, at } });
    };

    // Marks are drawn into the chapter's text as <mark>s, by character offset.
    const paint = () => {
      const c = content();
      if (!c) return;
      c.querySelectorAll('mark.rd-hl').forEach(m => m.replaceWith(...m.childNodes));
      c.normalize();
      for (const h of marksOf(id).filter(x => x.ch === i).sort((a, b) => a.start - b.start)) {
        const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
        const hit = [];
        let p = 0;
        for (let n = w.nextNode(); n && p < h.end; n = w.nextNode()) {
          const len = n.nodeValue.length;
          if (p + len > h.start && !/^(UL|OL|TABLE|TBODY|THEAD|TR)$/.test(n.parentNode.nodeName)) hit.push([n, p]);
          p += len;
        }
        for (const [n, at] of hit) {
          let t = n;
          const a = Math.max(0, h.start - at), b = Math.min(t.nodeValue.length, h.end - at);
          if (b <= a) continue;
          if (b < t.nodeValue.length) t.splitText(b);
          if (a > 0) t = t.splitText(a);
          const m = document.createElement('mark');
          m.className = `rd-hl c-${h.color}${h.fav ? ' fav' : ''}`;
          m.dataset.hl = h.id;
          t.parentNode.insertBefore(m, t);
          m.appendChild(t);
        }
      }
    };
    const offset = (node, off) => { const r = document.createRange(); r.setStart(content(), 0); r.setEnd(node, off); return r.toString().length; };
    const kit = marksKit({
      id, el, layer, repaint: paint,
      jump: h => { if (h.ch === i) focusMark(h.id); else { i = h.ch; draw(0, h.id); } }
    });
    const focusMark = hid => {
      const m = body.querySelector(`mark[data-hl="${hid}"]`);
      if (!m) return;
      m.scrollIntoView({ block: 'center' });
      m.classList.add('flash'); setTimeout(() => m.classList.remove('flash'), 1400);
    };

    const draw = async (at, markId) => {
      kit.hide();
      const html = await bk.chapter(i);
      body.innerHTML = '';
      const art = document.createElement('article');
      art.className = 'rd-text';
      art.style.setProperty('--rd-size', size() + 'px');
      html.classList.add('rd-content');
      art.appendChild(html);
      const nav = document.createElement('div');
      nav.className = 'rd-next';
      nav.innerHTML = `${i > 0 ? '<button class="btn ghost" data-go="-1">← Back</button>' : '<span></span>'}${i < bk.spine.length - 1 ? '<button class="btn solid" data-go="1">Next →</button>' : '<button class="btn solid" data-act="finish">Finished</button>'}`;
      art.appendChild(nav);
      body.appendChild(art);
      paint();
      art.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(i + (+b.dataset.go), 0));
      art.querySelector('[data-act="finish"]')?.addEventListener('click', () => finish(id, close));
      art.querySelectorAll('a').forEach(a => a.onclick = e => {
        e.preventDefault();
        if (a.dataset.ext) window.desktop?.openExternal(a.dataset.ext);
        else if (a.dataset.ch) go(+a.dataset.ch, 0);
      });
      // Pictures change the height as they load - put the place back once they have.
      const restore = () => { if (markId) focusMark(markId); else layer.scrollTop = Math.round(at * Math.max(0, layer.scrollHeight - layer.clientHeight)); show(); };
      restore();
      await Promise.all([...art.querySelectorAll('img')].map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; })));
      if (at || markId) restore();
    };
    const go = (n, at) => {
      if (n < 0 || n >= bk.spine.length) return;
      i = n; draw(at); play('swish');
    };
    layer.addEventListener('scroll', show, { passive: true });

    // Selecting words opens the marks bar; a click on a mark opens it for that mark.
    body.addEventListener('mouseup', () => setTimeout(() => {
      const s = window.getSelection();
      if (!s || s.isCollapsed || !s.rangeCount) return;
      const r = s.getRangeAt(0), c = content();
      if (!c || !c.contains(r.commonAncestorContainer)) return;
      const text = r.toString().replace(/\s+/g, ' ').trim();
      if (!text) return;
      const start = offset(r.startContainer, r.startOffset), end = offset(r.endContainer, r.endOffset);
      kit.selected(r.getBoundingClientRect(), { text: text.slice(0, 2000), ch: i, start, end, page: pageAt(i, start) });
    }));
    body.addEventListener('click', e => {
      const m = e.target.closest('mark.rd-hl');
      if (!m || !window.getSelection()?.isCollapsed) return;
      kit.open(m.getBoundingClientRect(), null, m.dataset.hl);
    });

    const setSize = n => {
      const at = frac();
      n = Math.min(SIZES.length - 1, Math.max(0, n));
      update(s => { s.prefs.readerFont = n; }, { silent: true });
      el.querySelector('.rd-text')?.style.setProperty('--rd-size', SIZES[n] + 'px');
      layer.scrollTop = Math.round(at * Math.max(0, layer.scrollHeight - layer.clientHeight));
    };
    const step = dir => {
      const max = layer.scrollHeight - layer.clientHeight;
      if (dir > 0 && layer.scrollTop >= max - 4) return go(i + 1, 0);
      if (dir < 0 && layer.scrollTop <= 4) return go(i - 1, 1);
      layer.scrollBy({ top: dir * (layer.clientHeight - 90), behavior: 'smooth' });
    };
    window.__pageZoom = dir => { setSize(dir ? (getState().prefs.readerFont ?? 2) + dir : 2); return true; };
    wireTranslate(layer, kit.marking);
    // The reader's keys stay here: the app's own (F opens Focus, Ctrl +/- zooms the window) do not run.
    layer.addEventListener('keydown', e => {
      if (e.key === 'Escape' || e.target.closest('input, textarea')) return;
      e.stopPropagation();
      const cur = getState().prefs.readerFont ?? 2;
      if (e.ctrlKey && (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd')) { e.preventDefault(); setSize(cur + 1); }
      else if (e.ctrlKey && (e.key === '-' || e.code === 'NumpadSubtract')) { e.preventDefault(); setSize(cur - 1); }
      else if (e.ctrlKey && (e.key === '0' || e.code === 'Numpad0')) { e.preventDefault(); setSize(2); }
      else if (['ArrowRight', 'PageDown', ' '].includes(e.key) && !e.shiftKey) { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) { e.preventDefault(); step(-1); }
    });
    let wheelLock = 0;
    layer.addEventListener('wheel', e => {
      if (!e.ctrlKey) return;
      e.preventDefault(); e.stopPropagation();
      if (performance.now() < wheelLock) return;
      wheelLock = performance.now() + 160;
      setSize((getState().prefs.readerFont ?? 2) + (e.deltaY < 0 ? 1 : -1));
    }, { passive: false });
    el.querySelectorAll('[data-size]').forEach(b => b.onclick = () => setSize((getState().prefs.readerFont ?? 2) + (+b.dataset.size)));
    el.querySelector('[data-act="toc"]')?.addEventListener('click', e => {
      e.stopPropagation();
      let menu = el.querySelector('.rd-toc:not(.rd-marks)');
      if (menu) return menu.remove();
      el.querySelector('.rd-marks')?.remove();
      menu = document.createElement('nav');
      menu.className = 'rd-toc';
      // The Bible's statistics for this book: a ring, "117 / 250" pages, the chapter, a bar per chapter.
      const at = frac(), page = pageAt(i, at * bk.lengths[i]), n = bk.spine.length;
      const readAll = Math.min(1, (before[i] + at * bk.lengths[i]) / Math.max(1, totalChars)), share = readAll * 100;
      const bars = bk.lengths.map((_, k) => { const f = k < i ? 1 : k === i ? at : 0; return `<i class="${k === i ? 'here' : ''}" style="--f:${f.toFixed(2)}" title="${k + 1} / ${n}"></i>`; }).join('');
      const stats = `<div class="rd-stats"><div class="bs-ring rd-ring" style="--p:${share.toFixed(1)}"><div><b>${share < 10 ? share.toFixed(1) : Math.round(share)}%</b><span>READ</span></div></div>
        <div class="rd-st"><b>${page} / ${total}</b><span>PAGES</span><b>${i + 1} / ${n}</b><span>CHAPTER</span></div></div>${n > 1 ? `<div class="rd-chbars">${bars}</div>` : ''}`;
      menu.innerHTML = stats + bk.toc.map(t => `<button class="${t.chapter === i ? 'on' : ''}" data-ch="${t.chapter}">${esc(t.label)}</button>`).join('');
      el.querySelector('.rd-bar').appendChild(menu);
      menu.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => { menu.remove(); go(+b.dataset.ch, 0); });
      menu.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
      setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }));
    });
    done.onclick = () => finish(id, close);
    layer.tabIndex = -1;
    if (goMark) draw(0, goMark.id); else draw(pos.chapter === i ? +pos.at || 0 : 0).then(() => setTimeout(() => flashPlace(layer, content()), 500));
    layer.focus({ preventScroll: true });
  }, { onClose: () => { window.__pageZoom = null; place?.flush(); tick?.stop(); bk.close(); update(() => {}); } });
}

// ---------- PDF ----------
let pdfjs = null;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('../../../vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.mjs';
  }
  return pdfjs;
}
async function pdfDoc(buf) {
  const lib = await loadPdfjs();
  return lib.getDocument({
    data: new Uint8Array(buf), isEvalSupported: false,
    cMapUrl: VENDOR + 'cmaps/', cMapPacked: true, standardFontDataUrl: VENDOR + 'standard_fonts/', wasmUrl: VENDOR + 'wasm/'
  }).promise;
}

async function readPdf(book, buf, opts = {}) {
  const lib = await loadPdfjs();
  const doc = await pdfDoc(buf);
  const id = book.id;
  const total = doc.numPages;
  let page = Math.min(total, Math.max(1, (book.fileType === 'pdf' && book.readPos?.page) | 0 || 1));
  const goMark = opts.mark ? (book.highlights || []).find(h => h.id === opts.mark && h.page) : null;
  if (goMark) page = Math.min(total, goMark.page);
  let zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, +getState().prefs.readerPdfZoom || 1));
  let tick = null, place = null, task = null, text = null, wheel = 0, lastFlip = 0, onResize = null;
  openScreen((el, close) => {
    const layer = el.closest('.screen');
    layer.classList.add('rd-screen', 'rd-pdf');
    tick = clock(id, layer);
    place = placeWriter(id);
    const fit = () => getState().prefs.readerPdfFit || 'page';
    el.innerHTML = frame(book, `<span class="rd-aa"><button class="rd-btn" data-z="-1" aria-label="Zoom out">−</button><button class="rd-btn rd-zv" data-z="0" title="Back to fit (Ctrl 0)"></button><button class="rd-btn" data-z="1" aria-label="Zoom in">+</button></span><button class="rd-btn" data-act="fit">${fit() === 'page' ? 'Fit width' : 'Fit page'}</button>`);
    const body = el.querySelector('.rd-body');
    body.innerHTML = `<button class="rd-nav prev" data-go="-1" aria-label="Previous page">‹</button><div class="rd-stage"><div class="rd-sheet"><canvas></canvas><div class="rd-hls"></div><div class="textLayer"></div></div></div><button class="rd-nav next" data-go="1" aria-label="Next page">›</button>`;
    const stage = body.querySelector('.rd-stage'), sheet = stage.querySelector('.rd-sheet'), canvas = sheet.querySelector('canvas');
    const hls = sheet.querySelector('.rd-hls'), tl = sheet.querySelector('.textLayer');
    const pageEl = el.querySelector('#rd-page'), prog = el.querySelector('#rd-prog'), done = el.querySelector('[data-act="done"]');
    const zv = el.querySelector('.rd-zv');
    let base = 1, size1 = null;   // the fit scale, and the page's size at scale 1

    const paint = () => {
      hls.innerHTML = marksOf(id).filter(h => h.page === page).map(h => h.rects.map(([x, y, w, hh]) =>
        `<i class="rd-hl c-${h.color}${h.fav ? ' fav' : ''}" data-hl="${h.id}" style="left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${hh * 100}%"></i>`).join('')).join('');
    };
    let jumpTo = null;
    const kit = marksKit({
      id, el, layer, repaint: paint,
      pdf: true,
      jump: jumpTo = h => { go(h.page); setTimeout(() => { const m = hls.querySelector(`[data-hl="${h.id}"]`); if (m) { m.scrollIntoView({ block: 'center', inline: 'center' }); m.classList.add('flash'); setTimeout(() => m.classList.remove('flash'), 1400); } }, 400); }
    });

    // The sheet takes its new size at once (the old picture stretched), then is drawn again sharp.
    const layout = () => {
      const s = base * zoom;
      sheet.style.width = `${Math.floor(size1.w * s)}px`;
      sheet.style.height = `${Math.floor(size1.h * s)}px`;
      sheet.style.setProperty('--total-scale-factor', s);
      zv.textContent = `${Math.round(zoom * 100)}%`;
    };
    let sharpT = 0;
    const sharp = async () => {
      const p = await doc.getPage(page);
      const s = base * zoom;
      // A huge canvas at high zoom costs memory: keep it under ~24 million pixels.
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(24e6 / (size1.w * size1.h * s * s)));
      const vp = p.getViewport({ scale: s * dpr });
      task?.cancel();
      const off = document.createElement('canvas');
      off.width = Math.floor(vp.width); off.height = Math.floor(vp.height);
      task = p.render({ canvasContext: off.getContext('2d'), viewport: vp });
      try { await task.promise; } catch (_) { return; }   // a newer drawing replaced this one
      canvas.width = off.width; canvas.height = off.height;
      canvas.getContext('2d').drawImage(off, 0, 0);
    };
    const draw = async (toEnd) => {
      const p = await doc.getPage(page);
      const v1 = p.getViewport({ scale: 1 });
      size1 = { w: v1.width, h: v1.height };
      const w = stage.clientWidth - 16, h = stage.clientHeight - 16;
      base = fit() === 'width' ? w / v1.width : Math.min(w / v1.width, h / v1.height);
      layout();
      kit.hide();
      paint();
      // The text layer: invisible words over the picture, so they can be selected and marked.
      text?.cancel();
      tl.innerHTML = '';
      text = new lib.TextLayer({ textContentSource: p.streamTextContent(), container: tl, viewport: p.getViewport({ scale: 1 }) });
      text.render().catch(() => {});
      stage.scrollTop = toEnd ? stage.scrollHeight : 0;
      await sharp();
    };
    const setZoom = (z, ax, ay) => {
      z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
      if (!size1 || Math.abs(z - zoom) < 0.001) return;
      const sr = stage.getBoundingClientRect();
      const px = ax == null ? sr.width / 2 : ax - sr.left, py = ay == null ? sr.height / 2 : ay - sr.top;
      const fx = (stage.scrollLeft + px - sheet.offsetLeft) / sheet.offsetWidth, fy = (stage.scrollTop + py - sheet.offsetTop) / sheet.offsetHeight;
      zoom = z;
      layout();
      stage.scrollLeft = sheet.offsetLeft + fx * sheet.offsetWidth - px;
      stage.scrollTop = sheet.offsetTop + fy * sheet.offsetHeight - py;
      update(s => { s.prefs.readerPdfZoom = zoom; }, { silent: true });
      kit.hide();
      clearTimeout(sharpT); sharpT = setTimeout(sharp, 140);
    };
    window.__pageZoom = dir => { setZoom(dir ? zoom * (dir > 0 ? 1.25 : 0.8) : 1); return true; };
    wireTranslate(layer, kit.marking);
    const show = () => {
      pageEl.textContent = `${page} / ${total}`;
      prog.style.setProperty('--p', `${(page / total) * 100}%`);
      done.hidden = page !== total;
      body.querySelector('.prev').disabled = page <= 1;
      body.querySelector('.next').disabled = page >= total;
      place.set({ page, total, pos: { page } });
    };
    const go = (n, toEnd) => {
      n = Math.min(total, Math.max(1, n));
      if (n === page) return;
      page = n; lastFlip = Date.now(); show(); draw(toEnd); play('swish');
    };
    body.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(page + (+b.dataset.go)));
    el.querySelectorAll('[data-z]').forEach(b => b.onclick = () => setZoom(+b.dataset.z === 0 ? 1 : zoom * (+b.dataset.z > 0 ? 1.25 : 0.8)));

    // Pinch / Ctrl+wheel zooms round the pointer. A plain wheel scrolls a page bigger than the window
    // and turns the page at its edge; on a page that fits it turns the page.
    layer.addEventListener('wheel', e => {
      if (e.ctrlKey) {
        e.preventDefault(); e.stopPropagation();
        return setZoom(zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      }
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const max = stage.scrollHeight - stage.clientHeight;
      if (max > 2 && ((e.deltaY > 0 && stage.scrollTop < max - 2) || (e.deltaY < 0 && stage.scrollTop > 2))) return;
      e.preventDefault();
      if (Date.now() - lastFlip < 350) { wheel = 0; return; }
      wheel += e.deltaY;
      if (Math.abs(wheel) >= 60) { go(page + Math.sign(wheel), wheel < 0); wheel = 0; }
    }, { passive: false });
    layer.addEventListener('keydown', e => {
      if (e.key === 'Escape' || e.target.closest('input, textarea')) return;
      e.stopPropagation();
      const k = e.key, tall = stage.scrollHeight - stage.clientHeight > 2;
      if (e.ctrlKey && (k === '=' || k === '+' || e.code === 'NumpadAdd')) { e.preventDefault(); setZoom(zoom * 1.25); }
      else if (e.ctrlKey && (k === '-' || e.code === 'NumpadSubtract')) { e.preventDefault(); setZoom(zoom * 0.8); }
      else if (e.ctrlKey && (k === '0' || e.code === 'Numpad0')) { e.preventDefault(); setZoom(1); }
      else if (k === 'ArrowRight' || k === 'PageDown' || (k === ' ' && !e.shiftKey) || (k === 'ArrowDown' && !tall)) { e.preventDefault(); go(page + 1); }
      else if (k === 'ArrowLeft' || k === 'PageUp' || (k === ' ' && e.shiftKey) || (k === 'ArrowUp' && !tall)) { e.preventDefault(); go(page - 1); }
      else if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); stage.scrollBy({ top: k === 'ArrowDown' ? 80 : -80 }); }
      else if (k === 'Home') go(1);
      else if (k === 'End') go(total);
    });

    // Selecting words on the page opens the marks bar; a click on a mark opens it for that mark.
    sheet.addEventListener('mouseup', () => setTimeout(() => {
      const s = window.getSelection();
      if (!s || s.isCollapsed || !s.rangeCount) return;
      const r = s.getRangeAt(0);
      if (!tl.contains(r.commonAncestorContainer)) return;
      const box = sheet.getBoundingClientRect();
      const found = textRects(r), txt = found.text;
      const rects = found.map(x => [(x.left - box.left) / box.width, (x.top - box.top) / box.height, x.width / box.width, x.height / box.height].map(v => +v.toFixed(5)));
      if (!txt || !rects.length) return;
      kit.selected(r.getBoundingClientRect(), { text: txt.slice(0, 2000), page, rects });
    }));
    // With the Marker on, a drag that does not start on a word (or any drag with Shift) draws a box:
    // the way to mark a scanned page, a picture, or a page whose words pdf.js cannot find.
    let boxed = false;
    sheet.addEventListener('pointerdown', e => {
      boxed = false;
      if (e.button !== 0 || !kit.marking() || (!e.shiftKey && e.target.closest('.textLayer span'))) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      const box = sheet.getBoundingClientRect();
      const x0 = (e.clientX - box.left) / box.width, y0 = (e.clientY - box.top) / box.height;
      const ghost = document.createElement('i');
      ghost.className = `rd-hl rd-ghost c-${getState().prefs.readerMarker || 'yellow'}`;
      hls.appendChild(ghost);
      let r = null;
      const move = ev => {
        const x1 = (ev.clientX - box.left) / box.width, y1 = (ev.clientY - box.top) / box.height;
        r = [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)].map(v => +Math.min(1, Math.max(0, v)).toFixed(5));
        Object.assign(ghost.style, { left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` });
      };
      const up = () => {
        sheet.removeEventListener('pointermove', move);
        ghost.remove();
        if (!r || r[2] * box.width < 6 || r[3] * box.height < 6) return;
        boxed = true;
        // the words inside the box, when the page has any
        const words = [...tl.querySelectorAll('span')].filter(s => {
          const b = s.getBoundingClientRect();
          const cx = (b.left + b.width / 2 - box.left) / box.width, cy = (b.top + b.height / 2 - box.top) / box.height;
          return s.textContent.trim() && cx >= r[0] && cx <= r[0] + r[2] && cy >= r[1] && cy <= r[1] + r[3];
        }).map(s => s.textContent).join(' ').replace(/\s+/g, ' ').trim();
        kit.selected(null, { text: (words || 'Marked area').slice(0, 2000), page, rects: [r], box: true });
      };
      sheet.setPointerCapture(e.pointerId);
      sheet.addEventListener('pointermove', move);
      sheet.addEventListener('pointerup', up, { once: true });
    });
    sheet.addEventListener('click', e => {
      if (boxed || !window.getSelection()?.isCollapsed) return;
      const box = sheet.getBoundingClientRect();
      const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
      const h = marksOf(id).find(m => m.page === page && m.rects.some(([rx, ry, rw, rh]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh));
      if (h) kit.open({ left: e.clientX - 1, top: e.clientY - 12, width: 2, height: 24, bottom: e.clientY + 12 }, null, h.id);
    });

    el.querySelector('[data-act="fit"]').onclick = e => {
      update(s => { s.prefs.readerPdfFit = fit() === 'page' ? 'width' : 'page'; s.prefs.readerPdfZoom = 1; }, { silent: true });
      zoom = 1;
      e.currentTarget.textContent = fit() === 'page' ? 'Fit width' : 'Fit page';
      draw();
    };
    done.onclick = () => finish(id, close);
    let rt = 0;
    onResize = () => { clearTimeout(rt); rt = setTimeout(() => draw(), 150); };
    window.addEventListener('resize', onResize);
    layer.tabIndex = -1;
    show();
    requestAnimationFrame(() => { draw(); if (goMark) jumpTo(goMark); else setTimeout(() => flashPlace(layer, tl), 900); });
    layer.focus({ preventScroll: true });
  }, { onClose: () => { window.__pageZoom = null; place?.flush(); tick?.stop(); task?.cancel(); text?.cancel(); window.removeEventListener('resize', onResize); doc.destroy(); update(() => {}); } });
}
