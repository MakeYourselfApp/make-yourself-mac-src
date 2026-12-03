// The phone's two pickers, as they look in its Add Task form (TasksFragment.showTaskTimePicker /
// showTaskDatePicker on a WhiteBlurDialog panel): a round clock dial under a big HH:MM, and a
// month calendar under "Sun, Oct 4". Both sit ABOVE whatever opened them (a sheet stays open
// underneath) and resolve with the choice, or undefined when dismissed.
import { esc } from './ui.js';
import { play } from './sound.js';
import { pad, startOfDay } from './logic.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function layer(build) {
  return new Promise(resolve => {
    const root = document.createElement('div');
    root.className = 'pk-layer';
    root.innerHTML = '<div class="pk-scrim"></div><div class="pk-panel"></div>';
    document.body.appendChild(root);
    const panel = root.querySelector('.pk-panel');
    let closed = false;
    const close = v => {
      if (closed) return;
      closed = true;
      removeEventListener('keydown', key, true);
      root.classList.remove('show');
      setTimeout(() => root.remove(), 220);
      resolve(v);
    };
    // Esc closes the picker only - not the form under it.
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    addEventListener('keydown', key, true);
    root.querySelector('.pk-scrim').onclick = () => close();
    build(panel, close);
    requestAnimationFrame(() => root.classList.add('show'));
    play('pop');
  });
}

/**
 * The clock. minuteOfDay: the time it opens on (null = 09:00, the phone's first sensible hour).
 * Resolves { minute: n } for OK, { minute: null } for NO REMINDER, undefined for Cancel.
 */
export function pickTime(minuteOfDay = null) {
  let h = minuteOfDay == null ? 9 : Math.floor(minuteOfDay / 60), m = minuteOfDay == null ? 0 : minuteOfDay % 60;
  let mode = 'h';
  return layer((el, close) => {
    const R = 150, OUT = 122, IN = 80;   // dial radius, the two rings of numbers
    const at = (i, n, r) => { const a = (i / n) * 2 * Math.PI - Math.PI / 2; return [R + Math.cos(a) * r, R + Math.sin(a) * r]; };
    const draw = () => {
      let nums = '';
      let hx, hy, label;
      if (mode === 'h') {
        for (let i = 1; i <= 12; i++) { const [x, y] = at(i, 12, OUT); nums += `<text x="${x}" y="${y}" class="o ${h === i ? 'sel' : ''}">${i}</text>`; }
        for (let i = 0; i < 12; i++) { const v = i === 0 ? 0 : i + 12; const [x, y] = at(i, 12, IN); nums += `<text x="${x}" y="${y}" class="i ${h === v ? 'sel' : ''}">${v === 0 ? '00' : v}</text>`; }
        const inner = h === 0 || h > 12;
        [hx, hy] = at(h % 12, 12, inner ? IN : OUT);
        label = h === 0 ? '00' : h;
      } else {
        for (let i = 0; i < 12; i++) { const [x, y] = at(i, 12, OUT); nums += `<text x="${x}" y="${y}" class="o ${m === i * 5 ? 'sel' : ''}">${pad(i * 5)}</text>`; }
        [hx, hy] = at(m, 60, OUT);
        label = m % 5 === 0 ? pad(m) : '';
      }
      el.innerHTML = `<div class="pk-time"><button class="${mode === 'h' ? 'on' : ''}" data-mode="h">${pad(h)}</button><span>:</span><button class="${mode === 'm' ? 'on' : ''}" data-mode="m">${pad(m)}</button></div>
        <svg class="pk-dial" viewBox="0 0 ${R * 2} ${R * 2}">
          <circle cx="${R}" cy="${R}" r="${R - 1}" class="rim"/>
          <line x1="${R}" y1="${R}" x2="${hx}" y2="${hy}" class="hand"/>
          <circle cx="${R}" cy="${R}" r="4" class="hub"/>
          <circle cx="${hx}" cy="${hy}" r="${mode === 'h' && (h === 0 || h > 12) ? 20 : 26}" class="knob"/>
          ${label === '' ? `<circle cx="${hx}" cy="${hy}" r="3" class="tick"/>` : ''}
          ${nums}
        </svg>
        <div class="pk-actions"><button data-v="none">NO REMINDER</button><button data-v="cancel">Cancel</button><button data-v="ok">OK</button></div>`;
      el.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { mode = b.dataset.mode; draw(); });
      el.querySelector('[data-v="none"]').onclick = () => close({ minute: null });
      el.querySelector('[data-v="cancel"]').onclick = () => close();
      el.querySelector('[data-v="ok"]').onclick = () => close({ minute: h * 60 + m });
      const dial = el.querySelector('.pk-dial');
      const set = e => {
        const r = dial.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width * R * 2 - R, y = (e.clientY - r.top) / r.height * R * 2 - R;
        const turn = (Math.atan2(y, x) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI) / (2 * Math.PI);
        if (mode === 'h') {
          const i = Math.round(turn * 12) % 12;
          h = Math.hypot(x, y) < (OUT + IN) / 2 ? (i === 0 ? 0 : i + 12) : (i === 0 ? 12 : i);
        } else m = Math.round(turn * 60) % 60;
      };
      dial.onpointerdown = e => {
        dial.setPointerCapture(e.pointerId);
        set(e); draw();
        // draw() replaced the dial; the gesture goes on over the new one.
        const move = ev => { set2(ev); };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (mode === 'h') { mode = 'm'; draw(); } play('tap'); };
        addEventListener('pointermove', move); addEventListener('pointerup', up);
      };
    };
    const set2 = e => {
      const dial = el.querySelector('.pk-dial');
      const r = dial.getBoundingClientRect();
      const R2 = 150, x = (e.clientX - r.left) / r.width * R2 * 2 - R2, y = (e.clientY - r.top) / r.height * R2 * 2 - R2;
      const turn = (Math.atan2(y, x) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI) / (2 * Math.PI);
      if (mode === 'h') { const i = Math.round(turn * 12) % 12; h = Math.hypot(x, y) < 101 ? (i === 0 ? 0 : i + 12) : (i === 0 ? 12 : i); }
      else m = Math.round(turn * 60) % 60;
      draw();
    };
    el.classList.add('pk-clock');
    draw();
  });
}

