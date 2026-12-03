// THE GIFT - the author's own book, "Why Are You a Loser Without Money?", given to everyone on Pro.
// It sits first on the Socrates shelf (socrates.js asks giftCard()) and opens here as a full-window
// reader: contents on the left, the chapter on the right, the place you stopped kept for next time,
// and one button that saves the same book as an EPUB for an e-reader.
// The text is renderer/data/book/book.json, built by <project>/book/build.js from the author's PDF.
// One book, one card: once it has been opened (or the user added it by hand) the shelf holds an ordinary
// book with the same title - isGiftTwin() - and that card carries the pages, the time and this reader.
// Until then giftCard() stands in for it. Never show both.
import { getState, update } from '../../store.js';
import { esc, toast } from '../../ui.js';
import { openScreen } from '../../screen.js';
import { play } from '../../sound.js';
import { clock as readingClock } from './reader.js';
import { flashPlace } from './flash.js';
import { wireTranslate } from './wordtr.js';

const DIR = 'data/book/';
let book = null;
async function load() {
  if (!book) book = await (await fetch(DIR + 'book.json')).json();
  return book;
}

const place = () => getState().prefs.giftBook || { chapter: 0, at: 0, started: false, done: false };
const SIZES = [17, 19, 21, 24, 27, 31, 36, 40];
// Ctrl +/-/0 and Ctrl+wheel size the BOOK, not the window (app.js asks window.__pageZoom first).
function zoomText(root, dir) {
  const n = Math.min(SIZES.length - 1, Math.max(0, dir ? (getState().prefs.bookFont ?? 1) + dir : 1));
  update(s => { s.prefs.bookFont = n; });
  root.querySelector('.bk-text')?.style.setProperty('--bk-size', SIZES[n] + 'px');
  return true;
}
export const GIFT_COVER = DIR + 'cover.jpg';
export const isGiftTwin = b => /loser without money/i.test(b?.name || '');
const twin = s => s.books.find(isGiftTwin);

/** The shelf card. `layout` is the shelf's (list / grid3 / grid5) - only the wording length changes. */
export function giftCard() {
  const p = place();
  const line = p.done ? 'Read to the end' : p.started ? 'Continue reading' : 'Read it here · or save the EPUB';
  return `<div class="b-book b-gift press" data-gift data-rise tabindex="0">
      <div class="b-cover"><img src="${DIR}cover.jpg" alt=""></div>
      <div class="b-info">
        <div class="b-name">Why Are You a Loser Without Money? <span class="b-done">PRO GIFT</span></div>
        <div class="b-meta">Danylo Kozak</div>
        <div class="b-meta">${line}</div>
      </div>
    </div>`;
}

