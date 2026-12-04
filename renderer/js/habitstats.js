// ONE HABIT, ITS WHOLE RECORD - the phone's HabitStatsActivity (2026-12-03). Opened from STATS in
// a recurring task's details. "50 of 80 days · 63%" for the last 7 / 30 / 80 days or since the habit
// was made, a square per day (filled = ticked, outline = a scheduled day missed, faint = not counted),
// streak, best streak, total ticks. Only days the habit is scheduled count, today only once ticked.
// Plus an optional N-day challenge ("30 days of cold showers"): every day counts, days off too, and
// at the end it reads "27 of 30 days · 90%". The challenge is kept on this laptop (localStorage).
import { getState, update } from './store.js';
import { esc, openSheet } from './ui.js';
import { dayKey, addDays } from './logic.js';
import { tf } from './i18n.js';
import { play } from './sound.js';
import { wave, web, orbit } from './neon.js';
import { isPro } from './pro.js';

const RANGES = [7, 30, 80, 0];        // 0 = since the habit was made
const CHALLENGES = [7, 30, 66, 100];
const KEY = id => `habit_challenge_${id}`; // old per-laptop store, read once and moved into prefs
const RANGE_KEY = 'habit_stats_range';
let range = (() => { const v = localStorage.getItem(RANGE_KEY); return v !== null && RANGES.includes(+v) ? +v : 30; })();   // the choice stays

// Synced with the phone (settingsync key habitChallenges): prefs.habitChallenges = { taskId: "yyyy-MM-dd|len" }.
function writeChallenge(id, v) {
  update(x => {
    const m = { ...(x.prefs.habitChallenges || {}) };
    if (v) m[String(id)] = `${v.start}|${v.len}`; else delete m[String(id)];
    x.prefs.habitChallenges = m;
  }, { silent: true });
  localStorage.removeItem(KEY(id));
}

const today0 = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const isoDow = d => ((d.getDay() + 6) % 7) + 1; // 1 = Monday

function daysSince(ms) {
  const a = new Date(ms); const start = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  let n = 1; for (let d = start; d < today0() && n < 3650; d = addDays(d, 1)) n++;
  return n;
}
const lastDays = n => Array.from({ length: n }, (_, i) => addDays(today0(), i - n + 1));

function readChallenge(id) {
  const raw = (getState().prefs.habitChallenges || {})[String(id)];
  const m = /^(\d{4}-\d{2}-\d{2})\|(\d{1,3})$/.exec(raw || '');
  if (m) return { start: m[1], len: +m[2] };
  try { // one made before the sync (2026-12-03): move it across
    const v = JSON.parse(localStorage.getItem(KEY(id)) || 'null');
    if (v && v.start && v.len) { writeChallenge(id, v); return v; }
  } catch { /* nothing kept */ }
  return null;
}

