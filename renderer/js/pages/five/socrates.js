// Socrates - Books. Covers on a shelf; a book without a photo gets a typeset cover in the
// phone's style (bold title, thin gold arc, author at the foot).
import { getState, update, uid } from '../../store.js';
import { esc, openSheet, confirmSheet, toast, popMenu, promptSheet, hoverOpen } from '../../ui.js';
import { play } from '../../sound.js';
import { spin, shake, countUp } from '../../motion.js';
import { tombstone } from '../../sync.js';
import { requirePro, FREE, isPro } from '../../pro.js';
import { giftCard, openGiftBook, isGiftTwin, GIFT_COVER } from './bookgift.js';
import { bibleOn, bibleCardHtml, openBible, bibleTotals } from './bible.js';
import { openBookFile, epubInfo, pdfInfo } from './reader.js';
import { openMarks } from './marks.js';
import { openScreen } from '../../screen.js';

let filter = 'all';
let picked = null;   // Set of book ids while selecting (the phone's long-press), else null

function cover(b) {
  const img = b.cover || b.imageUri;
  if (img) return `<div class="b-cover"><img src="${esc(img)}" alt=""></div>`;
  const words = (b.name || 'Untitled').toUpperCase().split(/\s+/);
  return `<div class="b-cover typeset">
      <div class="b-cover-title">${words.map(esc).join('<br>')}</div>
      <svg class="b-arc" viewBox="0 0 100 100"><circle cx="72" cy="70" r="34"/><line x1="8" y1="86" x2="80" y2="86"/></svg>
      <div class="b-cover-author">${esc((b.author || '').toUpperCase())}</div>
    </div>`;
}

function fmtMin(m) { return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; }

