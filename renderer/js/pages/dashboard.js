import { getState, update } from '../store.js';
import { esc, t, STR, toast } from '../ui.js';
import { currentLanguage, dateLocale } from '../i18n.js';
import { fitChart } from '../chart.js';
import { friendsOn, loadFriends, cornerLine, myPct, openFriends, onFriends } from '../friends.js';

import { openGoals, cornerGoalLine } from '../goals.js';
import { percentages, currentStreak, streakTitle, dayKey, pad, taskDoneToday, isDueToday, startOfDay } from '../logic.js';
import { row, wireRows, addTaskSheet } from './tasks.js';
import { openHistory } from './history.js';
import { nextRange, allowedRange, proLook } from '../pro.js';
import { play } from '../sound.js';
import { bump } from '../motion.js';
import { tombstone } from '../sync.js';

// Day, Week, Month - the phone's Success Chart. A year lives in Your History.
const RANGES = [['day', '1 DAY', ['TODAY', 'YESTERDAY']], ['week', '1 WEEK', ['THIS WEEK', 'LAST WEEK']],
  ['month', '1 MONTH', ['THIS MONTH', 'LAST MONTH']]];

export const QUOTE_CATEGORIES = [
  ['PAIN', 'quotes_pain', 'quote_authors_pain'], ['BRUTAL', 'quotes_brutal', 'quote_authors_brutal'],
  ['DISCIPLINE', 'quotes_discipline', 'quote_authors_discipline'], ['NO EXUSES', 'quotes_no_excuses', 'quote_authors_no_excuses'],
  ['FOCUS', 'quotes_focus', 'quote_authors_focus'], ['WAR MINDSET', 'quotes_war_mindset', 'quote_authors_war_mindset']];

export function allQuotes() {
  const out = [];
  for (const [cat, q, a] of QUOTE_CATEGORIES) {
    (STR.arrays[q] || []).forEach((text, i) => out.push({ text, author: (STR.arrays[a] || [])[i] || 'Anonymous', category: cat }));
  }
  return out;
}

export function quoteOfTheDay() {
  const all = allQuotes();
  if (!all.length) return { text: 'Battle is proof of life.', author: 'Anonymous' };
  const d = new Date();
  const n = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 864e5);
  return all[(n * 7919) % all.length];
}

export function toggleSaveQuote(q, { silent = false } = {}) {
  let saved = false;
  update(s => {
    const i = s.savedQuotes.findIndex(x => x.text === q.text);
    if (i >= 0) { s.savedQuotes.splice(i, 1); tombstone(s, 'quotes', `${q.text}|||${q.author}`); }
    else { s.savedQuotes.unshift({ ...q, savedAt: Date.now() }); saved = true; }
  });
  play(saved ? 'shimmer' : 'tap');
  if (!silent) toast(saved ? 'Saved to your quotes' : 'Removed from your quotes');
  return saved;
}

function chartData(s, range, ghost = true) {
  const key = range === 'month' ? 'lastmonth' : range;
  const now = percentages(s, key);
  const before = percentages(s, key, true);
  const today = dayKey();
  const label = d => range === 'year' ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
  if (range === 'day') {
    // The phone draws yesterday -> today for "1 Day".
    return { values: [{ label: label(before[0].date), pct: before[0].percentage }, { label: label(now[0].date), pct: now[0].percentage }], previous: [] };
  }
  return {
    values: now.map(d => ({ label: label(d.date), pct: d.percentage, future: d.key > today })),
    previous: ghost ? before.map(d => d.percentage) : []
  };
}

// The phone's dashboard lists: habits and tasks due today, checked off right here. Left = what is
// still to do, Done = what is finished (the phone's habitToggleText / showingLeftHabits).
function todayList(s, showDone) {
  const all = [...s.tasks].sort((a, b) => a.createdAt - b.createdAt);
  const keep = t => !!taskDoneToday(s, t) === showDone;
  const habits = all.filter(t => t.isRecurring && isDueToday(t)).filter(keep);
  const tasks = all.filter(t => !t.isRecurring && isDueToday(t) && (!t.isCompleted || t.completedAt >= startOfDay())).filter(keep);
  if (!habits.length && !tasks.length) {
    return `<div class="dash-empty">${s.tasks.length ? (showDone ? 'Nothing done yet today.' : 'Everything for today is done.') : 'No habits or tasks yet - add them on Tasks.'}</div>`;
  }
  return `${habits.length ? `<div class="dash-group"><div class="eyebrow">HABITS</div>${habits.map(t => row(s, t)).join('')}</div>` : ''}
    ${tasks.length ? `<div class="dash-group"><div class="eyebrow">TASKS</div>${tasks.map(t => row(s, t)).join('')}</div>` : ''}`;
}

