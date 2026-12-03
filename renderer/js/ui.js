// Small shared pieces: HTML escaping, the modal sheet, the toast, and the strings file.
import { play } from './sound.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export let STR = { strings: {}, arrays: {} };
export async function loadStrings() {
  STR = await (await fetch('data/strings.json')).json();
  return STR;
}
export const t = (key, fallback = '') => STR.strings[key] ?? fallback;

// ---------- Sheet ----------
let closeCurrent = null;

/**
 * Opens a centred sheet. build(sheetEl, close) fills it. Resolves with whatever close() is
 * given; Escape or a click outside closes with undefined.
 */
export function openSheet(build, { width, bare = false } = {}) {
  if (closeCurrent) closeCurrent();
  const layer = $('#sheet-layer');
  const sheet = $('.sheet', layer);
  sheet.innerHTML = '';
  // bare = the phone's AddTaskDialog: no card at all, the words float on the blurred page.
  sheet.classList.toggle('bare', bare);
  sheet.style.width = width ? `min(${width}px, calc(100vw - 48px))` : '';
  layer.classList.add('on');
  requestAnimationFrame(() => layer.classList.add('show'));
  play('pop');
  return new Promise(resolve => {
    // Enter in a one-line field = the sheet's main button (Add, Save), unless the field handled it.
    const onKey = e => {
      if (e.key === 'Escape') return close();
      if (e.key !== 'Enter' || e.shiftKey || e.target?.tagName !== 'INPUT' || !sheet.contains(e.target) || /^(checkbox|radio|button|file)$/.test(e.target.type)) return;
      setTimeout(() => { if (!e.defaultPrevented && closeCurrent === close) sheet.querySelector('.actions .btn.solid:last-child, .actions .btn.solid')?.click(); }, 0);
    };
    const onScrim = () => close();
    function close(value) {
      if (closeCurrent !== close) return;
      closeCurrent = null;
      document.removeEventListener('keydown', onKey);
      $('.scrim', layer).removeEventListener('click', onScrim);
      layer.classList.remove('show');
      setTimeout(() => { if (!closeCurrent) layer.classList.remove('on'); }, 300);
      resolve(value);
    }
    closeCurrent = close;
    document.addEventListener('keydown', onKey);
    $('.scrim', layer).addEventListener('click', onScrim);
    build(sheet, close);
    const first = sheet.querySelector('[autofocus]');
    if (first) setTimeout(() => first.focus(), 60);
  });
}

export function confirmSheet(title, body, okLabel = 'Delete') {
  return openSheet((el, close) => {
    el.innerHTML = `<h2>${esc(title)}</h2><p class="muted" style="margin:0">${esc(body)}</p>
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">${esc(okLabel)}</button></div>`;
    el.querySelectorAll('[data-v]').forEach(b => b.onclick = () => close(b.dataset.v === '1'));
  }, { width: 440 });
}