function editBook(existing) {
  const b = existing ? { ...existing } : { name: '', author: '', cover: null };
  return openSheet((el, close) => {
    const draw = () => {
      el.innerHTML = `<h2>${existing ? 'Edit book' : 'Add a book'}</h2>
        <div class="stack">
          <input class="field" id="bn" placeholder="Title" value="${esc(b.name || '')}" autofocus>
          <input class="field" id="ba" placeholder="Author" value="${esc(b.author || '')}">
          ${existing ? `<div class="row"><input class="field" id="bp" type="number" min="0" placeholder="how many pages?" value="${b.pagesRead || ''}"><input class="field" id="bm" type="number" min="0" placeholder="time invested (minutes)" value="${b.timeInvestedMinutes || ''}"></div>
          <label class="row press" style="cursor:pointer" data-read><span class="switch ${b.isRead ? 'on' : ''}"></span><span>Book read</span></label>` : ''}
          <div class="row"><button class="btn" data-act="cover">${b.cover ? 'Change cover' : 'Add a cover photo'}</button>${b.cover ? '<button class="btn ghost" data-act="nocover">Remove</button>' : ''}</div>
          <div class="row"><button class="btn" data-act="file">${b.file ? 'Change book file' : 'Add the book file (EPUB / PDF)'}</button>${b.file ? `<span class="muted small">${esc(b.fileName || b.fileType.toUpperCase())}</span><button class="btn ghost" data-act="nofile">Remove</button>` : ''}</div>
        </div>
        <div class="actions">${existing ? '<button class="btn ghost" data-act="delete" style="margin-right:auto">Delete</button>' : ''}<button class="btn ghost" data-act="cancel">Cancel</button><button class="btn solid" data-act="save">${existing ? 'Save' : 'Add'}</button></div>`;
      const sync = () => {
        b.name = el.querySelector('#bn').value; b.author = el.querySelector('#ba').value;
        if (el.querySelector('#bp')) { b.pagesRead = Math.max(0, parseInt(el.querySelector('#bp').value || '0', 10)); b.timeInvestedMinutes = Math.max(0, parseInt(el.querySelector('#bm').value || '0', 10)); }
      };
      const rd = el.querySelector('[data-read]');
      if (rd) rd.onclick = () => { b.isRead = !b.isRead; rd.querySelector('.switch').classList.toggle('on', b.isRead); };
      el.querySelector('[data-act="cover"]').onclick = async () => {
        sync();
        if (!window.desktop) return toast('Covers work in the installed app');
        const uri = await window.desktop.pickImage();
        if (uri) { b.cover = uri; draw(); }
      };
      const nc = el.querySelector('[data-act="nocover"]');
      if (nc) nc.onclick = () => { sync(); b.cover = null; draw(); };
      // The book itself: read inside the app, pages and time counted by the reader (reader.js).
      el.querySelector('[data-act="file"]').onclick = async () => {
        sync();
        if (!window.desktop?.pickBookFile) return toast('Book files work in the installed app');
        const f = await window.desktop.pickBookFile();
        if (!f) return;
        if (b.file !== f.uri) { b.readPos = null; b.totalPages = 0; }
        Object.assign(b, { file: f.uri, fileType: f.type, fileName: f.name });
        if (!b.name.trim() || !b.cover) {
          const info = await (f.type === 'epub' ? epubInfo : pdfInfo)(f.uri);
          if (!b.name.trim() && info.title) b.name = info.title;
          if (!b.author.trim() && info.author) b.author = info.author;
          if (!b.cover && info.cover) b.cover = info.cover;
        }
        if (!b.name.trim()) b.name = f.name;
        draw();
      };
      const nf = el.querySelector('[data-act="nofile"]');
      if (nf) nf.onclick = () => { sync(); Object.assign(b, { file: null, fileType: null, fileName: null, readPos: null }); draw(); };
      el.querySelector('[data-act="cancel"]').onclick = () => close();
      const del = el.querySelector('[data-act="delete"]');
      if (del) del.onclick = async () => {
        close();
        if (await confirmSheet('Delete this book?', `"${existing.name}" and its reading time will be removed.`)) update(x => { x.books = x.books.filter(y => y.id !== existing.id); tombstone(x, 'books', existing.id); });
      };
      const save = () => {
        sync();
        if (!b.name.trim()) return shake(el.querySelector('#bn'));
        if (!existing && getState().books.length >= FREE.books && !requirePro(`Free keeps ${FREE.books} books.`)) return close();
        const file = { file: b.file || null, fileType: b.fileType || null, fileName: b.fileName || null, readPos: b.readPos || null, totalPages: b.totalPages | 0 };
        const newId = crypto.randomUUID();
        update(x => {
          if (existing) Object.assign(x.books.find(y => y.id === existing.id), { name: b.name.trim(), author: b.author.trim(), cover: b.cover || null, pagesRead: b.pagesRead | 0, timeInvestedMinutes: b.timeInvestedMinutes | 0, isRead: !!b.isRead, ...file });
          else x.books.unshift({ id: newId, name: b.name.trim(), author: b.author.trim(), cover: b.cover || null, imageUri: null, pagesRead: 0, timeInvestedMinutes: 0, isRead: false, isFavorite: false, createdAt: Date.now(), ...file });
        });
        play('pop');
        close();
        if (!existing && file.file) openBookFile(newId);
      };
      el.querySelector('[data-act="save"]').onclick = save;
      el.querySelectorAll('input').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') save(); });
    };
    draw();
  }, { width: 480 });
}

function logReading(book) {
  return openSheet((el, close) => {
    el.innerHTML = `<h2>${esc(book.name)}</h2>
      <div class="b-log-now muted">${book.pagesRead} pages · ${fmtMin(book.timeInvestedMinutes)} invested</div>
      <div class="stack" style="margin-top:16px">
        <div class="row"><input class="field" id="lp" type="number" min="0" step="1" placeholder="Pages read now" autofocus><input class="field" id="lm" type="number" min="0" step="1" placeholder="Minutes"></div>
        <div class="row">
          <label class="row press" style="cursor:pointer" data-t="isRead"><span class="switch ${book.isRead ? 'on' : ''}"></span><span>Finished</span></label>
          <label class="row press" style="cursor:pointer;margin-left:18px" data-t="isFavorite"><span class="switch ${book.isFavorite ? 'on' : ''}"></span><span>Favourite</span></label>
        </div>
      </div>
      <div class="actions"><button class="btn ghost" data-act="edit" style="margin-right:auto">Edit</button><button class="btn ghost" data-act="stats">Statistics</button>${book.file ? '<button class="btn" data-act="open">Open book</button>' : ''}<button class="btn ghost" data-act="cancel">Close</button><button class="btn solid" data-act="save">Log reading</button></div>`;
    const flags = { isRead: book.isRead, isFavorite: book.isFavorite };
    el.querySelectorAll('[data-t]').forEach(l => l.onclick = () => { flags[l.dataset.t] = !flags[l.dataset.t]; l.querySelector('.switch').classList.toggle('on'); });
    el.querySelector('[data-act="edit"]').onclick = () => { close(); editBook(book); };
    el.querySelector('[data-act="stats"]').onclick = () => { close(); bookStats(book); };
    el.querySelector('[data-act="open"]')?.addEventListener('click', () => { close(); openBookFile(book.id); });
    el.querySelector('[data-act="cancel"]').onclick = () => { update(x => Object.assign(x.books.find(y => y.id === book.id), flags)); close(); };
    const save = () => {
      const p = Math.max(0, parseInt(el.querySelector('#lp').value || '0', 10));
      const m = Math.max(0, parseInt(el.querySelector('#lm').value || '0', 10));
      update(x => { const bk = x.books.find(y => y.id === book.id); bk.pagesRead += p; bk.timeInvestedMinutes += m; Object.assign(bk, flags); });
      if (p || m) { play('coin'); toast(`+${p} pages${m ? `, +${fmtMin(m)}` : ''}`); }
      close();
    };
    el.querySelector('[data-act="save"]').onclick = save;
    el.querySelectorAll('input').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') save(); });
  }, { width: 480 });
}

