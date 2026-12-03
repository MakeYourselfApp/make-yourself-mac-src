// The strongest things you did while the photos were being taken - the cards the film cuts to
// after the timelapse. The phone's EvolutionAchievements over the laptop's own data.
//
// EVERY CANDIDATE IS MEASURED OVER THE SAME WINDOW AS THE PHOTOS (first frame to today). Each is
// scored against a figure that would already be worth a card, and only the top four make it in.
// A candidate with no data behind it does not exist - nothing here is invented.
import { getState } from '../store.js';
import { makeDayInfo, fmtShortDuration } from '../logic.js';
import { startOfDay, addDays, daysBetween } from './store.js';

const MAX_CARDS = 4, MIN_SCORE = 0.35, MAX_DAYS = 3660;

/** { number, decimals, prefix, suffix, label, detail, score } -> "1.23×" at [f] of its count-up. */
export function display(a, f = 1) {
  const v = a.number * Math.min(1, Math.max(0, f));
  const body = a.decimals === 0 ? Math.round(v).toLocaleString('en-US')
    : v.toLocaleString('en-US', { minimumFractionDigits: a.decimals, maximumFractionDigits: a.decimals });
  return a.prefix + body + a.suffix;
}

export function compute(fromMs, toMs = Date.now()) {
  const s = getState();
  const out = [];
  const from = startOfDay(fromMs);
  const days = Math.min(MAX_DAYS, Math.max(0, daysBetween(from, toMs))) + 1;
  for (const fn of [tasks, focus, clean, sport, books]) { try { fn(s, from, toMs, days, out); } catch (e) { console.warn('evolution achievement', e); } }
  return out.filter(a => a.score >= MIN_SCORE).sort((a, b) => b.score - a.score).slice(0, MAX_CARDS);
}

const card = (number, decimals, label, detail, score, prefix = '', suffix = '') => ({ number, decimals, prefix, suffix, label, detail, score });

function tasks(s, from, _to, days, out) {
  const info = makeDayInfo(s);
  const infos = [];
  for (let i = 0; i < days; i++) infos.push(info(new Date(addDays(from, i))));
  if (!infos.some(d => d.totalTasks > 0)) return;
  // The app's own measure of getting better: every day past 100% compounds 1%.
  const d101 = infos.filter(d => d.percentage > 100).length;
  if (d101 >= 3) {
    const better = Math.pow(1.01, d101);
    out.push(card(better, better < 10 ? 2 : 1, 'Times better', `${d101} days above 100%. 1% compounded, every one.`, d101 / 12, '', '×'));
  }
  let best = 0, run = 0;
  for (const d of infos) { if (d.totalTasks > 0 && d.percentage >= 100) { run++; best = Math.max(best, run); } else run = 0; }
  if (best >= 3) {
    const perfect = infos.filter(d => d.totalTasks > 0 && d.percentage >= 100).length;
    out.push(card(best, 0, 'Perfect days in a row', `${perfect} perfect days in total`, best / 6));
  }
  const done = infos.reduce((a, d) => a + d.completedTasks, 0);
  if (done >= 10) out.push(card(done, 0, 'Tasks done', '', done / 60));
}

function focus(s, from, to, _d, out) {
  const inWindow = (s.focus.sessions || []).filter(x => x.endedAt >= from && x.endedAt <= to + 1);
  const hours = inWindow.reduce((a, x) => a + (x.ms || 0), 0) / 36e5;
  if (hours < 1) return;
  const longest = Math.max(0, ...inWindow.map(x => x.ms || 0));
  out.push(card(hours, hours < 10 ? 1 : 0, 'Hours of focus', longest >= 20 * 60000 ? `Longest session: ${fmtShortDuration(longest)}` : '', hours / 12, '', 'h'));
}

function clean(s, from, _t, _d, out) {
  const c = s.mirror?.clean || {};
  const running = c.startedAt > 0;
  const ms = running ? Date.now() - c.startedAt : (c.bestMs || 0);
  const days = ms / 864e5;
  if (days < 3) return;
  // A best run that ended before the photos began belongs to someone else's film.
  if (!running && c.startedAt > 0 && c.startedAt < from) return;
  out.push(card(days, 0, running ? 'Days clean, and counting' : 'Days clean, your best run', '', days / 10));
}

function sport(s, from, to, _d, out) {
  const log = s.sport || {};
  const sessions = (log.sessions || []).filter(x => x.dateMillis >= from && x.dateMillis <= to);
  if (sessions.length >= 3) {
    const hours = sessions.reduce((a, x) => a + (x.durationSeconds || 0), 0) / 3600;
    const km = sessions.reduce((a, x) => a + (x.distanceMeters || 0), 0) / 1000;
    const detail = km >= 10 ? `${Math.round(hours)} hours · ${Math.round(km)} km` : hours >= 2 ? `${Math.round(hours)} hours of training` : '';
    out.push(card(sessions.length, 0, 'Workouts', detail, sessions.length / 10));
  }
  const w = (log.weighIns || []).filter(x => x.dateMillis >= from && x.dateMillis <= to && x.grams > 0).sort((a, b) => a.dateMillis - b.dateMillis);
  if (w.length >= 2) {
    const delta = (w[w.length - 1].grams - w[0].grams) / 1000;
    if (Math.abs(delta) >= 0.5) {
      out.push(card(Math.abs(delta), 1, 'Body weight', `${(w[0].grams / 1000).toFixed(1)} kg → ${(w[w.length - 1].grams / 1000).toFixed(1)} kg`,
        Math.abs(delta) / 1.5, delta < 0 ? '−' : '+', ' kg'));
    }
  }
}

function books(s, from, _t, _d, out) {
  const list = s.books || [];
  const finished = list.filter(b => b.isRead && b.createdAt >= from).length;
  if (finished < 1) return;
  const pages = list.filter(b => b.createdAt >= from).reduce((a, b) => a + (b.pagesRead || 0), 0);
  out.push(card(finished, 0, 'Books finished', pages >= 50 ? `${pages} pages read` : '', finished * 0.9));
}
