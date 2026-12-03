// Goals on the laptop: the phone's Goals page (util/Goals.kt, ui/GoalsActivity.kt) in compact form.
// A goal is counted by the app itself from what it already knows - perfect days, tasks, Focus time,
// Spartan sessions, Sweet Money income - or ticked by hand. Stored on this machine (localStorage).
import { getState, update } from './store.js';
import { makeDayInfo, addDays, dayKey } from './logic.js';
import { openSheet, esc, confirmSheet, toast, promptSheet } from './ui.js';
import { tf } from './i18n.js';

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
export function measure(g, s = getState()) {
  const start = open(g.period) ? g.created : periodStart(g.period);
  switch (g.type) {
    case 'PERFECT_DAYS': case 'TASKS_DONE': {
      const info = makeDayInfo(s); let n = 0;
      const first = new Date(start); first.setHours(0, 0, 0, 0);
      for (let d = first, i = 0; d <= new Date() && i < 800; d = addDays(d, 1), i++) {
        const x = info(d);
        if (g.type === 'PERFECT_DAYS') { if (x.percentage >= 100) n++; }
        else n += x.completedTasks || 0;
      }
      return n;
    }
    case 'FOCUS': return Math.floor(((s.focus?.sessions || []).filter(x => x.endedAt >= start).reduce((a, x) => a + x.ms, 0)) / 60000);
    case 'SPARTAN': return (s.sport?.sessions || []).filter(x => x.dateMillis >= start && !x.isEmpty).length;
    case 'SPARTAN_REPS': return (s.sport?.sessions || []).filter(x => x.dateMillis >= start)
      .reduce((a, x) => a + (x.sets || []).filter(t => t.done && t.exerciseId === g.filter).reduce((b, t) => b + (t.reps || 0), 0), 0);
    case 'MONEY_SAVE': return Math.max(0, (s.money?.transactions || []).filter(x => x.dateMillis >= start)
      .reduce((a, x) => a + (x.type === 'INCOME' ? x.amountMinor : -x.amountMinor), 0));
    case 'MONEY_EARN': return (s.money?.transactions || []).filter(x => x.type === 'INCOME' && x.dateMillis >= start).reduce((a, x) => a + x.amountMinor, 0);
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

export function openGoals(after) {
  return openSheet((el, close) => {
    const draw = () => {
      const goals = listGoals();
      el.innerHTML = `<div class="fr-wrap goals-wrap">
        <div class="fr-top"><button class="fr-back" data-act="close" aria-label="Back">←</button><h2>Goals</h2></div>
        <p class="muted fr-intro">Counted by the app from your days, Focus, Spartan and Sweet Money. Anything else you tick yourself.</p>
        <div class="fr-h">YOUR GOALS</div>
        <div class="fr-scroll goals-list">${goals.map(g => {
          const v = measure(g), pct = Math.min(100, g.target ? Math.round(v * 100 / g.target) : 0), hit = v >= g.target;
          const left = daysLeft(g.period);
          return `<div class="fr-card goal-card" data-id="${esc(g.id)}">
            <div class="row-between"><div><div class="fr-big">${esc(label(g))}${g.pinned ? ' <span class="muted fr-small">· pinned</span>' : ''}</div>
              <div class="muted fr-small">${esc(tf(PERIOD_WORD[g.period]))}${left ? ' · ' + esc(tf('days left: %d', left)) : ''} · ${esc(tf(info(g).source))}</div></div>
              <div class="${hit ? 'fr-score' : ''}">${esc(fmt(g, v))} / ${esc(fmt(g, g.target))} <span class="muted fr-small">· ${pct}%</span></div></div>
            <div class="friend-bar" style="margin:8px 0 10px" title="${esc(fmt(g, v))} / ${esc(fmt(g, g.target))} · ${pct}%"><i style="width:${pct}%"></i></div>
            <div class="fr-btns">${g.type === 'MANUAL' ? `<button class="fr-btn on" data-tick="-1">−1</button><button class="fr-btn on" data-tick="1">+1</button><button class="fr-btn" data-set="1">Set number</button>` : ''}
              <button class="fr-btn" data-pin="1">${g.pinned ? 'Unpin' : 'Pin'}</button><button class="fr-btn" data-del="1">Delete</button></div></div>`;
        }).join('') || '<div class="muted" style="padding:6px 2px">No goals yet.</div>'}</div>
        <div class="fr-h">NEW GOAL</div>
        <div class="fr-join"><input data-new class="fr-input" placeholder="${esc(tf('e.g. 5 perfect days · 10 h focus month · 1000 zł'))}"><button class="fr-btn on fr-joinbtn" data-act="add">Add</button></div>
        <div class="muted fr-small" style="margin:6px 2px 0" data-explain></div>
        <div class="muted fr-small" style="margin:8px 2px 0">${esc(tf('Type a number and what it is. It counts for this week; add "month" for this month or "long-term" for no end.'))}</div>
      </div>`;
      const q = s => el.querySelector(s), qa = s => el.querySelectorAll(s);
      q('[data-act="close"]').onclick = () => close();
      const newInp = q('[data-new]');
      newInp.oninput = () => { const g = parseGoal(newInp.value); q('[data-explain]').textContent = g ? `${tf(info(g).source)}, ${tf(PERIOD_WORD[g.period])}` : ''; };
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
        c.querySelector('[data-pin]').onclick = () => { save(listGoals().map(g => ({ ...g, pinned: g.id === id ? !g.pinned : false }))); draw(); after?.(); };
        c.querySelector('[data-del]').onclick = async () => {
          if (await confirmSheet('Delete this goal?', 'Its progress goes with it.', 'Delete')) save(listGoals().filter(g => g.id !== id));
          after?.(); openGoals(after);
        };
      });
    };
    draw();
  }, { width: 480 });
}