function setField(book, key, title, placeholder) {
  return promptSheet(title, { value: String(book[key] || 0), placeholder, type: 'number' }).then(v => {
    if (v === null) return;
    update(x => { const bk = x.books.find(y => y.id === book.id); if (bk) bk[key] = Math.max(0, parseInt(v || '0', 10) || 0); });
  });
}

function toggleFav(book) { update(x => { const bk = x.books.find(y => y.id === book.id); if (bk) bk.isFavorite = !bk.isFavorite; }); play('pop'); }

async function deleteBooks(ids) {
  const n = ids.length;
  if (!(await confirmSheet(n === 1 ? 'Delete Book' : 'Delete Books', n === 1 ? 'Delete this book from your shelf?' : `Delete ${n} books from your shelf?`))) return false;
  update(x => { x.books = x.books.filter(y => !ids.includes(y.id)); ids.forEach(id => tombstone(x, 'books', id)); });
  return true;
}

/** Statistics for one ordinary book - the same cards the Bible home has: ring, tiles, pace, map, outlook. */
function bookStats(book) {
  const total = book.totalPages | 0, read = Math.max(0, book.pagesRead | 0), mins = Math.max(0, book.timeInvestedMinutes | 0);
  const share = book.isRead ? 100 : total ? Math.min(100, 100 * read / total) : 0;
  const days = Math.max(1, Math.ceil((Date.now() - (book.createdAt || Date.now())) / 86400000));
  const perDay = read / days, perHour = mins > 0 ? read * 60 / mins : 0;
  const left = total ? Math.max(0, total - read) : 0;
  const eta = !book.isRead && left > 0 && perDay > 0 ? Math.ceil(left / perDay) : 0;
  const card = (label, body, aside = '') => `<section class="bs-card"><header><span>${label}</span><span>${aside}</span></header>${body}</section>`;
  const tile = (big, label) => `<div class="bs-tile"><b>${big}</b><span>${label}</span></div>`;
  const slices = 60;
  const map = `<div style="display:grid;grid-template-columns:repeat(30,1fr);gap:3px;margin-top:6px">${Array.from({ length: slices }, (_, i) =>
    `<i style="aspect-ratio:1;border-radius:3px;border:1px solid var(--line);background:${(i + 1) / slices * 100 <= share + 0.001 ? '#fff' : 'transparent'}"></i>`).join('')}</div>`;
  openSheet((el, close) => {
    el.innerHTML = `<div class="br">
      <div class="eyebrow">STATISTICS</div><div class="br-head">${esc(book.name)}</div>
      ${card('PROGRESS', `<div class="bs-ring" style="--p:${share}"><div><b>${share < 10 && share > 0 ? share.toFixed(1) : Math.round(share)}%</b><span>${book.isRead ? 'FINISHED' : 'READ'}</span></div></div>`)}
      <div class="bs-tiles" style="margin-top:12px">${tile(total ? `${read} / ${total}` : read, 'PAGES READ')}${tile(fmtMin(mins), 'TIME READ')}${tile(perHour ? Math.round(perHour) : '–', 'PAGES / HOUR')}${tile(days, 'DAYS WITH IT')}</div>
      <div style="margin-top:12px">${card('MAP', map, total ? `${left} LEFT` : '')}</div>
      <div style="margin-top:12px">${card('OUTLOOK', `<div class="bs-note">${book.isRead ? 'Finished.' : eta ? `About ${eta} day${eta > 1 ? 's' : ''} to the end at ${perDay < 10 ? perDay.toFixed(1) : Math.round(perDay)} pages a day.` : total ? 'Log some pages to see the forecast.' : 'Open the book file once and its page count appears here.'}</div>`)}</div>
      <div class="actions"><button class="btn solid" data-v>Close</button></div></div>`;
    el.querySelector('[data-v]').onclick = () => close();
  }, { width: 560 });
}