// ---------- Toast ----------
let toastTimer = null;
export function toast(text, { ms = 2200 } = {}) {
  const el = $('#toast');
  el.textContent = text;
  el.onclick = null;
  el.classList.remove('action');
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

/** A toast you can click for as long as it is up - the phone's "Deleted · Undo". */
export function toastAction(text, onClick, ms = 5000) {
  toast(text, { ms });
  const el = $('#toast');
  void el.offsetWidth; // restart the draining line for a second UNDO in a row
  el.classList.add('action');
  // The click fades it out as frosted glass; the class goes only once it is invisible (no white flash).
  el.onclick = () => { el.onclick = null; el.classList.remove('on'); setTimeout(() => { if (!el.classList.contains('on')) el.classList.remove('action'); }, 320); onClick(); };
  setTimeout(() => { if (el.textContent === text) el.onclick = null; }, ms);
  setTimeout(() => { if (el.textContent === text && !el.classList.contains('on')) el.classList.remove('action'); }, ms + 320);
}

/** Pill tabs with a sliding white thumb (the Five's Aurelius/Daedalus/... switch). */
export function mountTabs(container, items, current, onPick, onReorder) {
  container.classList.add('tabs');
  container.innerHTML = `<div class="thumb"></div>` + items.map(([id, label]) =>
    `<button data-id="${esc(id)}" class="${id === current ? 'on' : ''}">${esc(label)}</button>`).join('');
  const thumb = container.querySelector('.thumb');
  const place = (animate) => {
    const on = container.querySelector('button.on');
    if (!on) return;
    if (!animate) thumb.style.transition = 'none';
    thumb.style.width = on.offsetWidth + 'px';
    thumb.style.transform = `translateX(${on.offsetLeft - 5}px)`;
    thumb.style.left = '5px';
    if (!animate) requestAnimationFrame(() => { thumb.style.transition = ''; });
  };
  requestAnimationFrame(() => place(false));
  container.querySelectorAll('button').forEach(b => b.onclick = () => {
    if (b.classList.contains('on')) return;
    container.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    place(true);
    play('swish');
    onPick(b.dataset.id);
  });
  if (onReorder) dragToReorder(container, {
    done: onReorder,
    // The white pill rides under the live page's name wherever it is pushed.
    onMove: (held, d) => {
      const on = container.querySelector('button.on');
      if (!on) return;
      thumb.style.transition = on === held ? 'none' : '';
      thumb.style.transform = `translateX(${on.offsetLeft - 5 + (on === held ? d : shiftOf(on))}px)`;
    },
    onDrop: () => place(false)
  });
  return { place };
}

const shiftOf = x => +(x.style.transform.match(/translateX\((-?[\d.]+)px/)?.[1] || 0);
let reorderLive = false;
/** True while a tab is being carried: hover-to-open must not fire under a drag. */
export const reordering = () => reorderLive;

/**
 * Press a pill and drag it sideways: it lifts and follows the pointer, the pills it passes slide
 * over to where they will stand, and on release the new order is handed to done(ids) (the phone's
 * hold-and-drag). Used by the Five's switch and the Tasks capsule.
 */
export function dragToReorder(container, { selector = 'button', done, onMove, onDrop }) {
  container.addEventListener('pointerdown', e => {
    const b = e.target.closest(selector);
    if (!b || !container.contains(b) || e.button !== 0) return;
    const all = [...container.querySelectorAll(selector)];
    const from = all.indexOf(b), x0 = e.clientX;
    const homes = all.map(x => x.offsetLeft + x.offsetWidth / 2);
    const step = b.offsetWidth + (parseFloat(getComputedStyle(container).columnGap) || 0);
    let to = from, live = false;
    const move = ev => {
      const dx = ev.clientX - x0;
      if (!live) {
        if (Math.abs(dx) < 6) return;
        live = reorderLive = true;
        try { b.setPointerCapture(e.pointerId); } catch (_) {}
        // The app-wide press squash (motion.js) holds its scale with fill:forwards, which beats
        // the inline transform - the carried pill stood still while the others moved.
        b.getAnimations().forEach(a => a.cancel());
        b.classList.add('lifted');
        all.forEach(x => { if (x !== b) x.style.transition = 'transform .32s cubic-bezier(.16,1,.3,1), color .3s ease'; });
      }
      const lo = all[0].offsetLeft - b.offsetLeft, hi = all.at(-1).offsetLeft + all.at(-1).offsetWidth - b.offsetLeft - b.offsetWidth;
      const d = Math.max(lo, Math.min(hi, dx));
      b.style.transform = `translateX(${d}px) scale(1.06)`;
      const c = homes[from] + d;
      let t = from;
      while (t < all.length - 1 && c > homes[t + 1]) t++;
      while (t > 0 && c < homes[t - 1]) t--;
      if (t !== to) { to = t; play('tap'); }
      all.forEach((x, i) => {
        if (x === b) return;
        const shift = to > from && i > from && i <= to ? -step : to < from && i >= to && i < from ? step : 0;
        x.style.transform = shift ? `translateX(${shift}px)` : '';
      });
      onMove?.(b, d);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      if (!live) return;
      reorderLive = false;
      // The release is not a click on the pill it ended over.
      const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
      container.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => container.removeEventListener('click', eat, { capture: true }), 0);
      all.forEach(x => { x.style.transition = 'none'; x.style.transform = ''; });
      b.classList.remove('lifted');
      if (to !== from) container.insertBefore(b, to > from ? all[to].nextSibling : all[to]);
      onDrop?.();
      requestAnimationFrame(() => all.forEach(x => { x.style.transition = ''; }));
      if (to !== from) { play('swish'); done([...container.querySelectorAll(selector)].map(x => x.dataset.id || x.dataset.filter || x.dataset.act)); }
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });
}

export function fmtDate(ms, withTime = true) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  const date = `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
  return withTime ? `${date} - ${p(d.getHours())}:${p(d.getMinutes())}` : date;
}

export const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

// ---------- Pop-up menu (right-click / ⋯) ----------
/**
 * A small menu next to `anchor` (an element, or {x, y} for a right-click). wire(menuEl, close)
 * hooks up its buttons. Esc and a click outside close it - Esc closes the menu only, not the
 * page or screen under it.
 */
export function popMenu(anchor, html, wire, { above = false } = {}) {
  document.querySelector('.d-pop')?.remove();
  const m = document.createElement('div');
  m.className = 'd-pop';
  m.innerHTML = html;
  document.body.appendChild(m);
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, top: anchor.y, bottom: anchor.y };
  m.style.left = `${Math.max(12, Math.min(innerWidth - m.offsetWidth - 12, r.left))}px`;
  m.style.top = above ? `${Math.max(12, r.top - m.offsetHeight - 8)}px` : `${Math.max(12, Math.min(innerHeight - m.offsetHeight - 12, r.bottom + 6))}px`;
  const off = e => { if (!m.contains(e.target)) close(); };
  const esc2 = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  function close() { m.remove(); removeEventListener('pointerdown', off, true); removeEventListener('keydown', esc2, true); }
  setTimeout(() => { addEventListener('pointerdown', off, true); addEventListener('keydown', esc2, true); }, 0);
  wire(m, close);
  m.animate?.([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.16,1,.3,1)' });
  return close;
}

/** The phone's WhiteBlurDialog.showList: a title and a column of choices. Resolves with the index, or -1. */
export function listSheet(title, items, { width = 460, danger = [] } = {}) {
  return openSheet((el, close) => {
    el.innerHTML = `<h2>${esc(title)}</h2><div class="list-sheet">${items.map((it, i) =>
      `<button class="set-row set-link press ${danger.includes(i) ? 'danger' : ''}" data-i="${i}"><div class="set-title">${esc(it)}</div></button>`).join('')}</div>
      <div class="actions"><button class="btn ghost" data-i="-1">Cancel</button></div>`;
    el.querySelectorAll('[data-i]').forEach(b => b.onclick = () => close(+b.dataset.i));
  }, { width }).then(v => (v === undefined ? -1 : v));
}

/** A one-field sheet (rename, set a number...). Resolves with the text, or null on cancel. */
export function promptSheet(title, { value = '', placeholder = '', ok = 'Save', type = 'text', body = '', multiline = false } = {}) {
  return openSheet((el, close) => {
    el.innerHTML = `<h2>${esc(title)}</h2>${body ? `<p class="muted" style="margin:0 0 10px">${esc(body)}</p>` : ''}
      ${multiline ? `<textarea class="field" id="ps" rows="5" placeholder="${esc(placeholder)}" autofocus>${esc(value)}</textarea>`
        : `<input class="field" id="ps" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autofocus>`}
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">${esc(ok)}</button></div>`;
    const f = el.querySelector('#ps');
    const done = () => close(f.value);
    el.querySelector('[data-v="0"]').onclick = () => close(null);
    el.querySelector('[data-v="1"]').onclick = done;
    // Enter saves - in the long fields too (Edit Message, captions...); Shift+Enter is a new line there.
    f.onkeydown = e => { if (e.key === 'Enter' && !(multiline && e.shiftKey) && !e.isComposing) { e.preventDefault(); done(); } };
    setTimeout(() => { f.focus(); f.select?.(); }, 80);
  }, { width: 480 }).then(v => (v === undefined ? null : v));
}

