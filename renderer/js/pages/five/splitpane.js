// SPLIT in every reader: the book on the left, Daedalus on the right. First every page as a card
// (cover and name, as on Daedalus); a click opens the REAL page editor in that half, so everything
// a page can do works beside the book. Back in the page returns to the cards.
import { getState, update } from '../../store.js';
import { openPageBeside, pageCards, addLineToOpenPage } from './daedalus.js';
import { holdSpot } from './flash.js';

export function wireSplit(layer) {
  const button = document.createElement('button');
  button.className = 'sp-toggle';
  button.textContent = 'Split';
  button.title = 'A page beside the book';
  layer.appendChild(button);
  let pane = null, closePage = null, grip = null;
  // The book gets narrower or wider and its lines wrap anew: the paragraph at the top of the window
  // stays at the top. Call before the change; run what it returns after it.
  const holdPlace = () => {
    const TOP = 110;
    const el = layer.scrollTop > 0 && [...layer.querySelectorAll('p, h1, h2, h3, li, blockquote')]
      .find(x => !x.closest('.sp-pane') && x.getBoundingClientRect().bottom > TOP);
    if (!el) return () => {};
    const a = el.getBoundingClientRect(), part = (TOP - a.top) / (a.height || 1);
    return () => {
      if (!el.isConnected) return;
      const b = el.getBoundingClientRect();
      layer.scrollTop += b.top + part * b.height - TOP;
    };
  };
  // the border between book and page, dragged; the share is the page's part of the window, kept
  const setShare = v => document.documentElement.style.setProperty('--split', `${Math.round(Math.max(28, Math.min(70, v)))}vw`);
  setShare(+localStorage.getItem('splitShare') || 50);
  const makeGrip = () => {
    const g = document.createElement('div');
    g.className = 'sp-grip';
    g.title = 'Drag to move the border';
    g.onpointerdown = e => {
      e.preventDefault(); e.stopPropagation();
      g.setPointerCapture(e.pointerId);
      const relight = holdSpot(layer);
      g.onpointermove = ev => {   // kept while dragging: a release that never arrives still leaves it saved
        const back = holdPlace();
        setShare(100 - 100 * ev.clientX / innerWidth);
        back();
        localStorage.setItem('splitShare', parseInt(document.documentElement.style.getPropertyValue('--split'), 10));
      };
      g.onpointerup = () => {
        g.onpointermove = null;
        localStorage.setItem('splitShare', parseInt(document.documentElement.style.getPropertyValue('--split'), 10));
        window.dispatchEvent(new Event('resize'));
        relight?.();
      };
    };
    document.body.appendChild(g);
    return g;
  };
  // leaving the book takes the handle with it
  const gone = new MutationObserver(() => { if (!layer.classList.contains('show') || !layer.isConnected) { grip?.remove(); grip = null; } });
  gone.observe(layer, { attributes: true, attributeFilter: ['class'] });

  const open = id => {
    closePage = openPageBeside(id, () => { closePage = null; draw(); });
  };

  const newPage = () => {
    const id = crypto.randomUUID(), now = Date.now();
    update(s => { s.ideas.unshift({ id, title: 'English', coverUri: null, blocks: [], pinned: false, createdAt: now, updatedAt: now }); });
    draw();
    open(id);
  };

  const draw = () => {
    if (!pane) return;
    pane.innerHTML = `<div class="sp-head"><span class="eyebrow">${getState().ideas.length} PAGES</span><button class="btn solid" data-new>+ NEW PAGE</button></div>
      <div class="sp-cards">${pageCards()}</div>`;
    pane.querySelector('[data-new]').onclick = newPage;
    pane.querySelectorAll('[data-open]').forEach(b => b.onclick = () => open(b.dataset.open));
  };

  const toggle = () => {
    const on = !layer.classList.contains('split');
    const relight = holdSpot(layer);
    if (!on) closePage?.();
    layer.classList.toggle('split', on);
    button.classList.toggle('on', on);
    pane?.remove(); pane = null;
    grip?.remove(); grip = null;
    if (on) grip = makeGrip();
    if (on) {
      pane = document.createElement('aside');
      pane.className = 'sp-pane';
      // the pane's own scrolling and clicks must not turn the book's pages or close its menus
      ['wheel', 'pointerdown', 'dblclick', 'mouseup'].forEach(t => pane.addEventListener(t, e => e.stopPropagation()));
      layer.appendChild(pane);
      draw();
    }
    window.dispatchEvent(new Event('resize'));   // a PDF page is drawn again for its new width
    relight?.();                                 // the line he was on: to the middle, lit again
  };
  button.onclick = toggle;
  // the book's own back arrow with a page open beside it: the page goes first, then the book can leave
  layer.querySelector('.screen-back')?.addEventListener('click', () => closePage?.(), true);
  return { open: () => !!closePage, add: addLineToOpenPage };
}
