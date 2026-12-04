// Goals on the laptop: the phone's Goals page (util/Goals.kt, ui/GoalsActivity.kt) in compact form.
// A goal is counted by the app itself from what it already knows - perfect days, tasks, Focus time,
// Spartan sessions, Sweet Money income - or ticked by hand. Stored on this machine (localStorage).
import { getState, update } from './store.js';
import { makeDayInfo, addDays, dayKey } from './logic.js';
import { openSheet, esc, confirmSheet, toast, promptSheet } from './ui.js';
import { tf } from './i18n.js';
import { wave, orbit, liquid } from './neon.js';
import { isPro } from './pro.js';

const KEY = 'goals_v2';
const TYPES = {
  PERFECT_DAYS: { label: 'Perfect days', source: 'counted from your days' },
  TASKS_DONE: { label: 'Tasks done', source: 'counted from the tasks you tick' },
  FOCUS: { label: 'Focus time', source: 'counted from Focus' },
  SPARTAN: { label: 'Training sessions', source: 'counted from Spartan' },
  MONEY_EARN: { label: 'Money earned', source: 'counted from Sweet Money income' },
  SPARTAN_REPS: { label: 'Reps', source: 'counted from your Spartan sets' },
  MONEY_SAVE: { label: 'Money saved', source: 'income minus spending in Sweet Money' },
  MANUAL: { label: 'Goal', source: 'you tick it yourself' }
};
const PERIODS = ['WEEK', 'MONTH', 'LONG'];
const PERIOD_WORD = { WEEK: 'this week', MONTH: 'this month', LONG: 'until you reach it', DATE: 'by your date' };
const open = p => p === 'LONG' || p === 'DATE';   // counts from when it was made, never resets
const info = g => TYPES[g.type] || TYPES.MANUAL;   // a type this laptop does not know still shows (as a counter)

// The list lives in state.prefs.goalsV2 so settingsync.js (key "goals") carries it to the phone's
// goals_prefs/goals_v2: same JSON shape, newest edit wins. Until the person changes anything the
// two starter goals are only shown, never stored - an untouched laptop must not overwrite the phone's list.
const STARTERS = () => [mk('PERFECT_DAYS', 'WEEK', 5), mk('PERFECT_DAYS', 'MONTH', 20)];
let starters = null;
const save = l => { starters = null; update(s => { s.prefs.goalsV2 = l; }); };
export function listGoals() {
  const s = getState();
  if (Array.isArray(s.prefs.goalsV2) && s.prefs.goalsV2.length) return s.prefs.goalsV2;
  // goals made in 1.0.147 lived in localStorage: adopt them once
  try { const a = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(a) && a.length) { localStorage.removeItem(KEY); save(a); return a; } } catch { /* ignore */ }
  return (starters ||= STARTERS());
}
const mk = (type, period, target, title = '') => ({ id: Math.random().toString(36).slice(2) + Date.now().toString(36), type, period, target, title, manual: 0, mkey: '', created: Date.now(), pinned: false });

function periodStart(p) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  if (p === 'WEEK') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  else d.setDate(1);
  return d.getTime();
}
const pkey = p => (open(p) ? 'long' : dayKey(new Date(periodStart(p))));
export function daysLeft(p) {
  const n = new Date();
  if (p === 'WEEK') return 7 - ((n.getDay() + 6) % 7);
  if (p === 'MONTH') return new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate() - n.getDate() + 1;
  return 0;
}