export default {
  id: 'dashboard',
  label: 'Dashboard',
  render(el, { openFocus, entering }) {
    const s = getState();
    const streak = currentStreak(s);
    const title = streakTitle(STR, streak, s.prefs.streakVariant);
    const range = allowedRange(RANGES, s.prefs.chartRange, RANGES[1]);
    const q = quoteOfTheDay();
    const isSaved = s.savedQuotes.some(x => x.text === q.text);
    // The Default look draws the run alone; Pro lays the previous period behind it (the phone's
    // ProProgressChartView treatment on the Dashboard).
    const { values, previous } = chartData(s, range[0], proLook());
    const showDone = s.prefs.dashShow === 'done';

    el.innerHTML = `
      <div class="dash">
        <div class="dash-left">
          <div class="dash-hero" data-rise>
            <button class="btn focus-btn" data-act="focus">FOCUS</button>
            <button class="friends-corner goals-corner" data-act="goals"><span class="eyebrow">GOALS  ›</span><b data-goals-line>${esc(cornerGoalLine())}</b></button>
            <button class="friends-corner" data-act="friends"><span class="eyebrow">FRIENDS  ›</span><b data-friends-line>${esc(friendsOn() ? '…' : 'Add a friend')}</b></button>
            <div class="streak" data-hero>${streak}</div>
            <div class="streak-title">${esc(title)}</div>
            ${streak === 0 ? `<div class="streak-sub">${esc(currentLanguage() === 'pl' ? (s.prefs.streakVariant === 'woman' ? '(Jesteś ugotowana!)' : '(Jesteś ugotowany!)') : t('dash_cooked', '(U are cooked!)'))}</div>` : ''}
          </div>
          <div class="dash-today" data-rise>
            <div class="row-between dash-today-head"><span class="eyebrow">${esc(new Date().toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' }))}</span>
              <button class="textbtn" data-act="left">${showDone ? 'DONE' : 'LEFT'}</button></div>
            <div class="dash-list">${todayList(s, showDone)}</div>
          </div>
        </div>
        <div class="dash-right">
          <div class="card chart-card" data-rise title="Double-click for your whole history">
            <div class="row-between chart-head"><div class="card-title">${esc(t('dash_success_chart', 'Success Chart'))}</div>
              <div class="row"><button class="textbtn dim" data-act="history">YOUR HISTORY →<span class="pro-lock">PRO</span></button><button class="textbtn range" data-act="range">${range[1]}</button></div></div>
            <div class="chart-box" data-own-x></div>
          </div>
          <div class="card pad quote-card" data-rise>
            <div class="row-between"><div class="card-title">${esc(t('dash_todays_quote', "Today's Quote"))}</div>
              <button class="textbtn" data-act="save">${isSaved ? 'SAVED' : 'SAVE'}</button></div>
            <div class="quote-text">"${esc(q.text)}"</div>
            <div class="quote-author">- ${esc(q.author)}</div>
          </div>
        </div>
      </div>`;

    fitChart(el.querySelector('.chart-box'), { values, previous, legend: range[2], dots: range[0] !== 'year' });
    const act = (k, fn) => el.querySelectorAll(`[data-act="${k}"]`).forEach(b => { b.onclick = fn; });
    act('focus', () => openFocus());
    act('friends', () => openFriends());
    act('goals', () => openGoals(() => { const b = el.querySelector('[data-goals-line]'); if (b) b.textContent = cornerGoalLine(); }));
    const paintFriends = rows => { const b = el.querySelector('[data-friends-line]'); if (b) b.textContent = cornerLine(rows, myPct()); };
    loadFriends().then(paintFriends);
    onFriends(paintFriends);
    act('history', () => openHistory());
    act('add', () => addTaskSheet());
    act('left', () => update(st => { st.prefs.dashShow = st.prefs.dashShow === 'done' ? 'left' : 'done'; }));
    act('save', (e) => { toggleSaveQuote(q); bump(e.currentTarget); });
    act('range', () => {
      const i = RANGES.indexOf(range);
      const next = nextRange(RANGES, i);
      update(st => { st.prefs.chartRange = next[0]; });
      const box = el.querySelector('.chart-card');
      box.classList.remove('draw'); void box.offsetWidth; box.classList.add('draw');
      play('swish');
    });
    // Double-click the chart: the whole history opens, as a double tap does on the phone.
    el.querySelector('.chart-card').ondblclick = e => { if (!e.target.closest('button')) openHistory(); };
    wireRows(el.querySelector('.dash-list'));
    if (entering) el.querySelector('.chart-card').classList.add('draw');
    if (!entering) el.querySelectorAll('[data-count]').forEach(n => { n.textContent = n.dataset.count; });
  }
};
