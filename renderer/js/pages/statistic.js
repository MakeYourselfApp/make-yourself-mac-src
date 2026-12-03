import { getState, update } from '../store.js';
import { esc } from '../ui.js';
import { fitChart, radarChart } from '../chart.js';
import { proLook, nextRange, allowedRange } from '../pro.js';
import { statsFor, percentages, streakStats, focusTotals, fmtHMS, pad, makeDayInfo, addDays } from '../logic.js';
import { play } from '../sound.js';
import { openFocusStats } from './focusstats.js';
import { openLife, lifeStrip } from '../life.js';


const RANGES = [['day', '1 Day', 'TODAY', 'yesterday'], ['week', '1 Week', 'THIS WEEK', 'last week'],
  ['month', '1 Month', 'THIS MONTH', 'last month'], ['year', '1 Year', 'THIS YEAR', 'last year']];

let clock = null;
let lastOpenFocus = null;

function delta(now, before, word) {
  const d = Math.round(now - before);
  if (d === 0) return `= level with ${word}`;
  return `${d > 0 ? '▲ +' : '▼ '}${d}pt vs ${word}`;
}

export default {
  id: 'statistic',
  label: 'Statistic',
  // The phone opens Focus statistics from a tap on the Statistic title. Here the title does the
  // same, and so does clicking the Statistic tab again while you are already on it.
  reselect() { openFocusStats({ openFocus: lastOpenFocus }); },
  render(el, { openFocus }) {
    lastOpenFocus = openFocus;
    // Two looks, two pages - as on the phone (ReportsFragment.applyLookToStats): Default is the
    // radar figure over plain rows of figures; Pro is the two-line chart over the tile panel.
    if (!proLook()) return renderDefault(el, openFocus);
    const s = getState();
    const range = allowedRange(RANGES, s.prefs.statRange, RANGES[0]);
    const now = statsFor(s, range[0]);
    const before = statsFor(s, range[0], true);
    const st = streakStats(s);
    const focus = focusTotals(s);
    const info = makeDayInfo(s);
    const todayPct = info(new Date()).percentage;
    const yPct = info(addDays(new Date(), -1)).percentage;

    let hero, chartOpts = null;
    if (range[0] === 'day') {
      hero = `<div class="stat-bars">
          <div class="sb"><div class="row-between"><span class="eyebrow">TODAY</span><span class="eyebrow">${Math.round(todayPct)}%</span></div>
            <div class="bar-track big"><i style="--w:${Math.min(100, todayPct)}%"></i></div></div>
          <div class="sb"><div class="row-between"><span class="eyebrow">YESTERDAY</span><span class="eyebrow">${Math.round(yPct)}%</span></div>
            <div class="bar-track big dim"><i style="--w:${Math.min(100, yPct)}%"></i></div></div>
          <div class="muted small">${esc(delta(todayPct, yPct, 'yesterday').replace('= l', 'L'))}</div>
        </div>`;
    } else {
      const vals = percentages(s, range[0]);
      const prev = percentages(s, range[0], true);
      const today = new Date();
      const lbl = d => range[0] === 'week' ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'][d.getDay()] : range[0] === 'month' ? String(d.getDate()) : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
      chartOpts = {
        values: vals.map(d => ({ label: lbl(d.date), pct: d.percentage, future: d.date > today, today: d.date.toDateString() === today.toDateString() })),
        previous: prev.map(d => d.percentage),
        legend: [range[2], range[3].toUpperCase()], dots: range[0] !== 'year'
      };
      hero = `<div class="chart-box" data-own-x></div>`;
    }

    const tile = (label, value, sub, extra = '') => `<div class="card stat-tile" data-rise>
        <div class="eyebrow">${label}</div><div class="stat-num" ${/^[\d,]+[%x]?$/.test(value) ? `data-count="${esc(value)}"` : ''}>${esc(value)}</div>
        <div class="stat-sub">${esc(sub)}</div>${extra}</div>`;
    const bar = (w) => `<div class="bar-track"><i style="--w:${Math.max(0, Math.min(100, w))}%"></i></div>`;
    const mult = now.timesBetter.toFixed(2).replace('.', ',') + 'x';
    const total = now.completed + now.missed;

    el.innerHTML = `
      <div class="stat">
        <div class="stat-head" data-rise>
          <h1 class="page-title stat-title" data-act="focus-title" title="Open your focus statistics">Statistic</h1>
          <button class="chip on range-pill" data-act="range">${range[1]}</button>
        </div>
        ${lifeStrip(s)}
        <div class="stat-grid">
          <div class="stat-left">
            <div class="card pad stat-hero" data-rise>${hero}</div>
            <div class="eyebrow section" data-rise>TIME INVESTED</div>
            <button class="card invest press" data-act="focus" data-rise>
              <div class="eyebrow">FOCUS MODE</div>
              <div class="invest-clock" id="invest-clock">${fmtHMS(focus.all, ' : ')}</div>
              <div class="stat-sub">Hours you invest in yourself. <span class="ink">Open your focus statistics →<span class="pro-lock">PRO</span></span></div>
            </button>
          </div>
          <div class="stat-right">
            <div class="eyebrow section">PERFORMANCE · ${range[2]}</div>
            <div class="tiles">
              ${tile('AVG COMPLETED', Math.round(now.average) + '%', delta(now.average, before.average, range[3]), bar(now.average))}
              ${tile('101% DAYS', String(now.days101), `of ${now.daysCounted} day${now.daysCounted === 1 ? '' : 's'}`, bar(now.daysCounted ? now.days101 / now.daysCounted * 100 : 0))}
              ${tile('TASKS DONE', String(now.completed), `${now.missed} missed`, bar(total ? now.completed / total * 100 : 0))}
              ${tile('COMPOUNDED', mult, `1% from ${now.days101} full days`)}
            </div>
            <div class="eyebrow section">CONSISTENCY</div>
            <div class="tiles">
              ${tile('CURRENT STREAK', String(st.current), 'days', `<div class="dots">${st.dots.map(d => `<i class="${d ? 'on' : ''}"></i>`).join('')}</div>`)}
              ${tile('BEST STREAK', String(st.best), st.current >= st.best && st.best > 0 ? 'at your best' : `${Math.max(0, st.best - st.current)} to beat it`)}
              ${tile('LAST BREAK', st.lastBreak || '—', 'last day under 100%')}
              ${tile('FOCUS TODAY', `${Math.floor(focus.today / 36e5)}h ${Math.floor(focus.today / 6e4) % 60}m`, 'today, all sessions')}
            </div>
          </div>
        </div>
      </div>`;

    if (chartOpts) { fitChart(el.querySelector('.chart-box'), chartOpts); el.querySelector('.stat-hero').classList.add('draw'); }
    el.querySelector('[data-act="range"]').onclick = () => {
      const next = nextRange(RANGES, RANGES.indexOf(range));
      update(x => { x.prefs.statRange = next[0]; });
      play('swish');
    };
    el.querySelector('[data-act="focus"]').onclick = () => openFocusStats({ openFocus });
    el.querySelector('[data-act="focus-title"]').onclick = () => openFocusStats({ openFocus });
  el.querySelector('[data-act="life"]').onclick = openLife;

    clearInterval(clock);
    clock = setInterval(() => {
      const c = el.querySelector('#invest-clock');
      if (!c || !el.isConnected) return clearInterval(clock);
      c.textContent = fmtHMS(focusTotals(getState()).all, ' : ');
    }, 1000);
  }
};

