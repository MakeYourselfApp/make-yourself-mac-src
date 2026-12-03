// Your History - the phone's SuccessChart365Activity, opened by double-clicking the Success Chart.
// Every figure and every verdict line is worked out the way the phone does it, so the two apps
// never disagree about how a year went.
import { requirePro } from '../pro.js';
import { getState } from '../store.js';
import { esc } from '../ui.js';
import { makeDayInfo, startOfDay, addDays, fromKey } from '../logic.js';
import { capsuleBars, trendChart, fitAny } from '../chart.js';
import { openScreen } from '../screen.js';
import { play } from '../sound.js';

const MAX_DAYS = 1830;          // ~5 years: a ceiling on the loop, as on the phone
const MAX_TREND_POINTS = 60;
const RANGES = [['30D', 30], ['90D', 90], ['1Y', 365], ['ALL', null]];
let range = '90D';

const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const pct = v => `${v.toFixed(1)}%`;
const pts = v => `${v.toFixed(1)} pts`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const WD_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WD_JS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const short = d => `${d.getDate()} ${MON[d.getMonth()]}`;

function build(s) {
  const first = Math.min(s.createdAt || Date.now(), ...s.tasks.map(t => t.createdAt || Date.now()), ...s.progress.map(p => fromKey(p.date).getTime()));
  const today = new Date();
  let start = new Date(startOfDay(new Date(first)));
  const floor = addDays(today, -MAX_DAYS);
  if (start < floor) start = floor;
  const info = makeDayInfo(s);
  const out = [];
  // Stepped by calendar day, never by 24 h (see util/DayMath.kt on the phone).
  for (let d = start, i = 0; d <= today && i <= MAX_DAYS + 1; d = addDays(d, 1), i++) {
    const x = info(d);
    out.push({ date: d, pct: x.percentage, total: x.totalTasks, done: x.completedTasks,
      get has() { return this.total > 0; }, get perfect() { return this.pct >= 99.99; }, get over() { return this.pct > 100.5; } });
  }
  return out;
}

function movingAverage(values, win) {
  return values.map((_, i) => avg(values.slice(Math.max(0, i - win + 1), i + 1)));
}
function buckets(days, size) {
  if (size <= 1) return days.map(d => d.pct);
  const out = [];
  for (let i = 0; i < days.length; i += size) {
    const lived = days.slice(i, i + size).filter(d => d.has);
    out.push(lived.length ? avg(lived.map(d => d.pct)) : 0);
  }
  return out;
}
function trailingStreak(stats) {
  let streak = stats.length && stats[stats.length - 1].perfect ? 1 : 0;
  for (let i = stats.length - 2; i >= 0; i--) {
    if (!stats[i].has) continue;
    if (!stats[i].perfect) break;
    streak++;
  }
  return streak;
}
function longestStreak(stats) {
  let best = 0, run = 0;
  for (const d of stats) { if (!d.has) continue; if (d.perfect) { run++; best = Math.max(best, run); } else run = 0; }
  return best;
}