export function openHabitStats(id) {
  const task = getState().tasks.find(x => String(x.id) === String(id));
  if (!task) return;
  const made = (() => { const a = new Date(task.createdAt || Date.now()); return new Date(a.getFullYear(), a.getMonth(), a.getDate()); })();
  const scheduled = d => d >= made && (!(task.daysOfWeek || []).length || task.daysOfWeek.includes(isoDow(d)));

  openSheet((el) => {
    const draw = () => {
      const done = new Set(getState().completions.filter(c => String(c.taskId) === String(task.id)).map(c => c.completionDate));
      const tk = dayKey();
      const score = (days, counts) => {
        let hit = 0, of = 0, run = 0, best = 0;
        for (const d of days) {
          const k = dayKey(d), ok = done.has(k);
          if (!counts(d) && !ok) continue;
          if (k === tk && !ok) continue;
          of++; if (ok) { hit++; run++; best = Math.max(best, run); } else run = 0;
        }
        return { hit, of, run, best };
      };
      const pct = s => s.of ? Math.round(s.hit * 100 / s.of) : 0;
      const DAYS = () => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleString(undefined, { weekday: 'short' }));   // 1.01.2024 was a Monday
      const weekday = days => Array.from({ length: 7 }, (_, i) => { const c = score(days.filter(d => isoDow(d) === i + 1), scheduled); return c.of ? pct(c) : -1; });
      const grid = (cells, cls = '') => `<div class="hs-grid ${cls}" style="--n:${cells.length <= 10 ? cells.length : cells.length <= 31 ? 10 : 20}">${cells.map(c => `<i class="c${c.v}${c.now ? ' now' : ''}" title="${c.k}"></i>`).join('')}</div>`;

      // Challenge
      const ch = readChallenge(task.id);
      let chHtml;
      if (!ch) {
        chHtml = `<div class="hs-label">${esc(tf('Start a challenge'))}</div>
          <div class="hs-sub">${esc(tf('Every day counts, days off too. Tick it each day.'))}</div>
          <div class="hs-pills">${CHALLENGES.map(n => `<button class="chip" data-ch="${n}">${n}</button>`).join('')}</div>`;
      } else {
        const [y, m, d] = ch.start.split('-').map(Number);
        const all = Array.from({ length: ch.len }, (_, i) => new Date(y, m - 1, d + i));
        const sofar = all.filter(x => x <= today0());
        const s = score(sofar, () => true);
        const last = dayKey(all[all.length - 1]);
        const finished = sofar.length >= ch.len && (last !== tk || done.has(tk));
        chHtml = `<div class="hs-label">${esc(tf('%d-day challenge', ch.len))}</div>
          <div class="hs-big">${esc(finished ? tf('%d of %d days', s.hit, ch.len) : tf('Day %d of %d', Math.max(1, sofar.length), ch.len))}</div>
          <div class="hs-line">${finished ? `${Math.round(s.hit * 100 / ch.len)}%  ·  ${esc(tf('Challenge finished'))}` : `${esc(tf('%d of %d days', s.hit, s.of))}  ·  ${pct(s)}%`}</div>
          ${grid(all.map(x => { const k = dayKey(x); return { k, v: done.has(k) ? 2 : x < today0() ? 1 : 0, now: k === tk }; }))}
          <button class="textbtn hs-end" data-chend="${finished ? 'again' : 'end'}">${esc(tf(finished ? 'Start again' : 'End challenge'))}</button>`;
      }

      const n = range === 0 ? daysSince(task.createdAt || Date.now()) : range;
      const days = lastDays(n);
      const s = score(days, scheduled);
      const all = score(lastDays(daysSince(task.createdAt || Date.now())), scheduled);
      el.innerHTML = `<div class="habit-stats">
          <h2>${esc(task.name)}</h2>
          <div class="hs-card">${chHtml}</div>
          <div class="hs-pills hs-range">${RANGES.map(r => `<button class="chip ${r === range ? 'on' : ''}" data-r="${r}">${r === 0 ? esc(tf('All')) : r}</button>`).join('')}</div>
          <div class="hs-label">${esc(range === 0 ? tf('All') : tf('Last %d days', range))}</div>
          ${isPro() ? `<div class="hs-hero">${orbit(s.of ? s.hit / s.of : 0, pct(s) + '%', 120)}<div class="hs-big">${esc(tf('%d of %d days', s.hit, s.of))}</div></div>`
            : `<div class="hs-big">${esc(tf('%d of %d days', s.hit, s.of))}</div><div class="hs-pct">${pct(s)}%</div>`}
          ${grid(days.map(x => { const k = dayKey(x); return { k, v: done.has(k) ? 2 : scheduled(x) && k !== tk ? 1 : 0 }; }))}
          <div class="hs-stats">
            <div><b>${all.run}</b><span>${esc(tf('STREAK'))}</span></div>
            <div><b>${all.best}</b><span>${esc(tf('BEST'))}</span></div>
            <div><b>${done.size}</b><span>${esc(tf('TICKS'))}</span></div>
          </div>
          ${isPro() ? `<div class="nc"><div class="hs-label">${esc(tf('Consistency'))}</div><div data-cons></div></div>
          <div class="nc"><div class="hs-label">${esc(tf('By weekday'))}</div>${web(weekday(days), DAYS())}</div>
          <div class="nc"><div class="hs-label">${esc(tf('By month'))}</div><div data-months></div></div>`
            : `<div class="hs-sub" style="text-align:center;margin-top:18px">${esc(tf('Pro shows this habit by weekday and by month.'))}</div>`}
        </div>`;
      if (isPro()) {
        // consistency: at each of up to 24 points, the share of the 7 (or 14) days ending there
        const win = n > 40 ? 14 : 7, hist = lastDays(n + win - 1), points = Math.min(24, n);
        const ends = [...new Set(Array.from({ length: points }, (_, i) => win - 1 + (points <= 1 ? n - 1 : Math.round(i * (n - 1) / (points - 1)))))];
        wave(el.querySelector('[data-cons]'), ends.map(e => { const c = score(hist.slice(e - win + 1, e + 1), scheduled); return c.of ? pct(c) : null; }),
          ends.map(e => `${hist[e].getDate()}.${String(hist[e].getMonth() + 1).padStart(2, '0')}`), v => `${v}%`, { top: 100 });
        const now = today0();
        const months = Array.from({ length: 6 }, (_, i) => new Date(now.getFullYear(), now.getMonth() - 5 + i, 1));
        wave(el.querySelector('[data-months]'), months.map(m => {
          const list = []; for (let d = new Date(m); d.getMonth() === m.getMonth() && d <= now; d = addDays(d, 1)) list.push(d);
          const c = score(list, scheduled); return c.of ? pct(c) : null;
        }), months.map(m => m.toLocaleString(undefined, { month: 'short' })), v => `${v}%`, { top: 100, height: 150 });
      }
      el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { range = +b.dataset.r; localStorage.setItem(RANGE_KEY, String(range)); play('tap'); draw(); });
      el.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => { writeChallenge(task.id, { start: tk, len: +b.dataset.ch }); play('check'); draw(); });
      const end = el.querySelector('[data-chend]');
      if (end) end.onclick = () => {
        writeChallenge(task.id, end.dataset.chend === 'again' ? { start: tk, len: ch.len } : null);
        play('tap'); draw();
      };
    };
    draw();
  }, { width: 560 });
}
