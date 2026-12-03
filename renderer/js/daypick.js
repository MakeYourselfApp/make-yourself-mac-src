// Pick a day - the phone's SportDayPicker. A month grid with a solid dot under days that have one
// kind of entry and a ring under days with the other (Spartan: training / food, Midas: spending /
// income), a legend saying which is which, and quick chips (Today, Yesterday, Last training).
// Resolves with the picked day (noon, ms) or null.
import { esc, openSheet } from './ui.js';
import { play } from './sound.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const sod = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const noon = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime(); };

/**
 * marks: Map<startOfDayMs, bits> - bit 1 = solid dot, bit 2 = ring.
 * quick: [[label, ms], ...]
 */
export function pickDay({ selected = Date.now(), marks = new Map(), legend = null, allowFuture = false, quick = [], title = 'Pick a day' } = {}) {
  let view = new Date(sod(selected)); view.setDate(1);
  const today = sod(Date.now());
  return openSheet((sheet, close) => {
    // Drawn into a box of its own: the sheet element is shared by every sheet, and a wheel
    // listener left on it would turn months in the next sheet too.
    sheet.innerHTML = '<div class="dpk"></div>';
    const el = sheet.firstElementChild;
    const draw = () => {
      const y = view.getFullYear(), m = view.getMonth();
      const first = (new Date(y, m, 1).getDay() + 6) % 7;          // Monday first
      const days = new Date(y, m + 1, 0).getDate();
      const cells = [];
      for (let i = 0; i < first; i++) cells.push('<span></span>');
      for (let d = 1; d <= days; d++) {
        const ms = new Date(y, m, d).getTime();
        const bits = marks.get(ms) || 0;
        const future = !allowFuture && ms > today;
        cells.push(`<button class="dp-day ${ms === sod(selected) ? 'on' : ''} ${ms === today ? 'today' : ''}" data-d="${ms}" ${future ? 'disabled' : ''}>${d}<i>${bits & 1 ? '<b class="dot"></b>' : ''}${bits & 2 ? '<b class="ring"></b>' : ''}</i></button>`);
      }
      const nextDisabled = !allowFuture && new Date(y, m + 1, 1).getTime() > today;
      el.innerHTML = `<h2>${esc(title)}</h2>
        <div class="dpk-head"><button class="btn ghost" data-mv="-1">‹</button><b>${MONTHS[m]} ${y}</b><button class="btn ghost" data-mv="1" ${nextDisabled ? 'disabled' : ''}>›</button></div>
        <div class="dpk-dow">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => `<span>${x}</span>`).join('')}</div>
        <div class="dpk-grid">${cells.join('')}</div>
        ${legend ? `<div class="small muted dpk-legend">${esc(legend)}</div>` : ''}
        <div class="actions" style="justify-content:flex-start;flex-wrap:wrap">${quick.map(([l, ms], i) => `<button class="chip" data-q="${i}">${esc(l)}</button>`).join('')}<span style="flex:1"></span><button class="btn ghost" data-x>Cancel</button></div>`;
      el.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => { view = new Date(y, m + (+b.dataset.mv), 1); play('tap'); draw(); });
      el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => close(noon(+b.dataset.d)));
      el.querySelectorAll('[data-q]').forEach(b => b.onclick = () => close(noon(quick[+b.dataset.q][1])));
      el.querySelector('[data-x]').onclick = () => close(null);
    };
    draw();
    // A sideways sweep or the wheel over the grid turns the month.
    let lock = 0;
    el.addEventListener('wheel', e => {
      if (Math.abs(e.deltaX) < 30 && Math.abs(e.deltaY) < 30) return;
      if (performance.now() < lock) return;
      lock = performance.now() + 450;
      const dir = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? Math.sign(-e.deltaX) : Math.sign(e.deltaY);
      const next = new Date(view.getFullYear(), view.getMonth() + dir, 1);
      if (!allowFuture && next.getTime() > today) return;
      view = next; draw();
    }, { passive: true });
  }, { width: 460 }).then(v => (v === undefined ? null : v));
}
