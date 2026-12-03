// The phone's MediaViewerActivity: a photo or clip opened full-window, with ← / → (or the arrow
// keys, or a sideways touchpad sweep) through the others. Opened from a message that carries
// several, it starts on that message's own set; "All media" widens it to every picture and clip
// in the chat, like the phone's scope button.
import { esc } from './ui.js';
import { openScreen } from './screen.js';
import { play } from './sound.js';
import { getState } from './store.js';

/**
 * items: [{ uri, mime, title? }], start: index into items.
 * all: optional wider list (every media of the chat) for the scope toggle.
 */
export function openViewer(items, start = 0, { all = null, back = null } = {}) {
  if (!items.length) return;
  let list = items, i = Math.max(0, Math.min(items.length - 1, start)), scope = 'group';
  openScreen((el, close) => {
    el.classList.add('viewer');
    // Anywhere on the black leaves - only the picture itself and the buttons do not.
    el.parentElement.addEventListener('click', e => { if (!e.target.closest('img, video, button')) close(); });
    el.innerHTML = `
      <div class="vw-stage"></div>
      <button class="vw-nav prev" aria-label="Previous">‹</button>
      <button class="vw-nav next" aria-label="Next">›</button>
      <div class="vw-top"><span class="vw-count"></span>${all && all.length > items.length ? '<button class="chip vw-scope press">All media</button>' : ''}</div>
      <div class="vw-title"></div>`;
    const stage = el.querySelector('.vw-stage');
    const draw = (dir = 0) => {
      const it = list[i];
      const video = (it.mime || '').startsWith('video/');
      // A video note stays a circle when it is made big (round: true), with the same ring as on the page.
      stage.innerHTML = video && it.round
        ? `<div class="vw-round${it.flip ? ' flip' : ''}"><video src="${esc(it.uri)}" autoplay playsinline data-sound="1"></video><i class="bvnote-ring"></i><i class="bvnote-play"></i></div>`
        : video
          ? `<video src="${esc(it.uri)}" controls autoplay playsinline data-sound="1"></video>`
          : `<img src="${esc(it.uri)}" alt="">`;
      const m = stage.firstElementChild;
      if (it.round) {
        const v = m.querySelector('video'), ring = m.querySelector('.bvnote-ring');
        let raf = 0;
        const tick = () => { ring.style.setProperty('--p', v.duration ? v.currentTime / v.duration : 0); if (!v.paused) raf = requestAnimationFrame(tick); };
        v.onplay = () => { m.classList.add('playing'); cancelAnimationFrame(raf); tick(); };
        v.onpause = () => { m.classList.remove('playing'); cancelAnimationFrame(raf); };
        v.onended = () => { m.classList.remove('playing'); ring.style.setProperty('--p', 1); };
        m.onclick = e => { e.stopPropagation(); if (v.paused) { if (v.ended) v.currentTime = 0; v.play().catch(() => {}); } else v.pause(); };
        m.animate([{ transform: 'scale(.55)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
      if (dir) m.animate([{ opacity: 0, transform: `translateX(${dir * 60}px)` }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.16,1,.3,1)' });
      el.querySelector('.vw-count').textContent = list.length > 1 ? `${i + 1} / ${list.length}` : '';
      el.querySelector('.vw-title').textContent = it.title || '';
      el.querySelector('.prev').hidden = i === 0;
      el.querySelector('.next').hidden = i === list.length - 1;
    };
    const step = d => { const j = i + d; if (j < 0 || j >= list.length) return; i = j; play('swish'); draw(d); };
    el.querySelector('.prev').onclick = () => step(-1);
    el.querySelector('.next').onclick = () => step(1);
    const scopeBtn = el.querySelector('.vw-scope');
    if (scopeBtn) scopeBtn.onclick = () => {
      const cur = list[i];
      scope = scope === 'group' ? 'all' : 'group';
      list = scope === 'all' ? all : items;
      i = Math.max(0, list.findIndex(x => x.uri === cur.uri));
      scopeBtn.textContent = scope === 'all' ? 'This message' : 'All media';
      draw();
    };
    const onKey = e => {
      if (!el.isConnected) return removeEventListener('keydown', onKey, true);
      if (e.key === 'ArrowRight') { e.stopPropagation(); step(1); }
      if (e.key === 'ArrowLeft') { e.stopPropagation(); step(-1); }
    };
    addEventListener('keydown', onKey, true);
    // A sideways sweep on the touchpad walks the pictures, the fingers carrying them.
    let acc = 0, last = 0;
    el.addEventListener('wheel', e => {
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
      const now = performance.now();
      if (now - last > 300) acc = 0;
      last = now;
      acc += getState().prefs.swipeClassic ? e.deltaX : -e.deltaX; // same direction as the page sweep (app.js fingerDx)
      if (Math.abs(acc) > 140) { step(acc > 0 ? 1 : -1); acc = 0; last = now + 400; }
    }, { passive: true });
    // The mouse wheel walks them too (down = next), and so does a sideways drag, like a finger.
    let wheelAt = 0;
    el.addEventListener('wheel', e => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || e.target.closest('video[controls]')) return;
      const now = performance.now();
      if (now - wheelAt < 260) return;
      wheelAt = now;
      step(e.deltaY > 0 ? 1 : -1);
    }, { passive: true });
    let down = null, dragged = false;
    el.addEventListener('pointerdown', e => { if (e.button === 0 && !e.target.closest('button, video[controls]')) { down = e.clientX; dragged = false; } });
    el.addEventListener('pointerup', e => {
      if (down === null) return;
      const dx = e.clientX - down; down = null;
      if (Math.abs(dx) > 50) { dragged = true; step(dx < 0 ? 1 : -1); }
    });
    // a drag is not a click on the black (which would close the viewer)
    el.parentElement.addEventListener('click', e => { if (dragged) { e.stopImmediatePropagation(); dragged = false; } }, true);
    el.addEventListener('dragstart', e => e.preventDefault());
    draw();
  }, { onClose: () => {}, back: back || undefined, stack: true });
}
