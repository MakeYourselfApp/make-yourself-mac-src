// Discipline - the Five, each behind the same pill switch as on the phone.
import { getState, update } from '../store.js';
import { esc, mountTabs, reordering } from '../ui.js';
import { enterPage } from '../motion.js';
import aurelius from './five/aurelius.js';
import daedalus from './five/daedalus.js';
import socrates from './five/socrates.js';
import midas from './five/midas.js';
import spartan from './five/spartan.js';

const FIVE = [aurelius, daedalus, socrates, midas, spartan];

export default {
  id: 'discipline',
  label: 'Discipline',
  render(el, ctx) {
    const s = getState();
    const cur = FIVE.find(f => f.id === s.prefs.fiveTab) || FIVE[0];
    // Rebuild the frame only when it is missing; a data change re-renders the open tab alone,
    // so the journal's text field keeps what you were typing. NOT on entering the page either:
    // that threw the whole chat away on every visit - each photo decoded again, each clip opened
    // again - which was a quarter-second freeze in the middle of the page slide.
    if (!el.querySelector('.five')) {
      el.innerHTML = `
        <div class="five">
          <div class="five-head" data-rise>
            <h1 class="page-title"><span class="five-name">${esc(cur.title)}</span></h1>
            <span class="five-tag">${esc(cur.tagline)}</span>
          </div>
          <div class="five-tabs" data-rise></div>
          <div class="five-body" data-tab="${cur.id}"></div>
        </div>`;
      // The user's own order (drag a tab sideways), kept as ids; a page missing from it goes last.
      const order = s.prefs.fiveOrder || [];
      const rank = f => { const i = order.indexOf(f.id); return i < 0 ? 99 : i; };
      const ordered = [...FIVE].sort((a, b) => rank(a) - rank(b));
      mountTabs(el.querySelector('.five-tabs'), ordered.map(f => [f.id, f.tab]), cur.id, id => {
        update(x => { x.prefs.fiveTab = id; }, { silent: true });
        const next = FIVE.find(f => f.id === id);
        el.querySelector('.five-name').textContent = next.title;
        el.querySelector('.five-tag').textContent = next.tagline;
        const body = el.querySelector('.five-body');
        body.dataset.tab = id;
        body.innerHTML = '';
        next.render(body, { ...ctx, entering: true });
        enterPage(body);
      }, ids => update(x => { x.prefs.fiveOrder = ids; }, { silent: true }));
    }
    // Resting the pointer on a name opens that page (Settings > Behavior "Open pages on hover").
    el.querySelectorAll('.five-tabs button').forEach(b => {
      if (b.dataset.hover) return;
      b.dataset.hover = '1';
      let dwell = 0;
      b.onpointerenter = () => {
        if (getState().prefs.navHover === false || b.classList.contains('on') || reordering()) return;
        clearTimeout(dwell);
        dwell = setTimeout(() => { if (!b.classList.contains('on') && !reordering()) b.click(); }, 170);
      };
      b.onpointerleave = () => clearTimeout(dwell);
    });
    // The tab can be set from outside (the Today panel's plan opens Spartan). Pressing its button
    // moves the title, the tagline and the white pill with it - before, only the body changed and
    // the page showed Spartan under "Aurelius".
    const want = el.querySelector(`.five-tabs button[data-id="${cur.id}"]`);
    if (want && !want.classList.contains('on')) { want.click(); return; }
    const body = el.querySelector('.five-body');
    if (body.dataset.tab !== cur.id) { body.dataset.tab = cur.id; body.innerHTML = ''; }
    cur.render(body, ctx);
  },
  quickCapture(goThere) {
    update(x => { x.prefs.fiveTab = 'daedalus'; }, { silent: true });
    goThere();
    setTimeout(() => daedalus.newIdea?.(), 350);
  }
};
