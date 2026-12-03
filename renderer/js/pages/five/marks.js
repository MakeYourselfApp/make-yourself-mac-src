// THE MARKS BROWSER - every highlight and quote made in the reader (reader.js, book.highlights),
// for THIS BOOK or ALL BOOKS, narrowed by a search over the words and the book's name as you type,
// and by ★ / Quotes. A click goes back to that place in that book. Opened from the reader's
// "Marks" button and from the Socrates page's "Marks" chip. Same list on the phone (MarksActivity).
import { getState } from '../../store.js';
import { esc, openSheet } from '../../ui.js';

const label = h => (h.page ? `PAGE ${h.page}` : h.ch != null ? `CHAPTER ${h.ch + 1}` : '');

/** Opens the browser. onPick(mark, book) runs after it closes. */
export function openMarks({ bookId = null, onPick } = {}) {
  let scope = bookId ? 'book' : 'all', filter = 'all', query = '';
  openSheet((el, close) => {
    el.innerHTML = `<div class="mkb">
      <div class="mkb-head"><h2>Marks</h2>
        <div class="chips">${bookId ? '<button class="chip" data-scope="book">This book</button>' : ''}<button class="chip" data-scope="all">All books</button></div></div>
      <input class="field mkb-search" type="search" placeholder="Search your marks and quotes" autofocus>
      <div class="chips mkb-filter">${[['all', 'All'], ['fav', '★ Starred'], ['quote', 'Quotes']].map(([k, l]) => `<button class="chip" data-filter="${k}">${l}</button>`).join('')}<span class="mkb-count muted small"></span></div>
      <div class="mkb-list"></div>
      <div class="actions"><button class="btn solid" data-v>Close</button></div></div>`;
    const list = el.querySelector('.mkb-list');
    const mark = (text, q) => {
      if (!q) return esc(text);
      const i = text.toLowerCase().indexOf(q);
      return i < 0 ? esc(text) : `${esc(text.slice(0, i))}<b>${esc(text.slice(i, i + q.length))}</b>${esc(text.slice(i + q.length))}`;
    };
    const draw = () => {
      el.querySelectorAll('[data-scope]').forEach(b => b.classList.toggle('on', b.dataset.scope === scope));
      el.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('on', b.dataset.filter === filter));
      const q = query.trim().toLowerCase();
      const rows = [];
      for (const b of getState().books) {
        if (scope === 'book' && b.id !== bookId) continue;
        for (const h of b.highlights || []) {
          if (filter === 'fav' && !h.fav) continue;
          if (filter === 'quote' && !h.quote) continue;
          if (q && !(h.text || '').toLowerCase().includes(q) && !(b.name || '').toLowerCase().includes(q)) continue;
          rows.push({ h, b });
        }
      }
      // one book: in reading order; all books: newest first
      rows.sort(scope === 'book' ? (x, y) => (x.h.page || 0) - (y.h.page || 0) || (x.h.ch ?? 0) - (y.h.ch ?? 0) || (x.h.start || 0) - (y.h.start || 0) : (x, y) => (y.h.at || 0) - (x.h.at || 0));
      el.querySelector('.mkb-count').textContent = `${rows.length} ${rows.length === 1 ? 'mark' : 'marks'}`;
      list.innerHTML = rows.length ? rows.map(({ h, b }) => `<button class="mkb-row" data-book="${esc(b.id)}" data-hl="${esc(h.id)}">
          <i class="rd-sw c-${esc(h.color || 'yellow')}"></i>
          <span class="mkb-text">${mark(h.text || '', q)}</span>
          <small>${scope === 'all' ? `${mark((b.name || 'Book').toUpperCase(), q)} · ` : ''}${label(h)}${h.fav ? ' · ★' : ''}${h.quote ? ' · QUOTE' : ''}</small></button>`).join('')
        : `<div class="muted mkb-empty">${q ? `Nothing in your marks carries “${esc(query.trim())}”.` : 'No marks yet. In a book, turn on the Marker (or select words) and mark what matters.'}</div>`;
      list.querySelectorAll('.mkb-row').forEach(r => r.onclick = () => {
        const b = getState().books.find(x => x.id === r.dataset.book);
        const h = b?.highlights?.find(x => x.id === r.dataset.hl);
        close();
        if (b && h) onPick?.(h, b);
      });
    };
    el.querySelectorAll('[data-scope]').forEach(b => b.onclick = () => { scope = b.dataset.scope; draw(); });
    el.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { filter = b.dataset.filter; draw(); });
    el.querySelector('.mkb-search').oninput = e => { query = e.target.value; draw(); };
    el.querySelector('[data-v]').onclick = () => close();
    draw();
  }, { width: 720 });
}