function blocks(c) {
  const out = [];
  let list = null;
  for (const b of c.blocks) {
    if (b.startsWith('• ')) { (list = list || []).push(`<li>${esc(b.slice(2))}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    out.push(`<p>${esc(b)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  if (c.links) out.push(`<div class="bk-links">${c.links.map(l => `<button class="textbtn" data-url="${esc(l.url)}"><span>${esc(l.label)}</span> ${esc(l.url.replace(/^https:\/\/(www\.)?/, ''))}</button>`).join('')}</div>`);
  return out.join('');
}

export async function openGiftBook() {
  const bk = await load();
  let reading = null;
  openScreen((el, close) => {
    const layer = el.closest('.screen');
    layer.classList.add('book-screen');
    window.__pageZoom = dir => zoomText(el, dir);
    wireTranslate(layer);
    let i = Math.min(Math.max(0, place().chapter | 0), bk.chapters.length - 1);
    let saveTimer = 0;
    const remember = patch => update(s => { s.prefs.giftBook = { ...place(), started: true, ...patch }; });
    if (!twin(getState())) update(s => { s.books.unshift({ id: crypto.randomUUID(), name: bk.title, author: bk.author, cover: null, imageUri: null, pagesRead: 0, timeInvestedMinutes: 0, isRead: false, isFavorite: false, createdAt: Date.now() }); });
    // Reading here counts by itself, with the same pill as any other book (reader.js).
    reading = readingClock(twin(getState())?.id, layer);

    const draw = (restore) => {
      const c = bk.chapters[i];
      const size = SIZES[getState().prefs.bookFont ?? 1] || SIZES[1];
      const last = i === bk.chapters.length - 1;
      el.innerHTML = `
        <div class="bk">
          <aside class="bk-side">
            <img class="bk-cover" src="${DIR}cover.jpg" alt="">
            <div class="bk-by">${esc(bk.author)} · about ${bk.minutes} minutes</div>
            <nav class="bk-toc">${bk.chapters.map((x, n) => `<button class="${n === i ? 'on' : ''}" data-ch="${n}"><small>${esc(x.kicker)}</small>${esc(x.title)}</button>`).join('')}</nav>
            <button class="btn" data-act="epub">Save as EPUB</button>
            <div class="bk-note">For Kindle, Kobo, PocketBook or any reading app.</div>
          </aside>
          <article class="bk-text" style="--bk-size:${size}px">
            <div class="bk-bar"><span>${i + 1} / ${bk.chapters.length}</span><span class="bk-aa"><button data-size="-1" aria-label="Smaller type">A−</button><button data-size="1" aria-label="Larger type">A+</button></span></div>
            ${i === 0 ? `<h1 class="bk-title" data-close-title>${esc(bk.title)}</h1><p class="bk-sub">${esc(bk.subtitle)}</p><blockquote>${esc(bk.epigraph)}</blockquote>` : ''}
            <div class="eyebrow">${esc(c.kicker.toUpperCase())}</div>
            <h2>${esc(c.title)}</h2>
            ${blocks(c)}
            <div class="bk-next">${i > 0 ? '<button class="btn ghost" data-go="-1">← Back</button>' : '<span></span>'}${last ? '<button class="btn solid" data-act="done">Finished</button>' : `<button class="btn solid" data-go="1">${esc(bk.chapters[i + 1].kicker)} →</button>`}</div>
          </article>
        </div>`;
      layer.scrollTop = restore ? Math.round((place().at || 0) * Math.max(0, layer.scrollHeight - layer.clientHeight)) : 0;
      el.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => go(+b.dataset.ch));
      el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(i + (+b.dataset.go)));
      el.querySelectorAll('[data-size]').forEach(b => b.onclick = () => {
        const n = Math.min(SIZES.length - 1, Math.max(0, (getState().prefs.bookFont ?? 1) + (+b.dataset.size)));
        update(s => { s.prefs.bookFont = n; });
        el.querySelector('.bk-text').style.setProperty('--bk-size', SIZES[n] + 'px');
      });
      el.querySelectorAll('[data-url]').forEach(b => b.onclick = () => window.desktop?.openExternal(b.dataset.url));
      el.querySelector('[data-act="epub"]').onclick = async () => {
        if (!window.desktop?.saveBook) return toast('Saving works in the installed app');
        const file = await window.desktop.saveBook();
        if (file) toast('Saved - send the file to your e-reader');
      };
      el.querySelector('[data-act="done"]')?.addEventListener('click', () => { remember({ done: true, chapter: i, at: 1 }); update(s => { const b = twin(s); if (b) b.isRead = true; }); play('coin'); close(); });
      el.querySelector('.bk-toc .on')?.scrollIntoView({ block: 'nearest' });
    };
    const go = n => {
      if (n < 0 || n >= bk.chapters.length || n === i) return;
      i = n; remember({ chapter: i, at: 0 }); draw(false); play('swish');
    };
    // Where you stopped: the chapter and how far down it, kept a moment after the scrolling ends.
    layer.addEventListener('scroll', () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => remember({ chapter: i, at: layer.scrollTop / Math.max(1, layer.scrollHeight - layer.clientHeight) }), 500);
    }, { passive: true });
    const keys = e => {
      if (e.target.closest('input, textarea')) return;
      if (e.key === 'ArrowRight') go(i + 1);
      if (e.key === 'ArrowLeft') go(i - 1);
    };
    layer.addEventListener('keydown', keys);
    layer.tabIndex = -1;
    draw(true);
    remember({});
    setTimeout(() => flashPlace(layer, el.querySelector('.bk-text')), 600);
    layer.focus({ preventScroll: true });
  }, { onClose: () => { window.__pageZoom = null; reading?.stop(); } });
}