// ---------- Default look ----------
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** The range as radar corners: a day per corner, or for a year one corner per month (its average). */
function radarValues(s, range) {
  const today = new Date();
  const days = percentages(s, range);
  if (range === 'week') return days.map(d => ({ label: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.date.getDay()], pct: d.percentage, future: d.date > today, today: d.date.toDateString() === today.toDateString() }));
  if (range === 'month') return days.map(d => ({ label: String(d.date.getDate()), pct: d.percentage, future: d.date > today, today: d.date.toDateString() === today.toDateString() }));
  return MON.map((label, m) => {
    const lived = days.filter(d => d.date.getMonth() === m && d.date <= today);
    return { label, pct: lived.length ? lived.reduce((a, d) => a + d.percentage, 0) / lived.length : 0, future: !lived.length };
  });
}

function renderDefault(el, openFocus) {
  const s = getState();
  const range = allowedRange(RANGES, s.prefs.statRange, RANGES[0]);
  const now = statsFor(s, range[0]);
  const st = streakStats(s);
  const focus = focusTotals(s);
  const info = makeDayInfo(s);
  const todayPct = info(new Date()).percentage;
  const yPct = info(addDays(new Date(), -1)).percentage;
  const hero = range[0] === 'day'
    ? `<div class="stat-bars">
        <div class="sb"><div class="row-between"><span class="eyebrow">TODAY</span><span class="eyebrow">${Math.round(todayPct)}%</span></div>
          <div class="bar-track big"><i style="--w:${Math.min(100, todayPct)}%"></i></div></div>
        <div class="sb"><div class="row-between"><span class="eyebrow">YESTERDAY</span><span class="eyebrow">${Math.round(yPct)}%</span></div>
          <div class="bar-track big dim"><i style="--w:${Math.min(100, yPct)}%"></i></div></div>
      </div>`
    : radarChart({ values: radarValues(s, range[0]), caption: { day: 'TODAY', week: 'WEEK AVG', month: 'MONTH AVG' }[range[0]] || '' });
  const cell = (value, label, sub = '') => `<div><b ${value.length > 7 ? 'class="long" ' : ''}${/^[d,]+[%x]?$/.test(value) ? `data-count="${esc(value)}"` : ''}>${esc(value)}</b><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;

  el.innerHTML = `
    <div class="stat stat-default">
      <div class="stat-head" data-rise>
        <h1 class="page-title stat-title" data-act="focus-title" title="Open your focus statistics">Statistic</h1>
        <button class="chip on range-pill" data-act="range">${range[1]}</button>
      </div>
      <div class="stat-grid">
        <div class="stat-left">
          <div class="card radar-card draw" data-rise>
            <div class="row-between"><span class="eyebrow">SUCCESS · ${range[2]}</span><span class="eyebrow">${Math.round(now.average)}%</span></div>
            ${hero}
          </div>
        </div>
        <div class="stat-right drows" data-rise>
          <div class="drow">${cell(String(now.days101), '101% days')}${cell(now.timesBetter.toFixed(2).replace('.', ',') + 'x', 'Better than yourself')}${cell(Math.round(now.average) + '%', 'Avg. completed')}</div>
          <div class="drow">${cell(String(now.missed), 'Missed task')}${cell(String(now.completed), 'Complete task')}</div>
          <button class="dhours press" data-act="focus"><b id="invest-clock">${fmtHMS(focus.all, ' : ')}</b><span>Hours you invest in yourself. →<span class="pro-lock">PRO</span></span></button>
          <div class="drow">${cell(String(st.current), 'Current Streak', 'days')}${cell(String(st.best), 'Beast Streak', 'days')}${cell(st.lastBreak || '—', 'Last Break')}</div>
        </div>
      </div>
      ${lifeStrip(s)}
    </div>`;

  el.querySelector('[data-act="range"]').onclick = () => {
    const next = nextRange(RANGES, RANGES.indexOf(range));
    update(x => { x.prefs.statRange = next[0]; });
    play('swish');
  };
  el.querySelector('[data-act="focus"]').onclick = () => openFocusStats({ openFocus });
  el.querySelector('[data-act="focus-title"]').onclick = () => openFocusStats({ openFocus });
  el.querySelector('[data-act="life"]').onclick = openLife;
  clearInterval(clock);
  clock = setInterval(() => {
    const c = el.querySelector('#invest-clock');
    if (!c || !el.isConnected) return clearInterval(clock);
    c.textContent = fmtHMS(focusTotals(getState()).all, ' : ');
  }, 1000);
}
