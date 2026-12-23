// THE BIBLE - optional (Settings > Faith, off by default). English text, public domain (ebible.org), one JSON file
// per book in renderer/data/bible/ (built by <project>/bible/build.py, the same files the phone ships).
// It sits on the Socrates shelf only when it is switched on, and opens as a full-window reader: books and
// chapters on the left, the chapter on the right. Where you stopped (prefs.biblePlace, "GEN:3") and which
// chapters you have read (prefs.bibleRead, {GEN:[0,1]}) sync with the phone - see settingsync.js keys
// bibleOn / biblePlace / bibleRead (the phone's twin is book/PrivateBible.kt + sync/SettingsSync.kt).
import { getState, update } from '../../store.js';
import { esc } from '../../ui.js';
import { openScreen } from '../../screen.js';
import { play } from '../../sound.js';
import { clock as readingClock } from './reader.js';
import { flashPlace } from './flash.js';
import { bibleSides, yearPlan } from './biblestats.js';
import { wireTranslate } from './wordtr.js';

const DIR = 'data/bible/';
const SIZES = [17, 19, 21, 24, 27, 31, 36, 40];
// Ctrl +/-/0 and Ctrl+wheel size the BOOK, not the window (app.js asks window.__pageZoom first).
function zoomText(root, dir) {
  const n = Math.min(SIZES.length - 1, Math.max(0, dir ? (getState().prefs.bookFont ?? 1) + dir : 1));
  update(s => { s.prefs.bookFont = n; });
  root.querySelector('.bk-text')?.style.setProperty('--bk-size', SIZES[n] + 'px');
  return true;
}
let index = null;
const cache = {};
async function books() { return index || (index = await (await fetch(DIR + 'index.json')).json()); }
async function book(entry) { return cache[entry.id] || (cache[entry.id] = await (await fetch(DIR + entry.file)).json()); }

export const bibleOn = () => !!getState().prefs.bible;
/** What Socrates' Results adds for the Bible: pages of the chapters read (275 words a page, the phone's figure) and the time, both devices. */
export async function bibleTotals() {
  const read = getState().prefs.bibleRead || {};
  let words = 0, chapters = 0;
  for (const e of await books()) {
    const have = read[e.id] || [];
    if (!have.length) continue;
    const bk = await book(e);
    for (const c of have) { chapters++; words += (bk.chapters[c] || []).join(' ').split(' ').length; }
  }
  const p = getState().prefs;
  return { chapters, pages: Math.round(words / 275), minutes: (p.bibleMinLaptop | 0) + (p.bibleMinPhone | 0) };
}
const readOf = () => getState().prefs.bibleRead || {};
const placeOf = () => { const m = /^([0-9A-Z]{3}):(\d{1,3})$/.exec(getState().prefs.biblePlace || ''); return m ? { code: m[1], ch: +m[2] } : null; };
const setPlace = (code, ch) => update(s => { s.prefs.biblePlace = `${code}:${ch}`; });
function markRead(code, ch) {
  const have = new Set(readOf()[code] || []);
  if (have.has(ch)) return;
  update(s => { const r = (s.prefs.bibleRead ||= {}); r[code] = [...new Set([...(r[code] || []), ch])].sort((a, b) => a - b); });
}

// Verse of the day: one short verse per day from a list that suits the app (the phone has the same list).
const VOD = 'PRO 22 29|PRO 16 3|PRO 13 4|PRO 6 6|PRO 27 17|PRO 4 23|ECC 9 10|ECC 4 9|JOS 1 9|ISA 40 31|ISA 41 10|PHP 4 13|PHP 4 6|COL 3 23|GAL 6 9|1CO 9 24|1CO 16 13|2TI 1 7|HEB 12 1|JAS 1 5|JAS 1 12|ROM 12 2|ROM 8 28|ROM 5 3|MAT 6 33|MAT 5 16|MAT 7 7|PSA 23 1|PSA 46 1|PSA 119 105|PSA 37 5|PSA 90 12|PSA 121 1|DEU 31 6|JOS 24 15|LAM 3 22|MIC 6 8|JER 29 11|PRO 3 5|PRO 3 6|PRO 18 10|PRO 24 16|LUK 16 10|JHN 8 32|EPH 6 10|1PE 5 7'.split('|');
async function verseOfDay() {
  try {
    const [code, ch, v] = VOD[Math.floor(Date.now() / 86400000 - new Date().getTimezoneOffset() / 1440) % VOD.length].split(' ');
    const e = (await books()).find(b => b.id === code);
    const bk = await book(e);
    const line = bk.chapters[+ch - 1].find(l => l.startsWith(v + ' '));
    return { code, ch: +ch - 1, text: line.slice(v.length + 1).trim(), ref: `${e.name} ${ch}:${v}` };
  } catch (_) { return null; }
}

