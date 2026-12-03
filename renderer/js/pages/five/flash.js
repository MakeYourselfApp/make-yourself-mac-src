// Opened where he left off: that place lights up. A word he clicked while reading is "where I
// stopped"; without one, it is the first word at the top of the saved place.
const KEY = 'stoppedAt';
const chapterOf = root => `${root.textContent.length}:${root.textContent.slice(0, 80)}`;

document.addEventListener('click', e => {
  const root = e.target.closest?.('.bk-text');
  const at = root && document.caretRangeFromPoint(e.clientX, e.clientY);
  if (!at || at.startContainer.nodeType !== 3) return;
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(at.startContainer, at.startOffset);
  localStorage.setItem(KEY, JSON.stringify({ key: chapterOf(root), at: before.toString().length }));
}, true);

function* words(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const re = /\p{L}[\p{L}'’-]*/gu;
    for (let m = re.exec(n.nodeValue); m; m = re.exec(n.nodeValue)) {
      const r = document.createRange();
      r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
      yield { r, from: seen + m.index, to: seen + m.index + m[0].length };
    }
    seen += n.nodeValue.length;
  }
}

const onScreen = box => box.width && box.top >= 110 && box.bottom <= innerHeight - 20;

// the whole line nearest the middle of the window
function middleLine(root) {
  const mid = innerHeight / 2;
  const boxes = [];
  for (const w of words(root)) { const b = w.r.getBoundingClientRect(); if (onScreen(b)) boxes.push(b); }
  if (!boxes.length) return null;
  const near = boxes.reduce((a, b) => Math.abs(b.top - mid) < Math.abs(a.top - mid) ? b : a);
  const line = boxes.filter(b => Math.abs(b.top - near.top) < 6);
  const left = Math.min(...line.map(b => b.left)), right = Math.max(...line.map(b => b.right));
  return { left, top: near.top, width: right - left, height: near.height };
}

let last = null, awayAt = 0;
// back at the window after a while: the place lights up again
window.addEventListener('blur', () => { awayAt = Date.now(); });
window.addEventListener('focus', () => {
  if (awayAt && Date.now() - awayAt > 20000 && last?.root.isConnected && last.layer.classList.contains('show')) flashPlace(last.layer, last.root);
  awayAt = 0;
});

// the word to hold on to: the one he clicked, else the first of the middle line
function spotIn(root) {
  let kept = null;
  try { kept = JSON.parse(localStorage.getItem(KEY)); } catch (_) { /* none */ }
  if (kept?.key === chapterOf(root)) {
    for (const w of words(root)) {
      if (w.to < kept.at) continue;
      if (onScreen(w.r.getBoundingClientRect())) return { r: w.r, word: true };
      break;
    }
  }
  const line = middleLine(root);
  if (!line) return null;
  for (const w of words(root)) {
    const b = w.r.getBoundingClientRect();
    if (Math.abs(b.top - line.top) < 6 && Math.abs(b.left - line.left) < 2) return { r: w.r, word: false };
  }
  return null;
}

function light(layer, root, spot) {
  let box = spot.r.getBoundingClientRect();
  if (!spot.word) {                                       // the whole line the word stands in now
    const line = [...words(root)].map(w => w.r.getBoundingClientRect()).filter(b => Math.abs(b.top - box.top) < 6);
    const left = Math.min(...line.map(b => b.left)), right = Math.max(...line.map(b => b.right));
    box = { left, top: box.top, width: right - left, height: box.height };
  }
  layer.querySelectorAll('.rd-here').forEach(x => x.remove());
  const mark = document.createElement('i');
  mark.className = 'rd-here';
  Object.assign(mark.style, { left: `${box.left - 7}px`, top: `${box.top - 4}px`, width: `${box.width + 14}px`, height: `${box.height + 8}px` });
  layer.appendChild(mark);
  last.spot = spot;
  setTimeout(() => mark.remove(), 5100);
  // scrolled on: the mark would point at the wrong words
  layer.addEventListener('wheel', () => mark.remove(), { once: true, passive: true });
}

export function flashPlace(layer, root) {
  if (!root) return;
  last = { layer, root };
  const spot = spotIn(root);
  if (spot) light(layer, root, spot);
}

/**
 * The book is about to get narrower or wider (Split). Call before; run what it returns after: the
 * line he was on comes to the middle of the window and lights up again. Null when there is no text.
 */
export function holdSpot(layer) {
  const root = layer.querySelector('.bk-text') || layer.querySelector('.rd-body');
  if (!root) return null;
  // a mark still showing is the place; otherwise what is in the middle now
  const spot = layer.querySelector('.rd-here') && last?.root === root && last.spot ? last.spot : spotIn(root);
  layer.querySelectorAll('.rd-here').forEach(x => x.remove());
  if (!spot) return null;
  last = { layer, root };
  const middle = () => { if (root.isConnected) layer.scrollTop += spot.r.getBoundingClientRect().top - innerHeight * 0.45; };
  return () => {
    middle();
    setTimeout(() => { if (!root.isConnected) return; middle(); light(layer, root, spot); }, 420);   // once the width has settled
  };
}