/** Book Options - the phone's double-tap on a cover; here a right-click. */
function bookMenu(book, at, rerender) {
  popMenu(at, `<div class="dp-h">BOOK OPTIONS</div>
    ${book.file ? '<button class="dp-row" data-o="open">Open book</button>' : ''}
    <button class="dp-row" data-o="stats">Statistics</button>
    <button class="dp-row" data-o="edit">Edit</button>
    <button class="dp-row" data-o="pages">Edit Pages Read</button>
    <button class="dp-row" data-o="time">Edit Time Invested (minutes)</button>
    <button class="dp-row" data-o="fav">${book.isFavorite ? 'Remove Favorite' : 'Add to Favorites'}</button>
    <button class="dp-row" data-o="read">${book.isRead ? 'Not finished yet' : 'Mark as read'}</button>
    <button class="dp-row" data-o="select">Select</button>
    <button class="dp-row danger" data-o="delete">Delete</button>`, (m, close) => {
    m.querySelectorAll('[data-o]').forEach(b => b.onclick = () => {
      close();
      const o = b.dataset.o;
      if (o === 'open') openBookFile(book.id);
      if (o === 'stats') bookStats(book);
      if (o === 'edit') editBook(book);
      if (o === 'pages') setField(book, 'pagesRead', 'Edit Pages Read', 'how many pages?');
      if (o === 'time') setField(book, 'timeInvestedMinutes', 'Edit Time Invested (minutes)', "time i'm typing (minutes)");
      if (o === 'fav') toggleFav(book);
      if (o === 'read') update(x => { const bk = x.books.find(y => y.id === book.id); if (bk) bk.isRead = !bk.isRead; });
      if (o === 'select') { picked = new Set([book.id]); rerender(); }
      if (o === 'delete') deleteBooks([book.id]);
    });
  });
}