/** The shelf card (socrates.js adds it only while the Bible is on). */
export async function bibleCardHtml() {
  const p = placeOf();
  let line = 'English · public domain';
  if (p) { const e = (await books()).find(b => b.id === p.code); if (e) line = `Continue · ${e.name} · chapter ${p.ch + 1}`; }
  return `<div class="b-book b-bible press" data-bible data-rise tabindex="0">
      <div class="b-cover typeset"><div class="b-cover-title">BIBLE</div><svg class="b-arc" viewBox="0 0 100 100"><circle cx="72" cy="70" r="34"/><line x1="8" y1="86" x2="80" y2="86"/></svg></div>
      <div class="b-info"><div class="b-name">Bible</div><div class="b-meta">English Bible</div><div class="b-meta">${esc(line)}</div></div>
    </div>`;
}

export async function openBible() {
  const list = await books();
  const vod = await verseOfDay();
  let reading = null;
  openScreen((el, close) => {
    const layer = el.closest('.screen');
    layer.classList.add('book-screen');
    window.__pageZoom = dir => zoomText(el, dir);
    wireTranslate(layer);
    let cur = null;                 // null = the home page (stats + books)
    let readTimer = 0, saveAt = 0;
    layer.addEventListener('scroll', () => {
      if (!cur) return;
      clearTimeout(saveAt);
      saveAt = setTimeout(() => cur && update(s => { s.prefs.bibleScroll = { key: `${cur.code}:${cur.ch}`, at: layer.scrollTop }; }, { silent: true }), 400);
    }, { passive: true });
    const total = list.reduce((n, b) => n + b.chapters, 0);
    const doneChapters = () => list.reduce((n, b) => n + Math.min((readOf()[b.id] || []).length, b.chapters), 0);
    const bookRead = b => Math.min((readOf()[b.id] || []).length, b.chapters);

    let listAt = 0;                 // how far down the list of books he was
    const home = () => {
      reading?.stop(); reading = null;
      const n = doneChapters(), pct = Math.round(1000 * n / total) / 10, doneBooks = list.filter(b => bookRead(b) >= b.chapters).length;
      const ot = list.filter(b => !b.nt), nt = list.filter(b => b.nt);
      const part = a => { const t = a.reduce((x, b) => x + b.chapters, 0); return t ? Math.round(100 * a.reduce((x, b) => x + bookRead(b), 0) / t) : 0; };
      const row = b => `<button class="set-row press" style="display:flex;justify-content:space-between;width:100%;padding:10px 4px" data-book="${b.id}"><span class="no-i18n">${esc(b.name)}</span><span class="muted small">${bookRead(b) ? `${bookRead(b)} / ${b.chapters}` : `${b.chapters} chapters`}</span></button>`;
      const p = placeOf(), pe = p && list.find(b => b.id === p.code);
      const side = bibleSides(list, bookRead, p);
      const year = yearPlan(list, bookRead, b => readOf()[b.id] || []);
      el.innerHTML = `<div class="bk bs-home"><aside class="bs-side">${side.left}</aside><article class="bk-text" style="--bk-size:19px;max-width:780px;width:100%;margin:0 auto;padding:0 24px">
        <h1 class="bk-title" data-close-title>Bible</h1>
        <p class="bk-sub">English Bible · public domain · optional</p>
        ${pe ? `<button class="btn solid" data-continue style="margin:8px 0 18px"><span>Continue reading</span> · <span class="no-i18n">${esc(pe.name)}</span> · <span>chapter ${p.ch + 1}</span></button>` : ''}
        ${year.html}
        ${vod ? `<blockquote data-vod style="cursor:pointer"><div class="eyebrow">VERSE OF THE DAY</div>“${esc(vod.text)}”<div class="muted small" style="margin-top:6px">${esc(vod.ref)}</div></blockquote>` : ''}
        <div class="eyebrow">OLD TESTAMENT</div>${ot.map(row).join('')}
        <div class="eyebrow" style="margin-top:20px">NEW TESTAMENT</div>${nt.map(row).join('')}
      </article><aside class="bs-side">${side.right}</aside></div>`;
      layer.scrollTop = 0;
      layer.classList.add('bs-still');
      const books = el.querySelector('.bs-home > article');
      books.scrollTop = listAt;
      books.addEventListener('scroll', () => { listAt = books.scrollTop; }, { passive: true });
      el.querySelectorAll('[data-book]').forEach(b => b.onclick = () => { const e = list.find(x => x.id === b.dataset.book); const at = placeOf(); open(e, at?.code === e.id ? at.ch : 0); });
      el.querySelector('[data-by-start]')?.addEventListener('click', () => { update(s => { s.prefs.bibleYear = { start: Date.now(), base: n }; }); home(); play('coin'); });
      el.querySelector('[data-by-stop]')?.addEventListener('click', () => { update(s => { delete s.prefs.bibleYear; }); home(); });
      el.querySelectorAll('[data-by]').forEach(x => x.onclick = () => { const t = year.today[+x.dataset.by]; open(t.book, t.ch); });
      el.querySelector('[data-continue]')?.addEventListener('click', () => open(pe, p.ch));
      el.querySelector('[data-vod]')?.addEventListener('click', () => open(list.find(x => x.id === vod.code), vod.ch));
    };

    const open = async (entry, ch) => {
      const bk = await book(entry);
      ch = Math.min(Math.max(0, ch), bk.chapters.length - 1);
      cur = { code: entry.id, ch };
      layer.classList.remove('bs-still');
      reading ||= readingClock(null, layer);     // READING 0:00, banked into Focus like the phone
      setPlace(entry.id, ch);
      clearTimeout(readTimer);
      readTimer = setTimeout(() => { if (layer.isConnected) markRead(entry.id, ch); }, 15000);   // a chapter counts as read after 15 s open
      const size = SIZES[getState().prefs.bookFont ?? 1] || SIZES[1];
      const lines = bk.chapters[ch].map(l => { const m = /^(\d+[-\d]*\w?)\s+(.*)$/.exec(l); return m ? `<p><sup class="muted small">${esc(m[1])}</sup> ${esc(m[2])}</p>` : `<p>${esc(l)}</p>`; }).join('');
      el.innerHTML = `<div class="bk">
        <aside class="bk-side">
          <button class="btn ghost" data-home>← All books</button>
          <div class="bk-by" style="margin-top:10px">${esc(entry.name)}</div>
          <nav class="bk-toc">${bk.chapters.map((_, n) => `<button class="${n === ch ? 'on' : ''}" data-ch="${n}">${(readOf()[entry.id] || []).includes(n) ? '✓ ' : ''}Chapter ${n + 1}</button>`).join('')}</nav>
        </aside>
        <article class="bk-text" style="--bk-size:${size}px">
          <div class="bk-bar"><span>${ch + 1} / ${bk.chapters.length}</span><span class="bk-aa"><button data-size="-1" aria-label="Smaller type">A−</button><button data-size="1" aria-label="Larger type">A+</button></span></div>
          <div class="eyebrow">${esc(entry.name.toUpperCase())}</div>
          <h2>Chapter ${ch + 1}</h2>
          ${lines}
          <div class="bk-next">${ch > 0 ? '<button class="btn ghost" data-go="-1">← Back</button>' : '<span></span>'}${ch < bk.chapters.length - 1 ? `<button class="btn solid" data-go="1">Chapter ${ch + 2} →</button>` : '<button class="btn solid" data-home>Done</button>'}</div>
        </article></div>`;
      const kept = getState().prefs.bibleScroll;
      layer.scrollTop = kept?.key === `${entry.id}:${ch}` ? kept.at : 0;
      if (layer.scrollTop) setTimeout(() => flashPlace(layer, el.querySelector('.bk-text')), 500);
      el.querySelectorAll('[data-home]').forEach(b => b.onclick = () => { clearTimeout(readTimer); cur = null; home(); play('swish'); });
      el.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => open(entry, +b.dataset.ch));
      el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { open(entry, ch + (+b.dataset.go)); play('swish'); });
      el.querySelectorAll('[data-size]').forEach(b => b.onclick = () => {
        const n = Math.min(SIZES.length - 1, Math.max(0, (getState().prefs.bookFont ?? 1) + (+b.dataset.size)));
        update(s => { s.prefs.bookFont = n; });
        el.querySelector('.bk-text').style.setProperty('--bk-size', SIZES[n] + 'px');
      });
      el.querySelector('.bk-toc .on')?.scrollIntoView({ block: 'nearest' });
    };
    layer.addEventListener('keydown', e => {
      if (!cur || e.target.closest('input, textarea')) return;
      const entry = list.find(b => b.id === cur.code);
      if (e.key === 'ArrowRight') open(entry, cur.ch + 1);
      if (e.key === 'ArrowLeft') open(entry, cur.ch - 1);
    });
    layer.tabIndex = -1;
    home();
    layer.focus({ preventScroll: true });
  }, { onClose: () => { window.__pageZoom = null; reading?.stop(); } });
}
