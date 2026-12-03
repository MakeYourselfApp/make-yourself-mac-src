// "Look what you built" (the phone's ProRecapActivity): a full Pro recap with big numbers from the
// person's own data, then a plain list of what Pro is doing for them. Only real numbers; a tile
// with nothing behind it is left out. Shown once after 7 days of Pro, then every 30 days.
// localStorage only.
import { getState } from './store.js';
import { makeDayInfo, currentStreak, focusTotals } from './logic.js';
import { isPro } from './pro.js';
import { openSheet, esc } from './ui.js';

const KEY = 'pro_recap';
const DAY = 86400000;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ } };

/** Every finished day from the first one the app knows until yesterday, scored the way the Dashboard scores it. */
function livedDays(s, now) {
  const first = Math.min(now, ...(s.tasks || []).map(t => t.createdAt || now), ...(s.progress || []).map(p => Date.parse(p.date) || now));
  const info = makeDayInfo(s);
  const days = [];
  for (let t = first; t < now - DAY + 1 && days.length < 1500; t += DAY) {
    const d = info(new Date(t));
    if (d.totalTasks > 0 || d.completedTasks > 0) days.push(d);
  }
  return days;
}

function build(s, now, proDays) {
  const days = livedDays(s, now);
  const done = days.reduce((a, d) => a + d.completedTasks, 0);
  const perfect = days.filter(d => d.percentage >= 100).length;
  const hours = Math.floor(focusTotals(s).all / 3600000);
  const streak = currentStreak(s);
  const bestDay = Math.round(days.reduce((m, d) => Math.max(m, d.percentage), 0));
  let climb = '';
  if (days.length >= 28) {
    const avg = a => a.reduce((x, d) => x + d.percentage, 0) / a.length;
    const diff = Math.round(avg(days.slice(-14)) - avg(days.slice(0, 14)));
    if (diff >= 3) climb = `+${diff} points`;
  }
  const tiles = [];
  if (perfect >= 1) tiles.push([perfect, 'perfect days']);
  if (days.length >= 8) tiles.push([days.length, 'days tracked, all kept']);
  if (hours >= 1) tiles.push([`${hours} h`, 'of deep focus']);
  if (streak >= 2) tiles.push([streak, 'day streak right now']);
  if (bestDay >= 50) tiles.push([`${bestDay}%`, 'your best day']);
  const hist = days.length >= 8 ? `Your full history, all ${days.length} days, stays charted. Free shows only the last 7.` : 'Your full history stays charted. Free shows only the last 7 days.';
  const perks = [
    ['Your whole history', hist],
    ['Every chart and report', 'Focus statistics, month and year views, Your History. The proof of your progress.'],
    ['App blocking', 'Reels, Shorts, games and 18+ sites closed for you, the moment the urge hits.'],
    ['Evolve', 'Your progress photos turn into a film of you changing.'],
    ['Private cloud backup', 'Lose the laptop, keep the discipline. Everything restores.'],
    ['The Pro look and voice dictation', 'The black, silver look, and your voice turned into notes.']
  ];
  return `<h2 style="margin-bottom:4px">Look what you built.</h2>
    <p class="muted" style="margin:0 0 6px">${proDays > 0 ? `${proDays} days with Pro. This is what they added up to.` : 'This is what your days added up to.'}</p>
    ${done >= 5 ? `<div class="pr-hero">${done}</div><div class="muted pr-cap" style="font-size:16px">tasks you finished</div>` : ''}
    ${climb ? `<div class="pr-climb">Your average day climbed ${climb} since you started.</div>` : ''}
    <div class="pr-grid">${tiles.map(([b, c]) => `<div class="fr-card"><div class="pr-big">${esc(b)}</div><div class="muted pr-cap">${esc(c)}</div></div>`).join('')}</div>
    ${!tiles.length && done < 5 ? '<p class="muted">Your numbers build up as you use the app. Come back in a few weeks.</p>' : ''}
    <div class="fr-h" style="margin-top:22px">WHAT PRO IS DOING FOR YOU</div>
    ${perks.map(([t, b]) => `<div class="pr-perk"><span>✓</span><div><b>${esc(t)}</b><div class="muted pr-cap">${esc(b)}</div></div></div>`).join('')}
    <p class="muted" style="margin:16px 0 0;font-size:13px">Thank you for backing a one-person app. Every Pro month pays for the servers and for the next feature.</p>
    <div class="actions"><button class="btn solid big" data-v="1" style="width:100%">Keep building</button></div>`;
}

export function checkProRecap() { check(); }
function check() {
  if (document.hidden || !isPro()) return;
  const now = Date.now();
  const st = read();
  if (!st.since) { write({ ...st, since: now }); return; }
  const proDays = Math.floor((now - st.since) / DAY);
  const due = st.last ? now - st.last >= 30 * DAY : proDays >= 7;
  if (!due || document.querySelector('#sheet-layer.on')) return;
  write({ ...st, last: now });
  openSheet((el, close) => {
    el.innerHTML = build(getState(), now, proDays);
    el.querySelector('[data-v]').onclick = () => close();
  }, { width: 520 });
}

export function startProRecap() {
  // after the intro and the lock screen, then now and then while the app stays open
  setTimeout(check, 30000);
  setInterval(check, 60 * 60 * 1000);
}