/** Books · Results: the totals, then where the time and the pages actually went (top five). */
async function results() {
  const bible = bibleOn() ? await bibleTotals() : { chapters: 0, pages: 0, minutes: 0 };
  const books = getState().books;
  const read = books.filter(b => b.isRead).length;
  const pages = books.reduce((a, b) => a + Math.max(0, b.pagesRead), 0) + bible.pages;
  const mins = books.reduce((a, b) => a + Math.max(0, b.timeInvestedMinutes), 0) + bible.minutes;
  const reading = books.filter(b => !b.isRead && b.pagesRead >= 1).length + (bible.chapters ? 1 : 0);
  const liked = books.filter(b => b.isFavorite).length;
  const all = bible.chapters ? [...books, { name: 'Bible', pagesRead: bible.pages, timeInvestedMinutes: bible.minutes }] : books;
  // Top four by pages, the rest as one row, so it always fits (the phone's BooksResultsView).
  let rows = all.filter(b => b.pagesRead > 0 || b.timeInvestedMinutes > 0)
    .sort((a, b) => b.pagesRead * 100 + b.timeInvestedMinutes - a.pagesRead * 100 - a.timeInvestedMinutes)
    .map(b => ({ name: (b.name || 'Book').trim(), pages: Math.max(0, b.pagesRead), min: Math.max(0, b.timeInvestedMinutes) }));
  if (rows.length > 5) rows = [...rows.slice(0, 4), { name: `+${rows.length - 4}`, pages: rows.slice(4).reduce((a, r) => a + r.pages, 0), min: rows.slice(4).reduce((a, r) => a + r.min, 0) }];
  const pro = isPro();
  const sum = Math.max(1, rows.reduce((a, r) => a + r.pages, 0));
  // Pro: one dense screen from the dated "Reading" Focus sessions (the phone's BooksProView).
  const midnight = ms => new Date(ms).setHours(0, 0, 0, 0);
  const sessions = (getState().focus.sessions || []).filter(x => (x.mode || '').toLowerCase() === 'reading');
  const days = new Array(112).fill(0);
  for (const x of sessions) { const ago = Math.round((midnight(Date.now()) - midnight(x.endedAt)) / 864e5); if (ago >= 0 && ago < days.length) days[ago] += x.ms; }
  let streak = 0;
  for (let i = days[0] ? 0 : 1; i < days.length && days[i]; i++) streak++;
  const read30 = days.slice(0, 30).filter(Boolean).length;
  const span = ms => fmtMin(Math.floor(ms / 60000));
  const proPage = () => {
    const figures = [['PAGES', pages], ['TIME', fmtMin(mins)], ['FINISHED', read], ['READING', reading],
      ['DAY STREAK', streak], ['DAYS OF 30', read30], ['PER READ DAY', span(read30 ? days.slice(0, 30).reduce((a, b) => a + b, 0) / read30 : 0)],
      ['LONGEST SIT', span(Math.max(0, ...sessions.map(x => x.ms)))]];
    const last = days.slice(0, 30).reverse(), peak = Math.max(60000, ...last);
    const px = i => i / 29 * 1000, py = i => 190 - last[i] / peak * 170;
    let d = `M0 ${py(0)}`;
    for (let i = 1; i < 30; i++) { const m = (px(i - 1) + px(i)) / 2; d += ` C${m} ${py(i - 1)} ${m} ${py(i)} ${px(i)} ${py(i)}`; }
    const week = days.slice(0, 7).reduce((a, b) => a + b, 0), before = days.slice(7, 14).reduce((a, b) => a + b, 0);
    const change = before ? ` ${week >= before ? '+' : ''}${Math.round((week - before) * 100 / before)}%` : '';
    const weekday = (new Date().getDay() + 6) % 7, most = Math.max(60000, ...days);
    let squares = '';
    for (let col = 0; col < 16; col++) for (let r = 0; r < 7; r++) {
      const ago = (15 - col) * 7 + (weekday - r);
      if (ago >= 0) squares += `<rect x="${col * 18}" y="${r * 18}" width="14" height="14" rx="3" fill="currentColor" fill-opacity="${days[ago] ? 0.3 + 0.7 * days[ago] / most : 0.09}"><title>${span(days[ago])}</title></rect>`;
    }
    return `<div class="br-pro">
      <div class="eyebrow">RESULTS</div>
      <div class="bp-card bp-figs">${figures.map(([l, v]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>
      <div class="bp-mid">
        <div class="bp-card bp-curve"><div class="bp-h"><span>LAST 30 DAYS</span><b data-day>${span(week)} this week${change}</b></div>
          <svg viewBox="0 0 1000 200" preserveAspectRatio="none"><defs><linearGradient id="bpg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".3"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
          <path d="M0 20H1000M0 105H1000M0 190H1000" stroke="currentColor" stroke-opacity=".1" fill="none" vector-effect="non-scaling-stroke"/>
          <path d="${d} L1000 190 L0 190Z" fill="url(#bpg)"/><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/><path data-mark stroke="currentColor" stroke-opacity=".4" fill="none" vector-effect="non-scaling-stroke"/></svg></div>
        <div class="bp-card bp-grid"><div class="bp-h"><span>16 WEEKS</span></div><svg viewBox="0 0 284 122">${squares}</svg></div>
      </div>
      <div class="bp-card bp-books">${rows.map(r => `<div><b>${esc(r.name)}</b><span>${r.pages} pages · ${fmtMin(r.min)}</span><em>${Math.round(r.pages / sum * 100)}%</em></div>`).join('') || '<p class="muted">Add a book and log some pages.</p>'}</div>
    </div>`;
  };
  openScreen(el => {
    el.innerHTML = pro ? proPage() : `<div class="br-page">
      <div><div class="eyebrow">RESULTS</div>
      <div class="br-head">${read} ${read === 1 ? 'book' : 'books'}</div>
      <div class="muted">read to the end, out of ${books.length} on the shelf</div></div>
      <div class="br-tiles">
        <div class="br-tile"><b data-count="${pages}">${pages}</b><span>PAGES READ</span></div>
        <div class="br-tile"><b>${fmtMin(mins)}</b><span>TIME INVESTED</span></div>
        <div class="br-tile"><b data-count="${reading}">${reading}</b><span>READING NOW</span></div>
        <div class="br-tile"><b data-count="${liked}">${liked}</b><span>LIKED</span></div>
      </div>
      ${rows.length ? `<div class="br-list">${rows.map(r => `<div class="br-row">
        <div><b>${esc(r.name)}</b><span>${r.pages} pages · ${fmtMin(r.min)}</span></div>
        <em>${Math.round(r.pages / sum * 100)}%</em><u style="width:${r.pages / sum * 100}%"></u></div>`).join('')}</div>`
      : '<p class="muted">Add a book and log some pages to see the split.</p>'}
    </div>`;
    // the minutes of the day under the pointer (a finger on a touch screen too)
    const curve = el.querySelector('.bp-curve svg');
    if (curve) {
      const out = el.querySelector('[data-day]'), mark = el.querySelector('[data-mark]'), rest = out.textContent;
      curve.style.touchAction = 'none';
      curve.onpointermove = curve.onpointerdown = e => {
        const r = curve.getBoundingClientRect(), i = Math.max(0, Math.min(29, Math.round((e.clientX - r.left) / r.width * 29)));
        const d = new Date(); d.setDate(d.getDate() - (29 - i));
        out.textContent = `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · ${span(days[29 - i])}`;
        mark.setAttribute('d', `M${i / 29 * 1000} 0V190`);
      };
      curve.onpointerleave = () => { out.textContent = rest; mark.setAttribute('d', ''); };
    }
    el.querySelectorAll('[data-count]').forEach(n => countUp(n));
  });
}