function sparkline(values) {
  if (values.length < 2) return '';
  const W = 300, H = 60, max = Math.max(100, ...values);
  const p = values.map((v, i) => `${(i / (values.length - 1)) * W},${H - 4 - (v / max) * (H - 8)}`).join(' ');
  const last = p.split(' ').pop().split(',');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="spark"><polyline points="${p}"/><circle cx="${last[0]}" cy="${last[1]}" r="3"/></svg>`;
}

function trendSection(stats) {
  const r = RANGES.find(x => x[0] === range);
  const win = Math.min(r[1] ?? stats.length, stats.length);
  const now = stats.slice(-win);
  const before = stats.slice(0, stats.length - win).slice(-win);
  const size = Math.max(1, Math.ceil(win / MAX_TREND_POINTS));
  const nowS = buckets(now, size), beforeS = buckets(before, size);
  const labels = nowS.map((_, b) => { const d = now[Math.min(b * size, now.length - 1)].date; return size >= 14 ? MON[d.getMonth()] : short(d); });
  const nowAvg = avg(now.filter(d => d.has).map(d => d.pct));
  const beforeAvg = avg(before.filter(d => d.has).map(d => d.pct));
  const grain = size === 1 ? 'one point per day' : size === 7 ? 'one point per week' : `one point per ${size} days`;
  const verdict = !before.some(d => d.has)
    ? `${pct(nowAvg)} across these ${win} days · ${grain}`
    : `${pct(nowAvg)} now, ${pct(beforeAvg)} before · ${nowAvg >= beforeAvg ? 'up' : 'down'} ${pts(Math.abs(nowAvg - beforeAvg))} · ${grain}`;
  return { nowS, beforeS, labels, verdict, legend: [r[1] ? r[0] : 'ALL TIME', 'BEFORE'] };
}

function level(d) {
  if (!d.has) return 0;
  if (d.pct <= 0) return 1;
  if (d.pct < 50) return 2;
  if (d.pct < 80) return 3;
  if (d.pct < 99.99) return 4;
  return 5;
}

function dayLine(d) {
  const isToday = startOfDay(d.date) === startOfDay();
  const title = `${isToday ? 'Today · ' : ''}${WD_JS[d.date.getDay()]}, ${d.date.getDate()} ${MON[d.date.getMonth()]} ${d.date.getFullYear()}`;
  const sub = !d.has ? 'No tasks on this day.' : d.over ? `${pct(d.pct)} · ${d.done} of ${d.total} done, including the extra 1%` : `${pct(d.pct)} · ${d.done} of ${d.total} done`;
  return `<b>${esc(title)}</b><span class="muted">${esc(sub)}</span>`;
}

function grid(stats) {
  // Columns are weeks, Monday on top - the phone's ConsistencyGridView.
  const pad = (stats[0].date.getDay() + 6) % 7;
  const cells = Array(pad).fill('<i class="gc blank"></i>').concat(stats.map((d, i) =>
    `<i class="gc l${level(d)} ${d.over ? 'over' : ''} ${i === stats.length - 1 ? 'today' : ''}" data-i="${i}"></i>`));
  const weeks = Math.ceil(cells.length / 7);
  const months = [];
  for (let w = 0; w < weeks; w++) {
    const idx = w * 7 - pad;
    const d = stats[Math.max(0, idx)].date;
    const prev = w > 0 ? stats[Math.max(0, idx - 7)].date : null;
    months.push(!prev || prev.getMonth() !== d.getMonth() ? MON[d.getMonth()].toUpperCase() : '');
  }
  return `<div class="hgrid-scroll" data-own-x><div class="hgrid-months" style="--w:${weeks}">${months.map(m => `<span>${m}</span>`).join('')}</div>
    <div class="hgrid" style="--w:${weeks}">${cells.join('')}</div></div>
    <div class="hgrid-legend"><span>NONE</span>${[1, 2, 3, 4, 5].map(l => `<i class="gc l${l}"></i>`).join('')}<span>ALL</span><span class="grow"></span><i class="gc l5 over"></i><span>101%</span></div>`;
}

function weekday(stats) {
  const lived = stats.filter(d => d.has);
  const by = Array.from({ length: 7 }, () => []);
  lived.forEach(d => by[(d.date.getDay() + 6) % 7].push(d.pct));
  const avgs = by.map(avg);
  const withData = avgs.map((v, i) => [v, i]).filter(([, i]) => by[i].length);
  const weak = withData.reduce((a, b) => (!a || b[0] < a[0] ? b : a), null);
  const strong = withData.reduce((a, b) => (!a || b[0] > a[0] ? b : a), null);
  const verdict = !weak || !strong ? 'Not enough days yet to see a pattern.'
    : strong[0] - weak[0] < 5 ? 'Your week is even - no day is carrying the others.'
      : `${WD_FULL[weak[1]]} is where it slips: ${Math.round(weak[0])}% against ${Math.round(strong[0])}% on ${WD_FULL[strong[1]]}.`;
  return { verdict, chart: capsuleBars({ bars: avgs.map((v, i) => ({ label: WD[i], value: v, text: by[i].length ? `${Math.round(v)}%` : '—', hi: weak && i === weak[1] })), avg: avg(lived.map(d => d.pct)) }) };
}

function months(stats) {
  const lived = stats.filter(d => d.has);
  const map = new Map();
  lived.forEach(d => { const k = `${d.date.getFullYear()}-${d.date.getMonth()}`; if (!map.has(k)) map.set(k, { d: d.date, v: [] }); map.get(k).v.push(d.pct); });
  const recent = [...map.values()].slice(-12);
  if (recent.length < 2) return null;
  const best = recent.reduce((a, b) => (avg(b.v) > avg(a.v) ? b : a));
  return {
    verdict: `Best month so far: ${MON[best.d.getMonth()]} ${best.d.getFullYear()} at ${pct(avg(best.v))}.`,
    chart: capsuleBars({ bars: recent.map(m => ({ label: MON[m.d.getMonth()].toUpperCase(), value: avg(m.v), text: `${Math.round(avg(m.v))}%`, hi: m === best })), avg: avg(lived.map(d => d.pct)) })
  };
}

function quality(stats) {
  const lived = stats.filter(d => d.has);
  const segs = [['101% — finished, plus the extra 1%', lived.filter(d => d.over).length, 'q1'],
    ['100% — everything on the list', lived.filter(d => d.perfect && !d.over).length, 'q2'],
    ['Partial — started, not closed', lived.filter(d => !d.perfect && d.pct > 0).length, 'q3'],
    ['Nothing done', lived.filter(d => d.pct <= 0).length, 'q4']];
  return `<div class="qbar">${segs.filter(x => x[1]).map(([, n, c]) => `<i class="${c}" style="flex:${n}"></i>`).join('')}</div>
    ${segs.map(([t, n, c]) => `<div class="qrow"><i class="${c}"></i><span>${t}</span><b>${n} · ${lived.length ? Math.round(n * 100 / lived.length) : 0}%</b></div>`).join('')}`;
}

function records(s, stats) {
  const lived = stats.filter(d => d.has);
  const over = lived.filter(d => d.over).length;
  const best = lived.reduce((a, b) => (!a || b.pct > a.pct || (b.pct === a.pct && b.date > a.date) ? b : a), null);
  const tiles = [['CURRENT STREAK', trailingStreak(stats), 'days finished in a row'], ['BEST STREAK', longestStreak(stats), 'your longest run'],
    ['FULL DAYS', lived.filter(d => d.perfect).length, `of ${lived.length} days with tasks`], ['EXTRA 1% DAYS', over, `compounded to ${Math.pow(1.01, over).toFixed(2)}x`],
    ['TASKS DONE', lived.reduce((a, d) => a + d.done, 0), `${lived.reduce((a, d) => a + Math.max(0, d.total - d.done), 0)} missed`],
    ['BEST DAY', best ? pct(best.pct) : '—', best ? short(best.date) : '']];
  return `<div class="rec-grid">${tiles.map(([l, v, sub]) => `<div class="rec"><div class="eyebrow">${l}</div><b>${esc(String(v))}</b><span class="muted small">${esc(sub)}</span></div>`).join('')}</div>`;
}

export function openHistory() {
  if (!requirePro('Your History is part of Pro.')) return;
  const s = getState();
  const stats = build(s);
  openScreen((el) => {
    const lived = stats.filter(d => d.has);
    if (!lived.length) {
      el.innerHTML = `<div class="hist"><div class="hist-head"><h1 class="page-title" data-close-title>Your History</h1><span class="eyebrow">DAY ${stats.length}</span></div>
        <div class="card pad"><div class="eyebrow">COMPLETION SINCE DAY ONE</div><div class="hist-big">—</div><p class="muted">Nothing to compare yet. Your history starts with the first day that has tasks on it.</p></div></div>`;
      return;
    }
    const recent = stats.slice(-30).filter(d => d.has).map(d => d.pct);
    const previous = stats.slice(0, -30).slice(-30).filter(d => d.has).map(d => d.pct);
    const delta = avg(recent) - avg(previous);
    const deltaLine = !recent.length ? 'No days with tasks this month yet.' : !previous.length ? 'Your first month - the comparison starts next month.'
      : `${delta >= 0 ? '▲' : '▼'} ${pts(Math.abs(delta))} ${delta >= 0 ? 'better' : 'worse'} than the 30 days before`;
    const since = stats[0].date;
    const wk = weekday(stats), mo = months(stats);

    el.innerHTML = `<div class="hist">
      <div class="hist-head" data-rise><h1 class="page-title" data-close-title>Your History</h1><span class="eyebrow">DAY ${stats.length}</span></div>
      <div class="hist-grid">
        <div class="hist-col">
          <div class="card pad" data-rise>
            <div class="eyebrow">COMPLETION SINCE DAY ONE</div>
            <div class="hist-hero"><div class="hist-big" data-count="${avg(lived.map(d => d.pct)).toFixed(1)}%">${pct(avg(lived.map(d => d.pct)))}</div>${sparkline(movingAverage(stats.slice(-90).map(d => d.pct), 7))}</div>
            <div class="small">${esc(deltaLine)}</div>
            <div class="muted small">Tracking since ${since.getDate()} ${MONTH_FULL[since.getMonth()]} ${since.getFullYear()} · ${stats.length} days, ${lived.length} with tasks on them</div>
          </div>
          <div class="chips hist-ranges" data-rise>${RANGES.map(([k]) => `<button class="chip ${k === range ? 'on' : ''}" data-r="${k}">${k}</button>`).join('')}</div>
          <div class="card pad" data-rise><div class="eyebrow">COMPLETION TREND</div><div class="small trend-verdict"></div><div class="trend-box"></div></div>
          <div class="card pad" data-rise><div class="eyebrow">EVERY DAY SINCE DAY ONE</div><div class="day-readout">${dayLine(stats[stats.length - 1])}</div>${grid(stats)}</div>
          <div class="card pad" data-rise><div class="eyebrow">WHERE THE WEEK BREAKS</div><div class="small">${esc(wk.verdict)}</div>${wk.chart}</div>
        </div>
        <div class="hist-col">
          ${mo ? `<div class="card pad" data-rise><div class="eyebrow">MONTH BY MONTH</div><div class="small">${esc(mo.verdict)}</div>${mo.chart}</div>` : ''}
          <div class="card pad" data-rise><div class="eyebrow">WHAT KIND OF DAYS</div>${quality(stats)}</div>
          <div class="card pad" data-rise><div class="eyebrow">RECORDS</div>${records(s, stats)}</div>
        </div>
      </div></div>`;

    const drawTrend = () => {
      const t = trendSection(stats);
      el.querySelector('.trend-verdict').textContent = t.verdict;
      fitAny(el.querySelector('.trend-box'), (w, h) => trendChart({ now: t.nowS, before: t.beforeS, labels: t.labels, legend: t.legend, width: w, height: 280, top: 110 }), 280);
    };
    drawTrend();
    el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
      if (range === b.dataset.r) return;
      range = b.dataset.r;
      el.querySelectorAll('[data-r]').forEach(x => x.classList.toggle('on', x === b));
      drawTrend();
      play('swish');
    });
    const readout = el.querySelector('.day-readout');
    el.querySelectorAll('.gc[data-i]').forEach(c => {
      const show = () => { readout.innerHTML = dayLine(stats[+c.dataset.i]); el.querySelectorAll('.gc.sel').forEach(x => x.classList.remove('sel')); c.classList.add('sel'); };
      c.onmouseenter = show; c.onclick = show;
    });
    const sc = el.querySelector('.hgrid-scroll');
    requestAnimationFrame(() => { sc.scrollLeft = sc.scrollWidth; });
  });
}
