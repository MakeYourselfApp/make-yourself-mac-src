// A full-window page over the app - the laptop's version of the phone opening an Activity
// (Your History, Statistics Focus page, Accountability Mirror). Escape, the ← button or a click
// on the title closes it, like tapping the title on the phone. Sheets still open above it.
import { play } from './sound.js';
import { guardMedia } from './mediaguard.js';

let current = null;

/** build(el, close) fills the page; onClose runs when it goes. Returns close().
 *  back() runs after the USER leaves (Esc, ←, title) - not when another screen replaces this one -
 *  so a screen opened from another can return to it, like Back on the phone. */
export function openScreen(build, { onClose, back, stack = false } = {}) {
  // stack: opened ON the screen that is up (a photo or clip out of a page) - leaving it goes back
  // to that screen as it was, instead of closing both.
  const under = stack ? current : null;
  if (current && !stack) current();
  const layer = document.createElement('section');
  layer.className = 'screen';
  layer.innerHTML = `<button class="screen-back" aria-label="Back">←</button><div class="screen-inner"></div>`;
  document.body.appendChild(layer);
  document.getElementById('pager').inert = true;
  requestAnimationFrame(() => { layer.classList.add('show'); guardMedia(); });
  play('pop');

  const onKey = e => {
    if (e.key !== 'Escape' || layer.classList.contains('parked') || document.getElementById('sheet-layer').classList.contains('on') || e.target.closest?.('[data-own-esc]')) return;
    leave();
  };
  const leave = () => { if (current !== close) return; close(); back?.(); };
  function close() {
    if (current !== close) return;
    current = under && under.alive() ? under : null;
    document.removeEventListener('keydown', onKey, true);
    if (!current) document.getElementById('pager').inert = false;
    layer.classList.remove('show');
    guardMedia();
    setTimeout(() => layer.remove(), 380);
    onClose?.();
  }
  close.alive = () => layer.isConnected && layer.classList.contains('show');
  current = close;
  document.addEventListener('keydown', onKey, true);
  layer.querySelector('.screen-back').onclick = leave;
  build(layer.querySelector('.screen-inner'), back ? leave : close);
  layer.querySelector('[data-close-title]')?.addEventListener('click', leave);
  return close;
}

export const screenOpen = () => !!current;

/** An open Daedalus page waits, hidden, while another tab of the app is looked at. */
export function parkPage(away) {
  const layer = document.querySelector('.screen.idea-screen.show');
  if (!layer || layer.classList.contains('parked') === away) return;
  layer.classList.toggle('parked', away);
  document.getElementById('pager').inert = !away;
  layer.dispatchEvent(new CustomEvent('park', { detail: away }));
}