// The phone's layout button: a list (Scroll), three across (Quick), five across (Sonic).
const LAYOUTS = [['list', 'Scroll'], ['grid3', 'Quick'], ['grid5', 'Sonic']];

export default {
  id: 'socrates',
  tab: 'Socrates',
  title: 'Socrates',
  tagline: 'He questioned everything. Read like it.',
  render(el) {
    const s = getState();
    const layout = s.prefs.booksLayout || 'grid3';
    const rerender = () => this.render(el);
    if (picked) { for (const id of [...picked]) if (!s.books.some(b => b.id === id)) picked.delete(id); if (!picked.size) picked = null; }
    const books = s.books.filter(b => filter === 'all' || (filter === 'reading' && !b.isRead) || (filter === 'read' && b.isRead) || (filter === 'fav' && b.isFavorite));
    const pages = s.books.reduce((a, b) => a + b.pagesRead, 0);
    const mins = s.books.reduce((a, b) => a + b.timeInvestedMinutes, 0);
    const done = s.books.filter(b => b.isRead).length;
    el.innerHTML = `
      <div class="books ${picked ? 'selecting' : ''}">
        <div class="b-top" data-rise>
          ${picked ? `<div class="chips"><span class="j-sel-count">${picked.size} selected</span><button class="chip" data-sel="cancel">Cancel</button><button class="chip danger" data-sel="delete">Delete</button></div>`
          : `<div class="chips">${[['all', 'All'], ['reading', 'Reading'], ['read', 'Read'], ['fav', 'Liked']].map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}
            <span class="b-sep"></span>${LAYOUTS.map(([k, l]) => `<button class="chip ${layout === k ? 'on' : ''}" data-l="${k}" title="Layout">${l}</button>`).join('')}</div>`}
          <div class="b-totals"><span><b data-count="${pages}">${pages}</b> pages</span><span><b>${fmtMin(mins)}</b> invested</span><span><b data-count="${done}">${done}</b> finished</span><button class="chip press" data-act="marks" title="Every mark and quote from your books">Marks</button><button class="chip press" data-act="results">Results</button></div>
        </div>
        <div class="b-grid ${layout}">
          ${picked ? '' : `<button class="b-add press" data-act="add" data-rise><span class="big-plus">+</span><span>Add a book</span></button>`}
          ${!picked && bibleOn() && filter === 'all' ? '<div data-bible-slot></div>' : ''}
          ${!picked && isPro() && !s.books.some(isGiftTwin) && (filter === 'all' || filter === 'reading') ? giftCard() : ''}
          ${books.map(b => `<div class="b-book press ${picked?.has(b.id) ? 'picked' : ''}" data-id="${b.id}" data-rise tabindex="0">
              ${isPro() && isGiftTwin(b) && !b.cover && !b.imageUri ? `<div class="b-cover"><img src="${GIFT_COVER}" alt=""></div>` : cover(b)}
              <div class="b-info">
                <div class="b-name">${esc(b.name)}${b.isFavorite ? ' <span class="muted">★</span>' : ''}${b.isRead ? ' <span class="b-done">READ</span>' : ''}${isPro() && isGiftTwin(b) ? ' <span class="b-done">PRO GIFT</span>' : ''}</div>
                ${isPro() && isGiftTwin(b) ? '<button class="b-meta" data-read title="Open the book"><b>Read it here →</b></button>' : ''}
                ${b.file ? `<button class="b-meta" data-open title="Open the book"><b>Read it here →</b></button>` : ''}
                <button class="b-meta" data-set="pagesRead" title="Edit pages read">Pages read: <b>${b.pagesRead}</b>${b.file && b.totalPages ? ` / ${b.totalPages}` : ''}</button>
                <button class="b-meta" data-set="timeInvestedMinutes" title="Edit time invested">Time invested: <b>${fmtMin(b.timeInvestedMinutes)}</b></button>
              </div>
              ${picked ? `<span class="b-pick">${picked.has(b.id) ? '✓' : ''}</span>` : ''}
            </div>`).join('')}
        </div>
      </div>`;
    el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; rerender(); play('swish'); });
    el.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { update(x => { x.prefs.booksLayout = b.dataset.l; }); play('swish'); });
    hoverOpen(el.querySelectorAll('[data-f], [data-l]'));
    el.querySelector('[data-act="results"]').onclick = results;
    el.querySelector('[data-act="marks"]').onclick = () => openMarks({ onPick: (h, b) => openBookFile(b.id, { mark: h.id }) });
    el.querySelector('[data-act="add"]')?.addEventListener('click', e => { spin(e.currentTarget.querySelector('.big-plus')); editBook(null); });
    el.querySelector('[data-sel="cancel"]')?.addEventListener('click', () => { picked = null; rerender(); });
    el.querySelector('[data-sel="delete"]')?.addEventListener('click', async () => { if (await deleteBooks([...picked])) { picked = null; rerender(); } });
    const bslot = el.querySelector('[data-bible-slot]');
    if (bslot) bibleCardHtml().then(h => { if (!bslot.isConnected) return; bslot.outerHTML = h; const c = el.querySelector('[data-bible]'); if (c) { c.onclick = () => openBible(); c.onkeydown = e => { if (e.key === 'Enter') openBible(); }; } });
    const gift = el.querySelector('[data-gift]');
    if (gift) { gift.onclick = () => openGiftBook(); gift.onkeydown = e => { if (e.key === 'Enter') openGiftBook(); }; }
    el.querySelectorAll('.b-book:not([data-gift]):not([data-bible])').forEach(card => {
      const book = s.books.find(x => x.id === card.dataset.id);
      card.onclick = e => {
        if (picked) { if (picked.has(book.id)) picked.delete(book.id); else picked.add(book.id); if (!picked.size) picked = null; return rerender(); }
        if (e.ctrlKey || e.shiftKey) { picked = new Set([book.id]); return rerender(); }
        if (e.target.closest('[data-read]')) return openGiftBook();
        if (e.target.closest('[data-open]')) return openBookFile(book.id);
        const f = e.target.closest('[data-set]');
        if (f) return setField(book, f.dataset.set, f.dataset.set === 'pagesRead' ? 'Edit Pages Read' : 'Edit Time Invested (minutes)', '0');
        if (book.file) return openBookFile(book.id);
        logReading(book);
      };
      card.oncontextmenu = e => { e.preventDefault(); if (picked) return card.onclick(e); bookMenu(book, { x: e.clientX, y: e.clientY }, rerender); };
      card.onkeydown = e => { if (e.key === 'Enter' && e.target === card) card.onclick(e); };
    });
    el.querySelectorAll('.b-totals [data-count]').forEach(n => countUp(n));
  }
};
