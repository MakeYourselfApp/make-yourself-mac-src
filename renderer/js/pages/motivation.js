import { getState, update } from '../store.js';
import { dateLocale } from '../i18n.js';
import { openSavedQuotes, starsOf, starsHtml, wireStars } from './quotes.js';
import { esc, openSheet, toast, STR, confirmSheet } from '../ui.js';
import { pickDay } from '../daypick.js';
import { QUOTE_CATEGORIES, toggleSaveQuote } from './dashboard.js';
import { play } from '../sound.js';
import { bump, motionOn } from '../motion.js';
import { startOfDay } from '../logic.js';
import { tombstone } from '../sync.js';
import { openMirror } from './mirror.js';

const LABELS = { 'NO EXUSES': 'NO EXCUSES' };

function currentQuote(s) {
  const [cat, q, a] = QUOTE_CATEGORIES[s.motivation.categoryIndex % QUOTE_CATEGORIES.length];
  const list = STR.arrays[q] || [];
  const i = list.length ? ((s.motivation.quoteIndex % list.length) + list.length) % list.length : 0;
  return { text: list[i] || '', author: (STR.arrays[a] || [])[i] || 'Anonymous', category: cat, count: list.length, i };
}

function flipQuote(el, dir) {
  const card = el.querySelector('.q-body');
  const run = () => update(s => { s.motivation.quoteIndex += dir; });
  if (!motionOn()) return run();
  card.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-30 * dir}px)`, filter: 'blur(6px)' }], { duration: 160, easing: 'ease-in' })
    .finished.then(() => {
      run();
      fitQuote(document.querySelector('.page[data-page="motivation"]') || document);
      const n = document.querySelector('.q-body');
      n?.animate([{ opacity: 0, transform: `translateX(${30 * dir}px)`, filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 380, easing: 'cubic-bezier(.16,1,.3,1)' });
    });
  play('swish');
}

/** The quote takes the biggest size that still fits its card - a long one shrinks instead of
 *  pushing the page into a scroll. Re-fitted whenever the card changes size. */
const QMAX = 44, QMIN = 17;
let fitObserver = null;
function fitQuote(root) {
  const card = root.querySelector('.q-card');
  if (!card) return;
  const run = () => {
    const body = card.querySelector('.q-body'), text = card.querySelector('.q-text');
    if (!body || !text) return;
    let size = QMAX;
    text.style.fontSize = size + 'px';
    while (size > QMIN && (body.scrollHeight > body.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1)) {
      size -= 2;
      text.style.fontSize = size + 'px';
    }
  };
  run();
  fitObserver?.disconnect();
  fitObserver = new ResizeObserver(() => run());
  fitObserver.observe(card);
}

function dreamSheet(draft = null) {
  const d = getState().dream;
  const f = draft || { title: d.title || '', deadline: d.deadline || null };
  const label = ms => ms ? new Date(ms).toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : 'No deadline';
  openSheet((el, close) => {
    el.innerHTML = `<h2>Your dream</h2>
      <div class="stack">
        <input class="field" id="dt" placeholder="The Dolomites summit" value="${esc(f.title)}" autofocus maxlength="80">
        <div class="eyebrow">DEADLINE</div>
        <div class="row" style="gap:8px"><button class="field m-date" id="dd" style="flex:1;width:auto">${label(f.deadline)}</button>${f.deadline ? '<button class="chip" id="dx">Clear</button>' : ''}</div>
      </div>
      <div class="actions"><button class="btn ghost" data-act="cancel">Cancel</button><button class="btn solid" data-act="save">Save</button></div>`;
    const keep = () => { f.title = el.querySelector('#dt').value; };
    el.querySelector('[data-act="cancel"]').onclick = () => close();
    // The app's own month grid, the phone's picker - not the system date box.
    el.querySelector('#dd').onclick = async () => {
      keep(); close();
      const day = await pickDay({ selected: f.deadline || Date.now(), allowFuture: true, title: 'Deadline', quick: [['In a month', Date.now() + 30 * 864e5], ['In a year', Date.now() + 365 * 864e5]] });
      if (day) f.deadline = day;
      dreamSheet(f);
    };
    const dx = el.querySelector('#dx');
    if (dx) dx.onclick = () => { keep(); close(); f.deadline = null; dreamSheet(f); };
    el.querySelector('[data-act="save"]').onclick = () => {
      update(s => { s.dream.title = el.querySelector('#dt').value.trim(); s.dream.deadline = f.deadline; });
      close();
    };
  }, { width: 460 });
}

export default {
  id: 'motivation',
  label: 'Motivation',
  render(el) {
    const s = getState();
    const q = currentQuote(s);
    const saved = s.savedQuotes.some(x => x.text === q.text);
    const d = s.dream;
    const daysLeft = d.deadline ? Math.max(0, Math.round((startOfDay(new Date(d.deadline)) - startOfDay()) / 864e5)) : null;
    // The frame takes the shape of what is in it (d.ratio = width / height, measured when it loads),
    // and the page's two columns shift with it: a wide video gets a wide column, a tall photo a
    // narrow one, so the picture is never cropped into a box it does not fit.
    const ar = d.imageUri && d.ratio ? Math.max(0.4, Math.min(2.6, d.ratio)) : null;
    const shape = !ar ? '' : ar >= 1.25 ? 'dream-wide' : ar <= 0.85 ? 'dream-tall' : 'dream-square';
    const media = !d.imageUri ? '' : d.video
      ? `<video src="${esc(d.imageUri)}" autoplay loop muted playsinline data-sound="${d.sound ? 1 : 0}"></video><button class="dream-sound" data-act="sound" title="Sound on / off">${d.sound ? 'SOUND ON' : 'SOUND OFF'}</button>`
      : `<img src="${esc(d.imageUri)}" alt="">`;
    const dreamLine = d.title && daysLeft != null ? `<b data-count="${daysLeft}">${daysLeft}</b> day${daysLeft === 1 ? '' : 's'} left to ${esc(d.title)}` : d.title ? esc(d.title) : 'Set your goal deadline';

    el.innerHTML = `
      <div class="motiv">
        <button class="motiv-top press" data-act="quotes" data-rise>
          <span class="muted">You don't need motivation, you need discipline.</span>
          <span class="eyebrow ink">CHECK YOUR QUOTES →</span>
        </button>
        <div class="motiv-grid ${shape}">
          <div class="card pad q-card" data-rise>
            <div class="row-between"><span class="eyebrow">MINDSET</span><button class="textbtn" data-act="cat">${esc(LABELS[q.category] || q.category)}</button></div>
            <div class="q-body">
              <div class="q-mark">“</div>
              <div class="q-text">"${esc(q.text)}"</div>
              <div class="q-author">- ${esc(q.author)}</div>
            </div>
            <div class="row-between q-foot">
              <div class="row"><button class="btn ghost" data-act="prev" aria-label="Previous">←</button><span class="muted small">${q.i + 1} / ${q.count}</span><button class="btn ghost" data-act="next" aria-label="Next">→</button></div>
              <div class="row q-save">${saved ? starsHtml(starsOf(q.text)) : ''}<button class="textbtn" data-act="save">${saved ? 'SAVED' : 'SAVE'}</button></div>
            </div>
          </div>
          <div class="dream" data-rise>
            <div class="eyebrow center">YOUR DREAM</div>
            <button class="dream-line press" data-act="dream">${dreamLine}</button>
            <div class="dream-slot"><div class="dream-frame ${d.imageUri ? 'has' : ''}" data-act="photo" ${ar ? `style="--ar:${ar}"` : ''}>
              ${d.imageUri ? media : '<div class="dream-empty"><span class="big-plus">+</span><span>Add your dream (photo or video)</span></div>'}
            </div></div>
            <div class="row-between dream-controls">${d.imageUri ? `<button class="textbtn" data-act="change">Change your ${d.video ? 'video' : 'photo'}</button><button class="textbtn" data-act="delphoto">Delete ${d.video ? 'video' : 'photo'}</button>` : '<span></span>'}</div>
            <button class="btn big mirror-btn" data-act="mirror">ACCOUNTABILITY MIRROR</button>
          </div>
        </div>
      </div>`;

    const act = (k, fn) => { const b = el.querySelector(`[data-act="${k}"]`); if (b) b.onclick = fn; };
    fitQuote(el);
    act('quotes', openSavedQuotes);
    act('cat', () => { update(x => { x.motivation.categoryIndex = (x.motivation.categoryIndex + 1) % QUOTE_CATEGORIES.length; x.motivation.quoteIndex = 0; }); play('swish'); });
    act('prev', () => flipQuote(el, -1));
    act('next', () => flipQuote(el, 1));
    act('save', e => { toggleSaveQuote(q, { silent: true }); bump(el.querySelector('[data-act="save"]')); });
    // Saved: three stars stand beside SAVED - how much it is worth. No toast over the button.
    const qs = el.querySelector('.q-save');
    if (qs) wireStars(qs, q.text);
    act('dream', dreamSheet);
    const pick = async () => {
      if (!window.desktop) return toast('Photos work in the installed app');
      const m = await window.desktop.pickMedia();
      if (m) update(x => { x.dream.imageUri = m.uri; x.dream.video = !!m.video; x.dream.ratio = null; });
    };
    // Learn the picture's shape once it loads; the page redraws around it.
    const shown = el.querySelector('.dream-frame img, .dream-frame video');
    if (shown) {
      const learn = (w, h) => {
        if (!w || !h) return;
        const ratio = Math.round(w / h * 1000) / 1000;
        if (Math.abs((getState().dream.ratio || 0) - ratio) > 0.01) update(x => { x.dream.ratio = ratio; });
      };
      if (shown.tagName === 'IMG') { if (shown.complete) learn(shown.naturalWidth, shown.naturalHeight); else shown.onload = () => learn(shown.naturalWidth, shown.naturalHeight); }
      else {
        // Sound is data-sound; mediaguard.js lets it be heard only while Motivation is in view.
        shown.onloadedmetadata = () => learn(shown.videoWidth, shown.videoHeight);
      }
    }
    act('sound', e => { e.stopPropagation(); update(x => { x.dream.sound = !x.dream.sound; }); });
    act('photo', () => { if (!getState().dream.imageUri) pick(); });
    act('change', pick);
    act('delphoto', async () => { if (await confirmSheet(d.video ? 'Delete video?' : 'Delete photo?', 'Your dream stays, only the picture goes.')) update(x => { x.dream.imageUri = null; x.dream.video = false; x.dream.ratio = null; }); });
    act('mirror', openMirror);
  },
  keys(e) { /* reserved */ }
};

document.addEventListener('keydown', e => {
  const page = document.querySelector('.page[data-page="motivation"]');
  if (!page || page.inert || document.getElementById('sheet-layer').classList.contains('on')) return;
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
  if (e.key === 'ArrowRight' && !e.altKey) flipQuote(page, 1);
  if (e.key === 'ArrowLeft' && !e.altKey) flipQuote(page, -1);
});