/** What the app counted toward the goal since its period began, in the goal's unit (minutes for Focus, minor units for money). */
export function measure(g, s = getState(), from = null, to = Infinity) {
  const start = from ?? (open(g.period) ? g.created : periodStart(g.period));
  const inside = ms => ms >= start && ms < to;
  switch (g.type) {
    case 'PERFECT_DAYS': case 'TASKS_DONE': {
      const info = makeDayInfo(s); let n = 0;
      const first = new Date(start); first.setHours(0, 0, 0, 0);
      for (let d = first, i = 0; d <= new Date() && d.getTime() < to && i < 800; d = addDays(d, 1), i++) {
        const x = info(d);
        if (g.type === 'PERFECT_DAYS') { if (x.percentage >= 100) n++; }
        else n += x.completedTasks || 0;
      }
      return n;
    }
    case 'FOCUS': return Math.floor(((s.focus?.sessions || []).filter(x => inside(x.endedAt)).reduce((a, x) => a + x.ms, 0)) / 60000);
    case 'SPARTAN': return (s.sport?.sessions || []).filter(x => inside(x.dateMillis) && !x.isEmpty).length;
    case 'SPARTAN_REPS': return (s.sport?.sessions || []).filter(x => inside(x.dateMillis))
      .reduce((a, x) => a + (x.sets || []).filter(t => t.done && t.exerciseId === g.filter).reduce((b, t) => b + (t.reps || 0), 0), 0);
    case 'MONEY_SAVE': return Math.max(0, (s.money?.transactions || []).filter(x => inside(x.dateMillis))
      .reduce((a, x) => a + (x.type === 'INCOME' ? x.amountMinor : -x.amountMinor), 0));
    case 'MONEY_EARN': return (s.money?.transactions || []).filter(x => x.type === 'INCOME' && inside(x.dateMillis)).reduce((a, x) => a + x.amountMinor, 0);
    default: return open(g.period) || g.mkey === pkey(g.period) ? g.manual : 0;
  }
}
const label = g => g.title || info(g).label;
function fmt(g, v) {
  if (g.type === 'FOCUS') return v % 60 === 0 ? `${v / 60} h` : `${Math.floor(v / 60)} h ${String(v % 60).padStart(2, '0')} min`;
  if (g.type === 'MONEY_EARN' || g.type === 'MONEY_SAVE') return `${Math.round(v / 100)} ${getState().money?.currencyCode || ''}`.trim();
  return String(v);
}

/** "1000 zl this week", "4 treningi", "10 h focus monthly": number + unit word + period pick the source. */
export function parseGoal(text, forceType, forcePeriod) {
  const t = text.trim(), low = t.toLowerCase();
  const m = low.match(/(\d[\d\s]*(?:[.,]\d+)?)/);
  if (!m) return null;
  const num = m[1].replace(/\s/g, '').replace(',', '.'), n = Math.max(1, Math.floor(parseFloat(num)) || 1);
  const period = forcePeriod || (/long.?term|d[lł]ugo|year|rok\b|someday/.test(low) ? 'LONG' : /month|miesi|monthly/.test(low) ? 'MONTH' : 'WEEK');
  const has = re => re.test(low);
  const money = has(/z[lł]\b|zlot|pln|\$|usd|eur|€|£|zarob|earn|income|przych|revenue|money|pieni|sales|sprzeda/);
  const focus = has(/focus|skupien|deep\s*work|nauk|uczy|study|czytan|reading|\bh\b|godz|hours?|min\b|minut/);
  const sport = has(/trening|workout|gym|training|session|sesj|bieg|run\b|rower|p[lł]yw|swim|spacer|cardio|yoga|joga|box/);
  const perfect = has(/perfect|idealn|100%|dni\b|days/);
  const audience = has(/view|wy[sś]wietl|follower|obserw|subs|likes|reach|zasi[eę]g/);
  let type = forceType || (audience ? 'MANUAL' : money && !sport ? 'MONEY_EARN' : sport && !focus ? 'SPARTAN' : focus && !perfect ? 'FOCUS' : perfect ? 'PERFECT_DAYS' : 'MANUAL');
  let target = n;
  if (type === 'FOCUS') target = has(/min\b|minut/) ? n : Math.round(parseFloat(num) * 60);
  if (type === 'MONEY_EARN') target = Math.round(parseFloat(num) * 100);
  return mk(type, period, target, type === 'MANUAL' ? t : '');
}

function tick(id, delta) {
  save(listGoals().map(g => {
    if (g.id !== id) return g;
    const k = pkey(g.period), base = g.period === 'LONG' || g.mkey === k ? g.manual : 0;
    return { ...g, manual: Math.max(0, base + delta), mkey: k };
  }));
}
const pinnedOrFirst = () => { const l = listGoals(); return l.find(g => g.pinned) || l[0] || null; };

/** The Dashboard corner's one line: the pinned goal (or the first one) and how far along it is. */
export function cornerGoalLine() {
  const g = pinnedOrFirst();
  if (!g) return tf("Set a goal");
  const v = measure(g);
  return `${tf(label(g))}  ${fmt(g, v)}/${fmt(g, g.target)}`;
}

