// Saved Quotes - the phone's SavedQuotesActivity as a full-window page: every quote you saved,
// newest first by default, a search over the words and the author, four orders, and per quote
// click = copy, triple-click = remove. "Escape from your quotes" (or Esc, or ←) leaves.
import { getState, update } from '../store.js';
import { esc, toast, toastAction, listSheet, hoverOpen } from '../ui.js';
import { clicks } from './tasks.js';
import { openScreen } from '../screen.js';
import { tombstone } from '../sync.js';
import { play } from '../sound.js';

// the phone's ic_quote_minimal and ic_sort_minimal, path for path
const MARK = '<svg class="sqp-mark" viewBox="0 0 24 24"><path d="M7.5 15C5.2 15 4 13.6 4 11.6 4 8.6 6 6.2 9 5M9 5 7.6 8.4M16.5 15c-2.300 0-3.500-1.400-3.500-3.400 0-3 2-5.400 5-6.600M18 5l-1.400 3.400"/></svg>';
const SORT = '<svg viewBox="0 0 24 24"><path d="M4 6.500h16M4 12h10.500M4 17.500h5.500"/></svg>';
// STARS: how much a quote is worth to you. 1 = good, 2 = valuable, 3 = one for life. Kept by the
// quote's words in prefs.quoteStars, beside the quote (the phone stores quotes as plain text keys).
export const starsOf = text => +(getState().prefs.quoteStars || {})[text] || 0;
export function setStars(text, n) { update(x => { x.prefs.quoteStars = { ...(x.prefs.quoteStars || {}) }; if (n) x.prefs.quoteStars[text] = n; else delete x.prefs.quoteStars[text]; }, { silent: true }); }
export const starsHtml = n => `<span class="q-stars" title="1 good · 2 valuable · 3 for life">${[1, 2, 3].map(k => `<button class="q-star ${k <= n ? 'on' : ''}" data-star="${k}" aria-label="${k} star${k > 1 ? 's' : ''}">★</button>`).join('')}</span>`;
/** Wire a star row: clicking the lit top star again clears it. */
export function wireStars(root, text, after) {
  root.querySelectorAll('[data-star]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const k = +b.dataset.star, n = starsOf(text) === k ? 0 : k;
    setStars(text, n); play(n ? 'tap' : 'whoosh_back');
    root.querySelectorAll('[data-star]').forEach(x => x.classList.toggle('on', +x.dataset.star <= n));
    after?.(n);
  }, true));
}

const SORTS = [['stars', 'Most stars first'], ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['author', 'Author A to Z'], ['longest', 'Longest first']];

