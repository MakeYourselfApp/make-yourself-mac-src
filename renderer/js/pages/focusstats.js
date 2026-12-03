// Statistics Focus page - the phone's FocusStatisticsActivity, opened from Statistic's
// TIME INVESTED card. Worked out from the focus session log (sessions synced with the phone, plus
// the laptop's own task timers, which log a session under the task's name when they stop).
import { getState, update } from '../store.js';
import { esc, confirmSheet, toast } from '../ui.js';
import { focusTotals, fmtHMS, startOfDay, addDays } from '../logic.js';
import { capsuleBars, trendChart, fitAny } from '../chart.js';
import { openScreen } from '../screen.js';
import { requirePro } from '../pro.js';

const INITIAL = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** "3h 14m" / "50m" / "0m" - Iso3DBarChartView.formatDuration. */
function dur(ms) {
  const m = Math.floor(ms / 60000);
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}
/** "3.5h" / "50m" - the short form over a capsule. */
function durShort(ms) {
  return ms >= 36e5 ? `${(ms / 36e5).toFixed(1)}h` : `${Math.round(ms / 60000)}m`;
}

function dailyTotals(sessions, days) {
  const today = new Date();
  return Array.from({ length: days }, (_, k) => {
    const d = addDays(today, k - days + 1);
    const from = startOfDay(d), to = startOfDay(addDays(d, 1));
    return sessions.filter(s => s.endedAt >= from && s.endedAt < to).reduce((a, s) => a + s.ms, 0);
  });
}

const modeName = s => (s.source === 'task' ? 'Doing Tasks' : s.mode || 'Focus');