// ---- the numbers over time: one metric across eight weeks, one goal across days / weeks / months ----
let statMetric = 0, span = 1;
const openCards = new Set();
const METRICS = [['Perfect days', 'PERFECT_DAYS'], ['Workouts', 'SPARTAN'], ['Focus', 'FOCUS'], ['Earned', 'MONEY_EARN']];
function buckets(unit, count) {
  const first = new Date(); first.setHours(0, 0, 0, 0);
  if (unit === 1) first.setTime(periodStart('WEEK'));
  if (unit === 2) first.setTime(periodStart('MONTH'));
  const at = i => { const d = new Date(first), k = i - (count - 1); if (unit === 2) d.setMonth(d.getMonth() + k); else d.setDate(d.getDate() + k * (unit === 1 ? 7 : 1)); return d; };
  return Array.from({ length: count }, (_, i) => ({ from: at(i), to: at(i + 1) }));
}
const dm = d => `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}`;
const chips = (names, on) => names.map((n, i) => `<button class="chip ${i === on ? 'on' : ''}" data-i="${i}">${esc(tf(n))}</button>`).join('');

/** Only the chart and its chips are redrawn on a switch; the page stays where it is. */
function statsCard(host) {
  const weeks = buckets(1, 8);
  const show = () => {
    const g = { type: METRICS[statMetric][1], period: 'WEEK' };
    host.innerHTML = `<div class="fr-h" style="margin:0">LAST 8 WEEKS</div><div data-wave></div><div class="chips-row">${chips(METRICS.map(m => m[0]), statMetric)}</div>`;
    wave(host.querySelector('[data-wave]'), weeks.map(w => measure(g, getState(), w.from.getTime(), w.to.getTime())),
      weeks.map((w, i) => i === 7 ? tf('now') : dm(w.from)), v => fmt(g, v), { height: 112 });
    host.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { statMetric = +b.dataset.i; show(); });
  };
  show();
}

function goalHistory(host, g) {
  if (g.type === 'MANUAL') return;
  if (!isPro()) { host.innerHTML = `<div class="muted fr-small">${esc(tf('History of a goal is part of Pro.'))}</div>`; return; }
  const show = () => {
    const list = buckets(span, [14, 8, 6][span]);
    const values = list.map(w => measure(g, getState(), w.from.getTime(), w.to.getTime()));
    const sum = values.reduce((a, b) => a + b, 0);
    host.innerHTML = `<div class="chips-row">${chips(['Days', 'Weeks', 'Months'], span)}</div><div data-wave></div><div class="muted fr-small">${esc(tf('total %s  ·  best %s', fmt(g, sum), fmt(g, Math.max(0, ...values))))}</div>`;
    wave(host.querySelector('[data-wave]'), values, list.map(w => span === 2 ? w.from.toLocaleString(undefined, { month: 'short' }) : dm(w.from)), v => fmt(g, v), { height: 130 });
    host.querySelectorAll('[data-i]').forEach(b => b.onclick = e => { e.stopPropagation(); span = +b.dataset.i; show(); });
  };
  show();
}

