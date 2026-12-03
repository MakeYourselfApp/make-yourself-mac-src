// The website's cursor, brought into the app: a ring that trails the mouse and swells over
// anything clickable, buttons that lean toward the pointer (magnetic), and a soft light that
// follows the mouse across cards. Off with Settings > Behavior > Cursor effects.

let on = false;
let ring = null;
let dot = null;
let raf = 0;
const pos = { x: -100, y: -100 }, cur = { x: -100, y: -100 };
const HOT = 'button, a, .press, [data-press], input[type="checkbox"], label.press';
const MAGNETIC = '.btn, .chip, .textbtn, .add-plus, .add-plus-top, .focus-btn, .j-send, .j-plus, .d-new, .tabs button, #nav button';
let magnet = null;
let lit = null;   // the card the light is on right now

// The light goes out the moment the pointer is off the card - otherwise it stays as a half circle at the edge it left by.
function unlight() {
  if (!lit) return;
  lit.style.removeProperty('--mx');
  lit.style.removeProperty('--my');
  lit = null;
}

// One pass of work per screen frame, and none once the ring has caught up (2026-10-23: the loop
// ran 60 times a second forever, and the reads in move() forced a layout per mouse event).
let pending = null;
function loop() {
  raf = 0;
  if (!ring) return;
  if (pending) { const e = pending; pending = null; apply(e); }
  cur.x += (pos.x - cur.x) * 0.2;
  cur.y += (pos.y - cur.y) * 0.2;
  ring.style.transform = `translate(${cur.x}px, ${cur.y}px)`;
  dot.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
  if (Math.abs(pos.x - cur.x) + Math.abs(pos.y - cur.y) > 0.3) raf = requestAnimationFrame(loop);
}

function move(e) {
  pos.x = e.clientX; pos.y = e.clientY;
  pending = e;
  if (on && !raf) raf = requestAnimationFrame(loop);
}

function apply(e) {
  ring.classList.add('seen');
  dot.classList.add('seen');
  const card = e.target.closest?.('.card') || null;
  if (card !== lit) { unlight(); lit = card; }
  if (card) {
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  }
  const m = e.target.closest?.(MAGNETIC);
  if (m !== magnet) { release(); magnet = m; }
  if (magnet && !magnet.closest('.sheet') && !magnet.disabled) {
    const r = magnet.getBoundingClientRect();
    const k = magnet.matches('#nav button, .tabs button') ? 0.12 : 0.28;
    magnet.style.translate = `${(e.clientX - r.left - r.width / 2) * k}px ${(e.clientY - r.top - r.height / 2) * k}px`;
  }
}

function release() {
  if (!magnet) return;
  const el = magnet;
  el.style.transition = (el.style.transition ? el.style.transition + ',' : '') + 'translate .7s cubic-bezier(.3, 1.6, .4, 1)';
  el.style.translate = '0px 0px';
  setTimeout(() => { el.style.translate = ''; el.style.transition = el.style.transition.replace(/,?translate [^,]*$/, ''); }, 720);
}

function over(e) {
  const text = e.target.closest?.('input, textarea, [contenteditable="true"]');
  const hot = !text && e.target.closest?.(HOT);
  ring.classList.toggle('hot', !!hot);
  ring.classList.toggle('text', !!text);
  dot.classList.toggle('hot', !!hot);
}

function leave() { ring.classList.remove('seen'); dot.classList.remove('seen'); release(); magnet = null; unlight(); }
// A click: the sight tightens on the point, then a ring bursts out from exactly where you clicked.
function down(e) {
  ring.classList.remove('shot');
  ring.classList.add('down');
  const wave = document.createElement('div');
  wave.className = 'cursor-wave';
  wave.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
  document.body.appendChild(wave);
  wave.addEventListener('animationend', () => wave.remove(), { once: true });
  setTimeout(() => wave.remove(), 900);
}
function up() {
  ring.classList.remove('down');
  void ring.offsetWidth; // restart the recoil even on a fast double click
  ring.classList.add('shot');
}

export function setCursorEffects(enable) {
  if (enable === on) return;
  on = enable;
  document.documentElement.classList.toggle('cursor-fx', on);
  if (on) {
    ring = document.createElement('div');
    ring.className = 'cursor-ring';
    // The website's sight: a ring with four ticks pointing at the centre dot.
    ring.innerHTML = '<i class="t n"></i><i class="t e"></i><i class="t s"></i><i class="t w"></i>';
    ring.addEventListener('animationend', () => ring?.classList.remove('shot'));
    document.body.appendChild(ring);
    dot = document.createElement('div');
    dot.className = 'cursor-dot';
    document.body.appendChild(dot);
    addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerover', over, { passive: true });
    document.addEventListener('pointerleave', leave);
    addEventListener('pointerdown', down);
    addEventListener('pointerup', up);
    raf = requestAnimationFrame(loop);
  } else {
    cancelAnimationFrame(raf); raf = 0; pending = null;
    removeEventListener('pointermove', move);
    document.removeEventListener('pointerover', over);
    document.removeEventListener('pointerleave', leave);
    removeEventListener('pointerdown', down);
    removeEventListener('pointerup', up);
    release(); magnet = null; unlight();
    ring?.remove(); ring = null;
    dot?.remove(); dot = null;
  }
}