/** The bottom bar's habit on any row of tabs: resting the pointer on one for a beat clicks it.
 *  Off with Settings' prefs.navHover = false, like the bar. */
export function hoverOpen(buttons, isOn = b => b.classList.contains('on')) {
  buttons.forEach(b => {
    let dwell = 0;
    b.addEventListener('pointerenter', () => {
      if (window.__navHoverOff?.() || isOn(b)) return;
      clearTimeout(dwell);
      dwell = setTimeout(() => { if (b.isConnected && !isOn(b)) b.click(); }, 170);
    });
    b.addEventListener('pointerleave', () => clearTimeout(dwell));
  });
}

/** A time box that writes itself: 2300 -> 23:00, 9 -> 09:.., and jumps to [next] when whole. */
export function hmBox(inp, next) {
  inp.addEventListener('focus', () => inp.select());
  inp.addEventListener('input', () => {
    let v = inp.value.replace(/\D/g, '').slice(0, 4);
    if (v.length === 1 && +v > 2) v = '0' + v;
    if (v.length >= 3 && +v.slice(2, 3) > 5) v = v.slice(0, 2);
    if (v.length >= 2 && +v.slice(0, 2) > 23) v = '23' + v.slice(2);
    inp.value = v.length > 2 ? `${v.slice(0, 2)}:${v.slice(2)}` : v;
    if (v.length === 4) next?.focus();
  });
}