export function openGoals(after) {
  return openSheet((el, close) => {
    const draw = () => {
      const goals = listGoals();
      const measured = goals.map(g => [g, measure(g)]);
      const average = measured.length ? measured.reduce((a, [g, v]) => a + Math.min(1, v / Math.max(1, g.target)), 0) / measured.length : 0;
      const keep = el.querySelector('.goals-list')?.scrollTop || 0;
      el.innerHTML = `<div class="fr-wrap goals-wrap">
        <div class="fr-top"><button class="fr-back" data-act="close" aria-label="Back">←</button><h2>Goals</h2></div>
        <div class="fr-scroll goals-list">
        ${isPro() ? '<div class="goals-stats" data-stats></div>' : ''}
        ${goals.length ? `<div class="goals-total">${orbit(average, Math.round(average * 100) + "%", 72)}<span>${measured.filter(([g, v]) => v >= g.target).length}/${measured.length} ${esc(tf('done'))}</span></div>` : `<div class="muted" style="padding:14px 2px">${esc(tf('Add your first goal below.'))}</div>`}
        ${measured.map(([g, v]) => {
          const hit = v >= g.target, left = daysLeft(g.period), isOpen = openCards.has(g.id);
          return `<div class="fr-card goal-card" data-id="${esc(g.id)}">
            <div class="row-between"><div class="fr-big">${hit ? '✓ ' : ''}${esc(label(g))}${g.pinned ? ' <span class="muted fr-small">· pinned</span>' : ''}</div>
              <div class="${hit ? 'fr-score' : ''}">${esc(fmt(g, v))} / ${esc(fmt(g, g.target))}</div></div>
            ${liquid(v / Math.max(1, g.target))}
            <div class="muted fr-small">${esc(tf(PERIOD_WORD[g.period]))}${left ? ' · ' + esc(tf('days left: %d', left)) : ''}${hit ? ' · ' + esc(tf('hit')) : ''}</div>
            ${isOpen ? `<div data-history style="margin-top:10px"></div>
            <div class="fr-btns" style="margin-top:8px">${g.type === 'MANUAL' ? `<button class="fr-btn on" data-tick="-1">−1</button><button class="fr-btn on" data-tick="1">+1</button><button class="fr-btn" data-set="1">Set number</button>` : ''}
              ${hit && g.type !== 'MANUAL' ? '<button class="fr-btn on" data-raise="1">Raise 10%</button>' : ''}
              <button class="fr-btn" data-pin="1">${g.pinned ? 'Unpin' : 'Pin'}</button><button class="fr-btn" data-del="1">Delete</button></div>` : ''}</div>`;
        }).join('')}
        </div>
        <div class="goal-new">
          <div class="goal-field"><input data-new class="goal-input" spellcheck="false" autocomplete="off" placeholder="${esc(tf('New goal…'))}"><button class="goal-add" data-act="add" aria-label="Add">+</button></div>
          <div class="goal-ideas">${['5 perfect days', '4 workouts', '10 h focus month', '1000 zł month'].map(x => `<button class="goal-idea" data-idea="${x}">${x}</button>`).join('')}</div>
          <div class="muted fr-small goal-explain" data-explain></div>
        </div>
      </div>`;
      el.querySelector('.goals-list').scrollTop = keep;
      const stats = el.querySelector('[data-stats]'); if (stats) statsCard(stats);
      el.querySelectorAll('.goal-card').forEach(c => {
        const h = c.querySelector('[data-history]'), g = goals.find(x => x.id === c.dataset.id);
        if (h) goalHistory(h, g);
        c.onclick = e => {
          if (e.target.closest('button') || e.target.closest('[data-history]')) return;
          if (openCards.has(g.id)) openCards.delete(g.id); else openCards.add(g.id);
          draw();
        };
      });
      const q = s => el.querySelector(s), qa = s => el.querySelectorAll(s);
      q('[data-act="close"]').onclick = () => close();
      const newInp = q('[data-new]');
      newInp.oninput = () => { const g = parseGoal(newInp.value); q('[data-explain]').textContent = g ? `${tf(info(g).source)}, ${tf(PERIOD_WORD[g.period])}` : ''; };
      newInp.onkeydown = e => { if (e.key === 'Enter') q('[data-act="add"]').click(); };
      qa('[data-idea]').forEach(b => b.onclick = () => { newInp.value = b.dataset.idea; newInp.focus(); newInp.oninput(); });
      q('[data-act="add"]').onclick = () => {
        const g = parseGoal(newInp.value);
        if (!g) return toast('Include a number, e.g. "5 perfect days"');
        save([...listGoals(), g]); draw(); after?.();
      };
      qa('.goal-card').forEach(c => {
        const id = c.dataset.id;
        c.querySelectorAll('[data-tick]').forEach(b => b.onclick = () => { tick(id, +b.dataset.tick); draw(); after?.(); });
        const set = c.querySelector('[data-set]');
        if (set) set.onclick = async () => {
          const v = await promptSheet('Set the number', { value: '', placeholder: tf('e.g. 3200'), ok: 'Save' });
          const n = parseInt(String(v || '').replace(/\s/g, ''), 10);
          if (Number.isFinite(n)) { save(listGoals().map(g => g.id === id ? { ...g, manual: Math.max(0, n), mkey: pkey(g.period) } : g)); after?.(); }
          openGoals(after);
        };
        const raise = c.querySelector('[data-raise]');
        if (raise) raise.onclick = () => { save(listGoals().map(g => g.id === id ? { ...g, target: Math.ceil(g.target * 1.1) } : g)); draw(); after?.(); };
        const on = (sel, fn) => { const b = c.querySelector(sel); if (b) b.onclick = fn; };
        on('[data-pin]', () => { save(listGoals().map(g => ({ ...g, pinned: g.id === id ? !g.pinned : false }))); draw(); after?.(); });
        on('[data-del]', async () => {
          if (await confirmSheet('Delete this goal?', 'Its progress goes with it.', 'Delete')) save(listGoals().filter(g => g.id !== id));
          after?.(); openGoals(after);
        });
      });
    };
    draw();
  }, { width: 520 });
}