export function openFocusStats({ openFocus } = {}) {
  if (!requirePro('Focus statistics are part of Pro.')) return;
  openScreen((el, close) => {
    const draw = () => {
      const st = getState();
      // A mode deleted here is only hidden: the sessions stay in the synced log, so the phone keeps them.
      const hidden = st.prefs.focusHiddenModes || [];
      const sessions = st.focus.sessions.filter(s => !hidden.includes(modeName(s)));
      const week = dailyTotals(sessions, 7);
      const lastWeek = dailyTotals(sessions, 14).slice(0, 7);
      const weekTotal = week.reduce((a, b) => a + b, 0);
      const lastTotal = lastWeek.reduce((a, b) => a + b, 0);
      const active = week.filter(x => x > 0).length;
      const dailyAvg = weekTotal / 7;
      const labels = Array.from({ length: 7 }, (_, k) => INITIAL[addDays(new Date(), k - 6).getDay()]);
      const since7 = startOfDay(addDays(new Date(), -6));
      const count7 = sessions.filter(s => s.endedAt >= since7).length;

      const since30 = startOfDay(addDays(new Date(), -29));
      const recent = sessions.filter(s => s.endedAt >= since30);
      const byMode = new Map();
      recent.forEach(s => byMode.set(modeName(s), (byMode.get(modeName(s)) || 0) + s.ms));
      const split = [...byMode.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
      const byHour = Array(24).fill(0);
      recent.forEach(s => { byHour[new Date(s.endedAt - s.ms / 2).getHours()] += s.ms; });
      const blocks = Array.from({ length: 6 }, (_, b) => byHour.slice(b * 4, b * 4 + 4).reduce((a, x) => a + x, 0));
      const busiest = blocks.indexOf(Math.max(...blocks));

      const allByMode = new Map();
      sessions.forEach(s => allByMode.set(modeName(s), (allByMode.get(modeName(s)) || 0) + s.ms));
      const modeTimes = [...allByMode.entries()].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

      const compare = lastTotal <= 0 && weekTotal <= 0 ? 'No focus in either week yet.'
        : lastTotal <= 0 ? 'Your first week - next week has something to beat.'
          : weekTotal >= lastTotal ? `▲ ${dur(weekTotal - lastTotal)} more than last week` : `▼ ${dur(lastTotal - weekTotal)} less than last week`;

      el.innerHTML = `<div class="fstats">
        <div class="hist-head" data-rise><h1 class="page-title" data-close-title>Statistics Focus page</h1>
          ${openFocus ? '<button class="btn" data-act="open">OPEN FOCUS</button>' : ''}</div>
        <div class="hist-grid">
          <div class="hist-col">
            <div class="fs-tiles" data-rise>
              <div class="card pad"><div class="eyebrow">Boost hours</div><div class="fs-big" id="fs-boost">${fmtHMS(focusTotals(st).all)}</div></div>
              <div class="card pad"><div class="eyebrow">LAST 7 DAYS</div><div class="fs-big">${dur(weekTotal)}</div><div class="muted small">${count7} session${count7 === 1 ? '' : 's'}</div></div>
            </div>
            <div class="card pad" data-rise><div class="eyebrow">DAILY FOCUS · LAST 7 DAYS</div>
              ${capsuleBars({ bars: week.map((ms, i) => ({ label: labels[i], value: ms, text: ms > 0 ? durShort(ms) : '', hi: i === 6 })), avg: weekTotal > 0 ? dailyAvg : null, avgLabel: 'DAILY AVG', empty: 'No focus in the last 7 days.' })}
              <div class="muted small">${weekTotal > 0 ? `${dur(dailyAvg)} a day on average · ${active} of 7 days active` : 'Start a session and this fills in.'}</div></div>
            <div class="card pad" data-rise><div class="eyebrow">THIS WEEK VS LAST WEEK</div><div class="fs-trend"></div><div class="muted small">${esc(compare)}</div></div>
          </div>
          <div class="hist-col">
            <div class="card pad" data-rise><div class="eyebrow">WHERE THE TIME GOES · 30 DAYS</div>
              ${split.length ? split.map(([m, ms]) => `<div class="fs-split"><div class="row-between"><span>${esc(m)}</span><span class="muted">${dur(ms)}</span></div><div class="fs-meter"><i style="--w:${(ms / split[0][1]) * 100}%"></i></div></div>`).join('')
                : '<div class="muted small">No sessions in the last 30 days.</div>'}</div>
            <div class="card pad" data-rise><div class="eyebrow">WHEN YOU FOCUS · 30 DAYS</div>
              ${capsuleBars({ bars: blocks.map((ms, b) => ({ label: `${b * 4}-${b * 4 + 4}`, value: ms, text: ms > 0 ? durShort(ms) : '', hi: b === busiest && ms > 0 })), empty: 'No sessions in the last 30 days.' })}
              <div class="muted small">${blocks.some(x => x > 0) ? `Your hours are ${busiest * 4}:00-${busiest * 4 + 4}:00.` : ''}</div></div>
            <div class="card pad" data-rise><div class="eyebrow">Mode time invested</div>
              ${modeTimes.length ? modeTimes.map(([m, ms]) => `<button class="fs-mode" data-mode="${esc(m)}" title="Double-click to delete this mode's statistic"><span>${esc(m)}</span><span class="muted">${fmtHMS(ms)}</span></button>`).join('')
                : '<div class="muted small">Nothing yet.</div>'}</div>
          </div>
        </div></div>`;
      fitAny(el.querySelector('.fs-trend'), (w) => trendChart({ now: week.map(x => x / 60000), before: lastWeek.map(x => x / 60000), labels, legend: ['THIS WEEK', 'LAST WEEK'], width: w, height: 230 }), 230);
      el.querySelector('[data-act="open"]')?.addEventListener('click', () => { close(); openFocus(); });
      // Double-click a mode to delete its statistic, as a double tap does on the phone.
      el.querySelectorAll('.fs-mode').forEach(b => b.ondblclick = async () => {
        const m = b.dataset.mode;
        if (!(await confirmSheet(`Delete "${m}"?`, 'Its sessions leave these statistics. Other modes stay.'))) return;
        update(x => { x.prefs.focusHiddenModes = [...(x.prefs.focusHiddenModes || []), m]; });
        toast(`${m} deleted`);
        draw();
      });
    };
    draw();
    const tick = setInterval(() => {
      const n = el.querySelector('#fs-boost');
      if (!n || !n.isConnected) return clearInterval(tick);
      n.textContent = fmtHMS(focusTotals(getState()).all);
    }, 1000);
  });
}