/** The calendar. Resolves the chosen day (a Date at 00:00), or undefined. Days before today are not offered. */
export function pickDate(current = new Date()) {
  let sel = new Date(startOfDay(current));
  let view = new Date(sel.getFullYear(), sel.getMonth(), 1);
  const today = startOfDay();
  return layer((el, close) => {
    el.classList.add('pk-cal');
    const draw = () => {
      const first = view.getDay(), days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
      let cells = '';
      for (let i = 0; i < first; i++) cells += '<i></i>';
      for (let d = 1; d <= days; d++) {
        const t = new Date(view.getFullYear(), view.getMonth(), d).getTime();
        cells += `<button class="${t === sel.getTime() ? 'sel' : ''}" data-t="${t}" ${t < today ? 'disabled' : ''}>${d}</button>`;
      }
      el.innerHTML = `<div class="pk-year">${sel.getFullYear()}</div>
        <div class="pk-day">${esc(DOW[sel.getDay()])}, ${esc(MONTHS[sel.getMonth()].slice(0, 3))} ${sel.getDate()}</div>
        <div class="pk-month"><button data-go="-1" aria-label="Previous month">‹</button><b>${esc(MONTHS[view.getMonth()])} ${view.getFullYear()}</b><button data-go="1" aria-label="Next month">›</button></div>
        <div class="pk-grid">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(l => `<em>${l}</em>`).join('')}${cells}</div>
        <div class="pk-actions"><button data-v="cancel">Cancel</button><button data-v="ok">OK</button></div>`;
      el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { view = new Date(view.getFullYear(), view.getMonth() + +b.dataset.go, 1); draw(); });
      el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { sel = new Date(+b.dataset.t); play('tap'); draw(); });
      el.querySelector('[data-v="cancel"]').onclick = () => close();
      el.querySelector('[data-v="ok"]').onclick = () => close(sel);
    };
    draw();
  });
}