export function openSavedQuotes() {
  let query = '';
  openScreen((el, close) => {
    el.innerHTML = `<div class="sqp">
        <div class="sqp-head"><h1 class="sqp-title" data-close-title>Saved Quotes</h1><input class="field sqp-search" placeholder="Search…"><button class="sqp-sort" data-act="sort" title="Sort quotes" aria-label="Sort quotes">${SORT}</button></div>
        <div class="chips sqp-stars"><button class="chip" data-sf="0">All</button><button class="chip" data-sf="3">★★★ For life</button><button class="chip" data-sf="2">★★ Valuable</button><button class="chip" data-sf="1">★ Good</button></div>
        <div class="sqp-count"></div>
        <div class="sqp-list"></div>
        <div class="sqp-bar"><button class="btn solid sqp-escape" data-act="escape">ESCAPE FROM YOUR QUOTES</button></div>
      </div>`;
    const sort = () => getState().prefs.quotesSort || 'newest';
    const draw = () => {
      const all = getState().savedQuotes || [];
      const needle = query.trim().toLowerCase();
      const tie = (a, b) => (a.author || '').toLowerCase().localeCompare((b.author || '').toLowerCase()) || (a.text || '').localeCompare(b.text || '');
      const cmp = { newest: (a, b) => (b.savedAt || 0) - (a.savedAt || 0) || tie(a, b), oldest: (a, b) => (a.savedAt || 0) - (b.savedAt || 0) || tie(a, b), author: tie, stars: (a, b) => starsOf(b.text) - starsOf(a.text) || (b.savedAt || 0) - (a.savedAt || 0), longest: (a, b) => (b.text || '').length - (a.text || '').length || tie(a, b) }[sort()];
      const only = getState().prefs.quotesStars || 0;
      el.querySelectorAll('[data-sf]').forEach(b => b.classList.toggle('on', +b.dataset.sf === only));
      const visible = all.filter(q => !only || starsOf(q.text) === only).filter(q => !needle || (q.text || '').toLowerCase().includes(needle) || (q.author || '').toLowerCase().includes(needle)).sort(cmp);
      el.querySelector('.sqp-count').textContent = visible.length ? `${visible.length} ${visible.length === 1 ? 'QUOTE' : 'QUOTES'} · ${(SORTS.find(x => x[0] === sort()) || SORTS[0])[1].toUpperCase()} · CLICK COPIES · THREE CLICKS REMOVE` : '';
      // What you search for lights up in every quote that carries it.
      const hit = t => { const e = esc(t); if (!needle) return e; const n = esc(needle).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return e.replace(new RegExp(n, 'gi'), m => `<mark class="q-hit">${m}</mark>`); };
      const list = el.querySelector('.sqp-list');
      list.innerHTML = visible.length ? visible.map((q, i) => `<div class="sqp-card press" data-i="${i}" tabindex="0" title="Click: copy · Triple-click: remove">
          ${starsHtml(starsOf(q.text))}<div class="sqp-text">${hit(q.text)}</div><div class="sqp-author">${hit((q.author || '').toUpperCase())}</div></div>`).join('')
        : all.length ? `<div class="sqp-empty">${MARK}<div class="t1">Nothing matches that</div><div class="muted">No saved quote carries “${esc(query.trim())}”, in its words or its author.</div></div>`
          : `<div class="sqp-empty">${MARK}<div class="t1">No saved quotes yet</div><div class="muted">Click save under a quote on the Dashboard, on Motivation or in Focus, and it will be waiting here.</div></div>`;
      // No menu: the app's gestures. One click copies the line, three remove it (Undo in the toast).
      const copy = async q => { await navigator.clipboard.writeText(`“${q.text}” — ${q.author}`); toast('Quote copied'); };
      const remove = q => {
        const same = y => y.text === q.text && y.author === q.author;
        update(x => { x.savedQuotes = x.savedQuotes.filter(y => !same(y)); }, { silent: true });
        draw();
        play('whoosh_back');
        let undone = false;
        toastAction('Quote removed · Undo', () => { undone = true; update(x => { if (!x.savedQuotes.some(same)) x.savedQuotes.push(q); }, { silent: true }); draw(); });
        // the removal only leaves for the phone once the Undo has had its chance
        setTimeout(() => { if (!undone) update(x => tombstone(x, 'quotes', `${q.text}|||${q.author}`), { silent: true }); }, 5200);
      };
      list.querySelectorAll('.sqp-card').forEach(c => { const q = visible[+c.dataset.i]; wireStars(c, q.text); clicks(c, { one: () => copy(q), three: () => remove(q) }); c.onkeydown = e => { if (e.key === 'Enter') copy(q); if (e.key === 'Delete') remove(q); }; });
    };
    const search = el.querySelector('.sqp-search');
    search.oninput = () => { query = search.value; draw(); };
    el.querySelector('[data-act="sort"]').onclick = async () => {
      const k = await listSheet('Sort quotes by', SORTS.map(x => x[1]));
      if (k >= 0) { update(x => { x.prefs.quotesSort = SORTS[k][0]; }, { silent: true }); draw(); play('swish'); }
    };
    el.querySelectorAll('[data-sf]').forEach(b => b.onclick = () => { update(x => { x.prefs.quotesStars = +b.dataset.sf; }, { silent: true }); draw(); play('swish'); });
    hoverOpen(el.querySelectorAll('[data-sf]'));
    el.querySelector('[data-act="escape"]').onclick = () => close();
    draw();
    setTimeout(() => search.focus(), 200);
  });
}
