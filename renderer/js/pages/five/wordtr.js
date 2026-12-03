// DOUBLE CLICK A WORD -> its translation, in every reader (EPUB, PDF, the Bible, the gift book).
// The phone does this on-device (ML Kit); Windows has nothing like it, so the word and its sentence
// go to Google Translate (the free, unofficial endpoint) through main.js. Nothing is sent in Full Privacy Mode.
import { getState } from '../../store.js';
import { privacyMode } from '../../cloud.js';
import { esc } from '../../ui.js';
import { wireSplit } from './splitpane.js';
import { lookUp, inSentence, LABELS } from './worddict.js';

// His dictionary is the lines "word - meaning" that Add to page wrote, on any of his pages.
function saved(word) {
  const w = word.toLowerCase();
  for (const p of getState().ideas) for (const b of p.blocks || []) {
    const m = (b.text || '').match(/^s*(.+?)s+[-–—]s+(.+)/);
    if (m && m[1].toLowerCase() === w) return { page: p.title || 'Untitled', meaning: m[2] };
  }
  return null;
}

export function wireTranslate(layer, isMarking = () => false) {
  const split = wireSplit(layer);
  let card = null, run = 0;
  const hide = () => { card?.remove(); card = null; run++; };
  layer.addEventListener('pointerdown', e => { if (card && !card.contains(e.target)) hide(); });
  layer.addEventListener('dblclick', async e => {
    const root = e.target.closest('.rd-text, .bk-text, .textLayer');
    if (!root || isMarking() || e.target.closest('button, a')) return;
    const word = String(window.getSelection()).trim().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    if (!word || word.length > 60) return;
    const para = (e.target.closest('p, li, blockquote, h1, h2, h3') || e.target).textContent.replace(/\s+/g, ' ');
    const sentence = (para.match(/[^.!?]+[.!?]*/g) || []).find(s => s.includes(word))?.trim().slice(0, 450) || '';
    // ponytail: the source is taken as English; add a source picker if he reads in another language
    const set = getState().prefs.language;
    const lang = set === 'system' ? navigator.language.slice(0, 2) : set;
    const to = lang && lang !== 'en' ? lang : 'pl';
    hide();
    const mine = run;
    card = document.createElement('div');
    card.className = 'wt-card';
    const had = saved(word);
    card.innerHTML = `<div class="wt-word">${esc(word)}</div>${had ? `<div class="wt-had">✓ Already added · ${esc(had.page)}<br>${esc(had.meaning)}</div>` : ''}<div class="wt-out">…</div>`;
    layer.appendChild(card);
    const say = html => { if (mine === run && card) card.querySelector('.wt-out').innerHTML = html; };
    const meanings = await lookUp(word, to).catch(() => null);
    const online = !privacyMode() && window.desktop?.translate;
    // the word list is on this computer; only the sentence (and a word it does not have) goes out
    if (!meanings && !online) return say(privacyMode() ? 'Translation is off in Full Privacy Mode.' : 'Translation works in the installed app.');
    const add = () => split.open() && !saved(word) ? '<button class="btn ghost wt-add">+ Add to page</button>' : '';
    const rest = s => s ? `<p>${esc(s)}</p>` : '';
    let w = null, s = null;
    if (meanings) {
      const show = (at, sentencePl) => {
        w = meanings[Math.max(0, at)];
        const others = meanings.filter(m => m !== w);
        // headings speak the app's language; only the meanings are in the target one
        const [plain, here, also] = LABELS[lang] || ['MEANING', 'IN THIS SENTENCE', 'CAN ALSO MEAN'];
        say(`<div class="wt-label">${at < 0 ? plain : here}</div><b>${esc(w)}</b>${others.length ? `<div class="wt-label">${also}</div><div class="wt-also">${esc(others.join(', '))}</div>` : ''}${rest(sentencePl)}${add()}`);
      };
      show(-1);
      if (online && sentence) { s = await window.desktop.translate(sentence, to); if (s) show(inSentence(meanings, s), s); }
    } else {
      [w, s] = await Promise.all([window.desktop.translate(word, to), sentence && sentence !== word ? window.desktop.translate(sentence, to) : null]);
      say(w ? `<b>${esc(w)}</b>${rest(s)}${add()}` : 'No translation - check the internet connection.');
    }
    const keep = mine === run && card?.querySelector('.wt-add');
    if (keep) keep.onclick = () => { if (split.add(`${word} - ${w}`)) hide(); };
  });
}
