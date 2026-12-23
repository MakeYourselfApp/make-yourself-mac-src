// Spartan - training and fuel, the phone's SportPageController on a laptop.
//
// Five lenses, as on the phone: TODAY (the calorie ring, the week, what is planned with a tick that
// logs it exactly as written, the training done, sleep, water, a tip), PLAN (the week that repeats
// by weekday - click a line to edit it, right-click to remove it), FOOD (ring with macros, one-click
// "again" chips, the four meals, water, weight), STATS (the DOTS strength meter, then a period's
// numbers - or, under the Pro look, the instrument panel) and the watch lens named after the watch.
// The day label opens the month calendar; ⋯ holds Arrange, your numbers, sports & icons, export
// and erase. s.sport IS the phone's SportLog and syncs row by row - see data.js.
import { getState, update } from '../../store.js';
import { esc, openSheet, confirmSheet, toast, popMenu, listSheet, promptSheet, toastAction } from '../../ui.js';
import { play } from '../../sound.js';
import { shake } from '../../motion.js';
import { tombstone, untombstone } from '../../sync.js';
import { isPro, requirePro } from '../../pro.js';
import { pickDay } from '../../daypick.js';
import { newPlanItem, newSession, sportDayKey } from './data.js';
import { renderWatch, wireWatch, watchLabel, lens, foodPicker, logFoodItem } from './spartan-lenses.js';
import {
  F, sod, addDaysMs, calDow, WEEK_DAYS, PERIOD_LABEL, GOAL_DELTA, rangeFor, dayTotals, summarise, streakDays, consistencyPercent, planFor, planForWeekday,
  planItemDone, weekBars, records, fuelSummary, insight, sessionTotals, lastSetFor, setName, maintenanceKcal, targetKcal, burnKcal, setVolumeGrams,
  weightTrendGramsPerWeek, acwrHundredths, acwrVerdict, race, energyBalance, consistencyDays, dots, DOTS_TIERS, DOTS_MAX, disciplineOf,
  EXERCISE_SEEDS, FOOD_SEEDS, GLYPH_CHOICES, trainingTasks, taskMatches
} from './sport-model.js';

let view = 'today';
let selectedDay = sod(Date.now());
let period = 'WEEK';
let offset = 0;
const GLASS = 250;
const byOrder = (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0);
const log = () => getState().sport;
/** A laptop-chosen photo for a sport stays on the laptop (the phone's iconPath is a phone file). */
const iconOf = d => (d && getState().prefs.sportIcons?.[d.id]) || '';
const glyphHtml = d => { const ic = iconOf(d); return ic ? `<img class="sp-ic" src="${esc(ic)}" alt="">` : d?.glyph && d.glyph !== '•' ? `<span class="sp-gl">${esc(d.glyph)}</span>` : ''; };
const suggestedMeal = () => { const h = new Date().getHours(); return h >= 4 && h <= 10 ? 'BREAKFAST' : h <= 15 && h >= 11 ? 'LUNCH' : h >= 16 && h <= 21 ? 'DINNER' : 'SNACK'; };
const MEAL_LABEL = { BREAKFAST: 'Breakfast', LUNCH: 'Lunch', DINNER: 'Dinner', SNACK: 'Snacks' };

/** The phone seeds its exercise and food libraries with fixed ids; a laptop that has never synced gets the same ones. */
function ensureSeeds() {
  const l = log();
  if (l.exercises.length && l.foods.length) return;
  update(s => {
    if (!s.sport.exercises.length) s.sport.exercises = EXERCISE_SEEDS.map(x => ({ ...x }));
    if (!s.sport.foods.length) s.sport.foods = FOOD_SEEDS.map(x => ({ ...x }));
  }, { silent: true });
}

// ================================================================== cards
function card(key, title, body, { eyebrow = '', value = '', action = '', actionKey = '' } = {}) {
  return `<div class="card pad sp-card" data-card="${esc(key)}" data-rise>
    <div class="sp-card-h"><div>${eyebrow ? `<div class="eyebrow">${esc(eyebrow)}</div>` : ''}${title ? `<div class="sp-card-t">${esc(title)}</div>` : ''}</div>
      <div class="row" style="gap:10px">${value ? `<span class="sp-card-v">${esc(value)}</span>` : ''}${action ? `<button class="textbtn" data-act="${esc(actionKey)}">${esc(action)}</button>` : ''}</div></div>
    ${body}</div>`;
}

function ring(value, total) {
  const r = 70, c = 2 * Math.PI * r, k = total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  return `<svg viewBox="0 0 180 180" class="s-ring"><circle cx="90" cy="90" r="${r}" class="track"/><circle cx="90" cy="90" r="${r}" class="val ${value > total && total > 0 ? 'over' : ''}" style="stroke-dasharray:${c};stroke-dashoffset:${c * (1 - k)}"/></svg>`;
}

function heroCard(t, showMacros) {
  const bar = (label, v, target) => {
    const f = target > 0 ? v / target : 0;
    return `<div class="f-macro"><div class="row-between"><span>${label}</span><span class="small muted">${F.gramsBare(v)} / ${F.gramsBare(target)} g${f > 1 ? `  +${Math.trunc((f - 1) * 100)}%` : ''}</span></div><div class="m-bbar"><i style="width:${Math.min(100, f * 100)}%"></i></div></div>`;
  };
  const body = `<div class="s-fuel-body">
      <div class="s-ring-wrap">${ring(t.eatenKcal, t.hasBudget ? t.allowanceKcal : 0)}<div class="s-ring-num"><span class="eyebrow">${!t.hasBudget ? 'NO TARGET' : t.remainingKcal >= 0 ? 'LEFT' : 'OVER'}</span><b>${t.hasBudget ? F.int(Math.abs(t.remainingKcal)) : '—'}</b><span class="muted">${t.hasBudget ? 'kcal' : ''}</span></div></div>
      <div class="s-fuel-nums"><div><span class="eyebrow">BUDGET</span><b>${t.hasBudget ? F.int(t.budgetKcal) : '—'}</b></div><div><span class="eyebrow">EATEN</span><b>${F.int(t.eatenKcal)}</b></div><div><span class="eyebrow">${t.addsWorkout ? 'BURNED +' : 'BURNED'}</span><b>${F.int(t.burnedKcal)}</b></div></div>
    </div>
    ${showMacros && t.hasBudget ? bar('Protein', t.proteinDg, t.proteinTargetDg) + bar('Carbs', t.carbsDg, t.carbsTargetDg) + bar('Fat', t.fatDg, t.fatTargetDg) : ''}
    ${t.hasBudget ? '' : '<div class="small muted" style="margin-top:10px">Click Targets: your height, weight, age and goal are all it needs to work out a daily calorie budget.</div>'}`;
  return card('hero', '', body, { eyebrow: F.relativeDay(t.dayMillis).toUpperCase(), action: 'TARGETS', actionKey: 'targets' });
}

function weekCard() {
  const bars = weekBars(log(), selectedDay);
  const total = bars.reduce((a, b) => a + b.seconds, 0);
  const max = Math.max(3600, ...bars.map(b => b.seconds));
  return card('week', 'This week', `<div class="s-bars">${bars.map(b => `<button class="s-bar ${b.isToday ? 'today' : ''} ${b.dayMillis === sod(selectedDay) ? 'sel' : ''} ${b.planned && !b.seconds ? 'planned' : ''}" data-day="${b.dayMillis}" title="${esc(F.longDay(b.dayMillis))}">
      <span class="s-bar-g">${esc(b.glyphs[0] || '')}</span><div class="cap"><i style="--h:${b.seconds ? Math.max(10, b.seconds / max * 100) : 0}%"></i></div><span>${b.label}</span></button>`).join('')}</div>`,
    { value: total > 0 ? F.duration(total) : 'Nothing yet' });
}

function rowHtml(r) {
  return `<div class="sp-row ${r.dimmed ? 'dim' : ''}" data-kind="${r.kind}" data-id="${esc(r.id)}" tabindex="0">
    ${r.tick ? `<button class="sp-tick ${r.tick === 'done' ? 'on' : ''}" data-tick aria-label="Done">${r.tick === 'done' ? '✓' : ''}</button>` : ''}
    ${r.glyph || ''}<div class="sp-row-t"><b>${esc(r.title)}</b>${r.subtitle ? `<span class="small muted">${esc(r.subtitle)}</span>` : ''}</div>
    ${r.value ? `<div class="sp-row-v"><b>${esc(r.value)}</b>${r.subvalue ? `<span class="small muted">${esc(r.subvalue)}</span>` : ''}</div>` : ''}</div>`;
}
const group = (key, title, rows, { eyebrow = '', value = '', action = '', actionKey = '', empty = '' } = {}) =>
  card(key, title, rows.length ? `<div class="sp-rows">${rows.map(rowHtml).join('')}</div>` : empty ? `<div class="small muted sp-empty">${esc(empty)}</div>` : '', { eyebrow, value, action, actionKey });

function planSubtitle(p) {
  const parts = [];
  if (p.targetSets > 0) parts.push(`${F.setsByReps(p.targetSets, p.targetReps)} sets`);
  if (p.targetMinutes > 0) parts.push(`${p.targetMinutes} min`);
  if (p.targetMeters > 0) parts.push(F.distance(p.targetMeters));
  if (p.note) parts.push(p.note);
  return parts.join('  ·  ');
}
function sessionRow(s) {
  const l = log(), d = disciplineOf(l, s.disciplineId), t = sessionTotals(s, l);
  const parts = [];
  if (s.durationSeconds > 0) parts.push(F.duration(s.durationSeconds));
  if (s.distanceMeters > 0) parts.push(F.distance(s.distanceMeters));
  if (t.setsPlanned > 0) parts.push(`${t.setsDone} of ${t.setsPlanned} sets`);
  if (t.volumeGrams > 0) parts.push(F.volume(t.volumeGrams));
  if (s.rpe > 0) parts.push(`RPE ${s.rpe}`);
  return { kind: 'session', id: s.id, glyph: glyphHtml(d), title: s.title || d?.name || 'Training', subtitle: parts.join('  ·  '), value: t.kcal > 0 ? F.int(t.kcal) : '', subvalue: t.kcal > 0 ? 'kcal' : '' };
}

function waterCard(t) {
  const target = Math.max(1, Math.min(12, Math.round(t.waterTargetMl / GLASS)));
  const cups = Math.floor(t.waterMl / GLASS);
  return card('water', 'Water', `<div class="f-glasses">${Array.from({ length: Math.max(target, cups) }, (_, i) => `<button class="${i < cups ? 'on' : ''}" data-cups="${i + 1}" title="${(i + 1) * GLASS} ml"></button>`).join('')}</div>
    <div class="row" style="gap:8px;margin-top:12px"><button class="btn ghost" data-water="-250">− 250 ml</button><button class="btn" data-water="250">+ 250 ml</button><button class="btn" data-water="500">+ 500 ml</button></div>`,
  { value: `${F.water(t.waterMl)} of ${F.water(t.waterTargetMl)}` });
}

function weightCard() {
  const l = log();
  const newest = [...l.weighIns].sort((a, b) => b.dateMillis - a.dateMillis)[0];
  const trend = weightTrendGramsPerWeek(l.weighIns);
  const txt = trend == null && l.weighIns.length < 3 ? 'Three weigh-ins across four days and this starts showing a trend rather than a number.'
    : trend == null ? '' : Math.abs(trend) < 50 ? 'Holding steady.' : trend < 0 ? `${F.kg(-trend)} a week, down.` : `${F.kg(trend)} a week, up.`;
  const val = newest ? F.kg(newest.grams) : l.profile.weightGrams > 0 ? F.kg(l.profile.weightGrams) : '—';
  return card('weight', '', `<div class="sp-weight"><b>${val}</b><span class="small muted">${esc(txt)}</span></div>`, { eyebrow: 'BODY WEIGHT', action: 'WEIGH IN', actionKey: 'weigh' });
}

function sleepCard() {
  const l = log();
  const night = l.sleep.filter(x => sod(x.dateMillis) === sod(selectedDay)).sort((a, b) => b.totalMinutes - a.totalMinutes)[0];
  const from = addDaysMs(sod(selectedDay), -6);
  const week = l.sleep.filter(x => x.dateMillis >= from && x.dateMillis <= sod(selectedDay) + 864e5 - 1);
  const rows = [];
  if (night) rows.push({ kind: 'ro', id: 'night', title: 'Last night', subtitle: night.deepMinutes || night.remMinutes || night.lightMinutes ? `Deep ${F.duration(night.deepMinutes * 60)} · REM ${F.duration(night.remMinutes * 60)} · Light ${F.duration(night.lightMinutes * 60)}` : '', value: F.duration(night.totalMinutes * 60) });
  if (week.length) rows.push({ kind: 'ro', id: 'avg', title: '7-day average', value: F.duration(Math.trunc(week.reduce((a, x) => a + x.totalMinutes, 0) / week.length) * 60), dimmed: true });
  return group('sleep', 'Sleep', rows, { value: night ? F.duration(night.totalMinutes * 60) : '', empty: 'No sleep imported yet. Connections brings it in from your watch.' });
}

// ================================================================== the lenses
function buildToday() {
  const l = log(), t = dayTotals(l, selectedDay);
  const plan = planFor(l, selectedDay), byTask = trainingTasks(getState(), l);
  const out = [heroCard(t, false), weekCard(),
    group('g:plan', F.longDay(selectedDay), plan.map(p => {
      const d = disciplineOf(l, p.disciplineId), done = planItemDone(l, p, selectedDay) || taskMatches(byTask, l, p, selectedDay);
      return { kind: 'todayplan', id: p.id, glyph: glyphHtml(d), title: p.title || d?.name || '', subtitle: planSubtitle(p), tick: done ? 'done' : 'open', dimmed: done };
    }), { eyebrow: 'PLANNED', action: 'PLAN', actionKey: 'toplan', empty: 'Nothing planned for this day. Rest is a plan too.' }),
    group('g:sessions', 'Training', t.sessions.map(sessionRow), { eyebrow: 'DONE', value: t.trainedMinutes > 0 ? F.duration(t.trainedMinutes * 60) : '', action: '+ ADD', actionKey: 'addsession', empty: 'Nothing logged yet. Click a planned line above to start it with everything already filled in.' }),
    sleepCard(), waterCard(t)];
  const summary = summarise(l, rangeFor('WEEK')), fuel = fuelSummary(l, rangeFor('WEEK'));
  const tip = insight(l, summary, fuel, streakDays(l));
  if (tip) out.push(card('insight', '', `<div class="m-insight">${esc(tip)}</div>`));
  if (!l.sessions.length && !l.foodEntries.length) out.push(`<div class="card pad sp-emptycard" data-rise><div class="t1">Nothing here yet</div><div class="muted">Two buttons at the top: one logs training, one logs food. Set your numbers under Targets and the calorie ring starts counting.</div></div>`);
  return out;
}

const hm = min => `${String(Math.trunc(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const toMin = v => { const m = /^(\d{1,2}):(\d{2})$/.exec(v || ''); return m ? Math.min(1439, +m[1] * 60 + +m[2]) : -1; };
const timeHtml = p => `<span class="sp-time">${(p.startMinute ?? -1) >= 0 ? `<b>${hm(p.startMinute)}</b>${(p.endMinute ?? -1) > p.startMinute ? `<i>– ${hm(p.endMinute)}</i>` : ''}` : ''}</span>`;

function buildPlan() {
  const l = log(), today = calDow(Date.now());
  return [`<div class="eyebrow sp-section">YOUR WEEK · HOUR BY HOUR · REPEATS EVERY WEEK</div>`,
    `<div class="sp-plan sp-week">${WEEK_DAYS.map(dow => {
      const items = planForWeekday(l, dow);
      const rows = items.map(p => {
        const d = p.disciplineId ? disciplineOf(l, p.disciplineId) : null;
        return rowHtml({ kind: 'plan', id: p.id, glyph: timeHtml(p) + (d ? glyphHtml(d) : ''), title: p.title || d?.name || '', subtitle: d ? planSubtitle(p) : p.note || '', dimmed: p.active === false });
      }).join('');
      // QUICK ADD: type the hour, it jumps to the end hour, then to the words; Enter adds the line.
      const quick = `<div class="sp-quick" data-quick="${dow}"><input class="sp-qt" data-q="from" placeholder="08:00" inputmode="numeric" maxlength="5"><span>–</span><input class="sp-qt" data-q="to" placeholder="09:00" inputmode="numeric" maxlength="5"><input class="sp-qw" data-q="what" placeholder="Walk, work, gym… Enter"></div>`;
      return card(`plan:${dow}`, F.weekdayLong(dow), `${rows ? `<div class="sp-rows">${rows}</div>` : ''}${quick}`, { eyebrow: dow === today ? 'TODAY' : '', action: '+', actionKey: `plan-add:${dow}` });
    }).join('')}</div>`,
    card('insight', '', '<div class="m-insight">Type a time, the end time and what it is, then Enter. "gym", "run" or any sport name counts as training; anything else is just your day. Click a line to change it, right-click to remove it.</div>')];
}

/** A time box that writes itself: 0859 -> 08:59, 9 -> 09:.., and jumps on when full. */
function timeBox(inp, next) {
  inp.addEventListener('input', () => {
    let v = inp.value.replace(/\D/g, '').slice(0, 4);
    if (v.length === 1 && +v > 2) v = '0' + v;
    if (v.length >= 3 && +v.slice(2, 3) > 5) v = v.slice(0, 2);
    if (v.length >= 2 && +v.slice(0, 2) > 23) v = '23' + v.slice(2);
    inp.value = v.length > 2 ? `${v.slice(0, 2)}:${v.slice(2)}` : v;
    if (v.length === 4) next?.focus();
  });
}

/** One line from the quick row: a sport if the words name one, else a plain part of the day. */
function quickAdd(dow, row) {
  const q = k => row.querySelector(`[data-q="${k}"]`);
  const what = q('what').value.trim();
  if (!what) return q('what').focus();
  const pad = v => v.length === 2 ? v + ':00' : v;
  const from = toMin(pad(q('from').value)), to = toMin(pad(q('to').value));
  const l = log();
  const d = l.disciplines.find(x => x.name.toLowerCase() === what.toLowerCase()) || l.disciplines.find(x => what.toLowerCase().startsWith(x.name.toLowerCase()));
  update(x => { x.sport.plan.push(newPlanItem({ dayOfWeek: dow, disciplineId: d?.id || '', title: what, sortOrder: l.plan.filter(p => p.dayOfWeek === dow).length,
    startMinute: from, endMinute: from >= 0 && to > from ? to : -1, targetMinutes: d && from >= 0 && to > from ? to - from : 0 })); });
  play('tap');
  // the next line usually starts where this one ended
  requestAnimationFrame(() => { const r = document.querySelector(`.page.target [data-quick="${dow}"]`) || document.querySelector(`[data-quick="${dow}"]`); if (!r) return; const f = r.querySelector('[data-q="from"]'); if (to > from) f.value = hm(to); f.focus(); f.select(); });
}

function buildFood() {
  const l = log(), t = dayTotals(l, selectedDay);
  const out = [heroCard(t, true)];
  const recents = l.foods.filter(f => f.useCount > 0).sort((a, b) => (b.lastUsedAt - a.lastUsedAt) || (b.useCount - a.useCount)).slice(0, 10);
  if (recents.length) out.push(card('chips', '', `<div class="chips sp-again">${recents.map(f => {
    const last = l.foodEntries.filter(e => e.foodItemId === f.id).sort((a, b) => b.createdAt - a.createdAt)[0];
    const g = last?.grams || f.servingGrams || 100;
    return `<button class="chip" data-again="${esc(f.id)}" data-g="${g}"><b>${esc(f.name)}</b> <span class="muted">${Math.trunc(f.kcalPer100 * g / 100)} kcal</span></button>`;
  }).join('')}</div>`, { eyebrow: 'AGAIN · ONE CLICK' }));
  ['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK'].forEach(meal => {
    const entries = t.entries.filter(e => e.meal === meal).sort((a, b) => a.createdAt - b.createdAt);
    out.push(group(`g:meal:${meal}`, MEAL_LABEL[meal], entries.map(e => ({ kind: 'food', id: e.id, title: e.name,
      subtitle: `${e.grams > 0 ? `${e.grams} g   ` : ''}P ${F.gramsBare(e.proteinDg || 0)}  C ${F.gramsBare(e.carbsDg || 0)}  F ${F.gramsBare(e.fatDg || 0)}`, value: F.int(e.kcal), subvalue: 'kcal' })),
    { value: entries.length ? F.kcal(entries.reduce((a, e) => a + e.kcal, 0)) : '', action: '+ ADD', actionKey: `meal-add:${meal}` }));
  });
  out.push(waterCard(t), weightCard());
  return out;
}

function dotsCard() {
  if (!isPro()) return card('dots', '', `<div class="t1">Your strength score is Pro</div><div class="muted" style="margin:6px 0 12px">Keep logging squat, bench and deadlift for free. Pro turns them into one DOTS score you can compare at any body weight.</div><button class="btn solid" data-act="unlock">See what Pro adds</button>`, { eyebrow: 'HOW STRONG YOU ARE · DOTS' });
  const r = dots(log());
  const lifts = [['SQUAT', 'Squat'], ['BENCH', 'Bench'], ['DEADLIFT', 'Deadlift']];
  const footer = !Object.keys(r.lifts).length ? 'Log a squat, a bench press and a deadlift with weight, and this meter shows how strong you are.'
    : r.bodyWeightGrams <= 0 ? 'Add your body weight - DOTS measures strength relative to it.'
    : `${r.partial ? `Missing: ${r.missing.map(x => x.toLowerCase()).join(', ')}. Log it and your score goes up.` : r.next ? `${Math.max(1, Math.ceil(r.next[0][0] - r.score))} DOTS to ${r.next[0][1]} - about +${F.kg(r.next[1])} on your total.` : 'Top of the scale. The only thing left to beat is your own number.'}
      Best estimated 1RM per lift, last 6 months · body weight ${F.kg(r.bodyWeightGrams)}`;
  const k = r.score == null ? 0 : Math.min(1, r.score / DOTS_MAX);
  return card('dots', '', `
    <div class="sp-dots"><div class="sp-dots-score"><b>${r.score == null ? '—' : (Math.round(r.score * 10) / 10).toFixed(1).replace('.', ',')}</b><span class="muted">${r.tier ? esc(r.partial ? `${r.tier} · partial` : r.tier) : ''}</span></div>
      <div class="sp-dots-scale"><div class="sp-dots-track"><i style="width:${k * 100}%"></i>${DOTS_TIERS.slice(1).map(tt => `<em style="left:${tt[0] / DOTS_MAX * 100}%" title="${tt[1]}"></em>`).join('')}</div>
        <div class="sp-dots-tiers">${DOTS_TIERS.map(tt => `<span style="left:${tt[0] / DOTS_MAX * 100}%">${tt[1]}</span>`).join('')}</div></div>
      <div class="sp-dots-lifts">${lifts.map(([key, l]) => `<div><span class="eyebrow">${l.toUpperCase()}</span><b>${r.lifts[key] ? F.kg(r.lifts[key].oneRepMaxGrams) : '—'}</b></div>`).join('')}<div><span class="eyebrow">TOTAL</span><b>${r.totalGrams > 0 ? F.kg(r.totalGrams) : '—'}</b></div></div>
      <div class="small muted" style="white-space:pre-line">${esc(footer)}</div>
      ${r.bodyWeightGrams <= 0 && Object.keys(r.lifts).length ? '<button class="btn" data-act="weigh">Weigh in</button>' : ''}</div>`,
  { eyebrow: 'HOW STRONG YOU ARE · DOTS', action: 'WHAT IS THIS?', actionKey: 'dotsinfo' });
}

function buildStats() {
  const l = log();
  const out = [dotsCard()];
  if (period !== 'WEEK' && !isPro()) {
    out.push(card('locked', '', `<div class="t1">The ${PERIOD_LABEL[period].toLowerCase()} is Pro</div><div class="muted" style="margin:6px 0 12px">The week is free and always will be - it is the whole log, not a sample. Pro is where the longer spans turn a log into an answer: progression, load, whether the scale agrees with the arithmetic.</div><button class="btn solid" data-act="unlock">See what Pro adds</button>`));
    return out;
  }
  const r = rangeFor(period, Date.now(), offset);
  const summary = summarise(l, r), streak = streakDays(l), cons = consistencyPercent(l, r);
  if (document.documentElement.dataset.look === 'pro') return out.concat(proSections(r, summary, streak, cons));
  const tile = (k, v) => `<div class="m-metric"><span class="eyebrow">${k}</span><b>${v}</b></div>`;
  out.push(card('stats', '', `<div class="m-metrics">${tile('SESSIONS', F.int(summary.sessions))}${tile('DAYS', F.int(summary.activeDays))}${tile('TIME', summary.seconds > 0 ? F.duration(summary.seconds) : '—')}${tile('VOLUME', summary.volumeGrams > 0 ? F.volume(summary.volumeGrams) : '—')}${tile('DISTANCE', summary.meters > 0 ? F.distance(summary.meters) : '—')}${tile('BURNED', summary.kcal > 0 ? F.int(summary.kcal) : '—')}</div>
    <div class="small muted" style="margin-top:10px">${streak === 0 ? 'No streak running.' : `${streak} day streak.`}  Trained on ${cons}% of the days in this period.${summary.avgRpeTenths > 0 ? `  Average effort ${Math.trunc(summary.avgRpeTenths / 10)},${summary.avgRpeTenths % 10}/10.` : ''}</div>`,
  { eyebrow: period === 'ALL' ? 'EVERYTHING RECORDED' : `${PERIOD_LABEL[period].toUpperCase()} · ${r.label.toUpperCase()}` }));
  const maxS = Math.max(1, ...summary.slices.map(x => x.seconds));
  out.push(card('bars:BREAKDOWN', 'By sport', summary.slices.length ? summary.slices.map(x => `<div class="m-catrow" style="grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) auto"><span>${glyphHtml(x.discipline)}${esc(x.discipline.name)}</span><span class="m-catbar"><i style="width:${x.seconds / maxS * 100}%"></i></span><b>${F.duration(x.seconds)}  ·  ${x.sessions}×</b></div>`).join('') : '<div class="small muted">Nothing trained in this period.</div>', { eyebrow: 'WHERE THE TIME WENT' }));
  out.push(weekCard());
  out.push(group('g:records', 'Records', records(l).map(x => ({ kind: 'ro', id: x.exerciseName, title: x.exerciseName, subtitle: `${x.bestSetReps} × ${F.kg(x.bestSetLoadGrams)}  ·  ${F.relativeDay(x.dateMillis)}`, value: F.kg(x.oneRepMaxGrams), subvalue: 'est. 1RM' })),
    { eyebrow: 'BEST ESTIMATED 1RM', empty: 'Log a few loaded sets and your estimated maxes appear here.' }));
  const fuel = fuelSummary(l, r);
  const kg = Math.trunc(l.profile.weightGrams / 1000);
  const perKg = kg > 0 && fuel.avgProteinDg > 0 ? Math.trunc(fuel.avgProteinDg * 10 / kg) : 0;
  out.push(group('g:eating', 'Eating', fuel.isEmpty ? [] : [
    { kind: 'ro', id: 'k', title: 'Calories a day', subtitle: `against a ${F.int(fuel.targetKcal)} target`, value: F.int(fuel.avgKcal), subvalue: 'avg' },
    { kind: 'ro', id: 'p', title: 'Protein a day', subtitle: perKg ? `${Math.trunc(perKg / 100)},${Math.trunc((perKg % 100) / 10)} g per kg of body weight` : '', value: F.gramsBare(fuel.avgProteinDg), subvalue: 'g' },
    { kind: 'ro', id: 'c', title: 'Carbs a day', value: F.gramsBare(fuel.avgCarbsDg), subvalue: 'g' },
    { kind: 'ro', id: 'f', title: 'Fat a day', value: F.gramsBare(fuel.avgFatDg), subvalue: 'g' },
    { kind: 'ro', id: 't', title: 'Days on target', subtitle: 'within 10% of the budget', value: F.int(fuel.onTargetDays), subvalue: `of ${fuel.daysLogged}` },
    { kind: 'ro', id: 'w', title: 'Water a day', value: F.water(fuel.avgWaterMl), subvalue: 'avg' }
  ], { eyebrow: 'FUEL', value: fuel.isEmpty ? "" : `${fuel.daysLogged} day${fuel.daysLogged === 1 ? "" : "s"} logged`, empty: 'No meals logged in this period.' }));
  out.push(weightCard());
  const tip = insight(l, summary, fuel, streak);
  if (tip) out.push(card('insight', '', `<div class="m-insight">${esc(tip)}</div>`));
  return out;
}

// ---------- Stats under the Pro look (SportProPanel) ----------
function raceSvg(now, before, labels, fmt) {
  const W = 620, H = 190, T = 14, B = 22, n = Math.max(now.length, before.length);
  const max = Math.max(30, ...now, ...before);
  const x = i => 6 + (i * (W - 12)) / Math.max(1, n - 1), y = v => T + (H - T - B) * (1 - v / max);
  const path = a => a.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const every = Math.ceil(n / 8), last = now.length - 1;
  return `<svg viewBox="0 0 ${W} ${H}" class="mp-race">${before.length > 1 ? `<path d="${path(before)}" class="before"/>` : ''}<path d="${path(now)}" class="now"/>
    ${last >= 0 ? `<circle cx="${x(last)}" cy="${y(now[last])}" r="4" class="now-dot"/><text x="${Math.min(W - 50, x(last) + 8)}" y="${y(now[last]) - 8}" class="ax">${esc(fmt(now[last]))}</text>` : ''}
    ${labels.map((l, i) => (i % every === 0 || i === labels.length - 1) ? `<text x="${x(i)}" y="${H - 5}" class="ax" text-anchor="middle">${esc(l)}</text>` : '').join('')}</svg>`;
}
const meter = k => `<div class="mp-meter"><i style="width:${Math.round(Math.max(0, Math.min(1, k)) * 100)}%"></i></div>`;
function proSections(r, summary, streak, cons) {
  const l = log(), now = Date.now();
  const prev = { WEEK: 'last week', MONTH: 'last month', YEAR: 'last year', ALL: 'before' }[period];
  const tile = (k, v, d, g = '') => `<div class="mp-tile"><span class="eyebrow">${k}</span><b>${v}</b>${d ? `<span class="small muted">${esc(d)}</span>` : ''}${g}</div>`;
  const sec = (key, title, html) => `<div class="card pad sp-card" data-card="pro:${key}" data-rise><div class="mp"><div class="mp-h">${title}</div>${html}</div></div>`;
  const out = [];
  const acwr = acwrHundredths(l, now);
  if (acwr != null) out.push(sec('readiness', 'READINESS', `<div class="mp-tile wide"><span class="eyebrow">ACUTE : CHRONIC LOAD</span><b class="big">${Math.trunc(acwr / 100)},${String(acwr % 100).padStart(2, '0')}</b><span class="small muted">${esc(acwrVerdict(acwr))}</span>
    <div class="sp-acwr"><i class="band" style="left:40%;width:25%"></i><i class="mark" style="left:${Math.min(100, acwr / 2)}%"></i><span style="left:40%">0,8</span><span style="left:65%">1,3</span></div>
    <span class="small muted">This week's load against the month you have adapted to. 0,8-1,3 is the band the work is absorbed in.</span></div>`));
  const rc = race(l, period, offset, now);
  if (rc.now.length >= 2) {
    const gap = rc.nowTotalMinutes - rc.beforeTotalMinutes;
    const cap = rc.beforeTotalMinutes <= 0 ? `Nothing in the ${prev} to measure against yet.` : Math.abs(gap) < 5 ? `Level with the ${prev}, to the minute.` : gap > 0 ? `${F.duration(gap * 60)} ahead of the ${prev} at this point in it.` : `${F.duration(-gap * 60)} behind the ${prev} at this point in it.`;
    out.push(sec('pace', 'PACE', `<div class="mp-tile wide"><span class="eyebrow">${PERIOD_LABEL[period].toUpperCase()} VS ${prev.toUpperCase()}</span>${raceSvg(rc.now, rc.before, rc.labels, v => F.duration(Math.trunc(v) * 60))}<span class="small muted">${esc(cap)}</span><span class="mp-legend"><i class="now"></i>NOW <i class="before"></i>${prev.toUpperCase()}</span></div>`));
  }
  out.push(sec('dose', 'DOSE', `<div class="mp-row">${tile('TIME UNDER LOAD', summary.seconds > 0 ? F.duration(summary.seconds) : '—', `${summary.sessions} sessions on ${summary.activeDays} days`)}${tile('VOLUME MOVED', summary.volumeGrams > 0 ? F.volume(summary.volumeGrams) : '—', summary.setsDone > 0 ? `${summary.setsDone} sets · ${F.int(summary.reps)} reps` : 'no loaded work')}</div>
    <div class="mp-row">${tile('DISTANCE', summary.meters > 0 ? F.distance(summary.meters) : '—', summary.kcal > 0 ? `${F.int(summary.kcal)} kcal burned` : '')}${tile('STREAK', streak > 0 ? `${streak} day${streak === 1 ? '' : 's'}` : '—', `trained ${cons}% of this period`)}</div>`));
  const wd = WEEK_DAYS.map(dow => [F.weekdayShort(dow), Math.trunc(l.sessions.filter(s => s.dateMillis >= r.start && s.dateMillis < r.end && calDow(s.dateMillis) === dow).reduce((a, s) => a + s.durationSeconds, 0) / 60)]);
  if (wd.some(x => x[1] > 0)) {
    const max = Math.max(1, ...wd.map(x => x[1])), avg = wd.reduce((a, x) => a + x[1], 0) / 7, busy = wd.reduce((a, x) => (x[1] > a[1] ? x : a));
    out.push(sec('week', 'THE WEEK YOU ACTUALLY TRAIN', `<div class="mp-tile wide"><span class="eyebrow">MINUTES BY WEEKDAY</span>
      <div class="mp-caps">${wd.map(([d, m]) => `<div class="mp-cap ${d === busy[0] ? 'hi' : ''}"><span class="small muted">${m ? `${m}'` : ''}</span><span class="mp-cap-track"><i style="height:${m / max * 100}%"></i></span><span class="eyebrow">${d.toUpperCase()}</span></div>`).join('')}<em class="mp-avg" style="bottom:calc(22px + ${(avg / max) * 100}% * .72)">AVG</em></div>
      <span class="small muted">${busy[0]} is your day. Empty days: ${wd.filter(x => !x[1]).length} of seven - a rest schedule if you chose it, a hole if you didn't.</span></div>`));
  }
  if (summary.slices.length) {
    const max = Math.max(1, ...summary.slices.map(x => x.seconds));
    const cap = summary.slices.length === 1 ? `Everything was ${summary.slices[0].discipline.name.toLowerCase()}. One sport is a specialism or a rut, and the difference is whether it was the plan.` : `${summary.slices[0].discipline.name} took ${summary.seconds ? Math.trunc(summary.slices[0].seconds * 100 / summary.seconds) : 0}% of the time.`;
    out.push(sec('split', 'SPLIT', `<div class="mp-tile wide"><span class="eyebrow">TIME BY SPORT</span><div class="mp-rank">${summary.slices.map(x => `<div class="mp-rk"><span class="mp-rk-l">${glyphHtml(x.discipline)}${esc(x.discipline.name)}</span><span class="mp-rk-bar"><i style="width:${x.seconds / max * 100}%"></i></span><span class="mp-rk-v">${F.duration(x.seconds)}</span><span class="small muted">${summary.seconds ? Math.trunc(x.seconds * 100 / summary.seconds) : 0}%</span></div>`).join('')}</div><span class="small muted">${esc(cap)}</span></div>`));
  }
  const grid = consistencyDays(l, r, now);
  if (grid.length >= 7) out.push(sec('grid', 'EVERY DAY OF IT', `<div class="mp-tile wide"><span class="eyebrow">TRAINED / PLANNED / REST</span><div class="sp-grid7">${grid.map(g => `<i class="${g.trained ? 'on' : g.planned ? 'pl' : ''}" style="${g.trained ? `opacity:${0.35 + g.pct / 100 * 0.65}` : ''}" title="${esc(F.longDay(g.day))}"></i>`).join('')}</div><span class="small muted">A total hides the shape of a habit. Two blank columns in a row is a fortnight you will not get back.</span></div>`));
  const en = energyBalance(l, r, now);
  if (en) {
    const sk = g => (Math.abs(g) < 50 ? 'Steady' : `${g > 0 ? '+' : '−'}${F.kg(Math.abs(g))}`);
    const gap = en.measuredGramsPerWeek == null ? null : en.measuredGramsPerWeek - en.predictedGramsPerWeek;
    const verdict = gap == null ? '' : Math.abs(gap) < 200 ? 'Prediction and scale agree. The log is accurate - trust the numbers above.' : gap > 0 ? `The scale is ${F.kg(Math.abs(gap))} a week above what the balance predicts. Usually that is portions being under-counted.` : `The scale is falling ${F.kg(Math.abs(gap))} a week faster than the balance predicts. Either the training burns more than estimated, or not everything eaten is logged the other way.`;
    out.push(sec('energy', 'ENERGY VERDICT', `<div class="mp-tile wide"><span class="eyebrow">DAILY BALANCE</span><b class="big">${en.balanceKcal > 0 ? '+' : ''}${F.int(en.balanceKcal)}</b><span class="small muted">Eating ${F.int(en.avgIntakeKcal)} against ${F.int(en.maintenanceKcal)} at rest plus ${F.int(en.avgBurnKcal)} trained, over ${en.daysLogged} logged days.</span></div>
      <div class="mp-row">${tile('THE MATHS SAYS', sk(en.predictedGramsPerWeek), 'a week, at this balance')}${tile('THE SCALE SAYS', en.measuredGramsPerWeek == null ? '—' : sk(en.measuredGramsPerWeek), en.measuredGramsPerWeek == null ? 'three weigh-ins over four days' : 'a week, measured')}</div>
      ${verdict ? `<div class="mp-tile wide"><span class="eyebrow">WHAT THE GAP MEANS</span><span class="small">${esc(verdict)}</span></div>` : ''}`));
  }
  const fuel = fuelSummary(l, r, now);
  if (!fuel.isEmpty) {
    const kg = Math.trunc(l.profile.weightGrams / 1000), tenths = kg > 0 && fuel.avgProteinDg > 0 ? Math.trunc(fuel.avgProteinDg / kg) : 0;
    const pc = tenths <= 0 ? 'not enough logged' : tenths < 16 ? 'under 1,6 - strength work stops paying back' : tenths <= 22 ? 'in the range that builds' : 'past the range that helps';
    out.push(sec('fuel', 'FUEL', `<div class="mp-row">${tile('PROTEIN PER KG', tenths > 0 ? `${Math.trunc(tenths / 10)},${tenths % 10}` : '—', pc, meter(tenths / 22))}${tile('ON TARGET', `${fuel.onTargetDays}/${fuel.daysLogged}`, 'days within 10% of budget', meter(fuel.daysLogged ? fuel.onTargetDays / fuel.daysLogged : 0))}</div>`));
  }
  const recs = records(l, 6);
  if (recs.length) {
    const max = Math.max(1, ...recs.map(x => x.oneRepMaxGrams));
    const cap = l.profile.weightGrams <= 0 ? 'Set your weight and these are shown as multiples of it.' : (() => { const ratio = Math.trunc(recs[0].oneRepMaxGrams * 100 / l.profile.weightGrams); return `${recs[0].exerciseName} is ${Math.trunc(ratio / 100)},${Math.trunc((ratio % 100) / 10)}× your body weight.`; })();
    out.push(sec('strength', 'STRENGTH', `<div class="mp-tile wide"><span class="eyebrow">BEST ESTIMATED 1RM</span><div class="mp-rank">${recs.map(x => `<div class="mp-rk"><span class="mp-rk-l">${esc(x.exerciseName)}</span><span class="mp-rk-bar"><i style="width:${x.oneRepMaxGrams / max * 100}%"></i></span><span class="mp-rk-v">${F.kg(x.oneRepMaxGrams)}</span><span class="small muted">${x.bestSetReps}×${F.kg(x.bestSetLoadGrams)}</span></div>`).join('')}</div><span class="small muted">${esc(cap)}</span></div>`));
  }
  return out;
}

// ================================================================== Arrange (card order per lens)
function cardKeys(html) { return [...html.matchAll(/data-card="([^"]+)"/g)].map(m => m[1]); }
function arranged(cards) {
  const saved = getState().prefs.sportCardOrder?.[view] || [];
  if (!saved.length || view === 'plan') return cards;
  const keyed = cards.map(c => [c.match(/data-card="([^"]+)"/)?.[1] || null, c]);
  const pinned = keyed.filter(([k]) => !k).map(([, c]) => c);
  const withKeys = keyed.filter(([k]) => k);
  const keys = withKeys.map(([k]) => k);
  const out = saved.filter(k => keys.includes(k));
  keys.forEach((k, i) => { if (out.includes(k)) return; const before = keys[i - 1]; const at = before ? out.indexOf(before) + 1 : 0; out.splice(Math.max(0, at), 0, k); });
  const by = new Map(withKeys);
  return [...pinned, ...out.map(k => by.get(k))];
}
const CARD_NAME = { hero: 'Calories', week: 'The week', water: 'Water', weight: 'Body weight', insight: 'Tip', chips: 'Again · one click', dots: 'Strength (DOTS)', stats: 'Summary', 'bars:BREAKDOWN': 'By sport', 'g:records': 'Records', 'g:eating': 'Eating', 'g:plan': 'Planned', 'g:sessions': 'Training', sleep: 'Sleep', locked: 'Locked' };
function arrangeSheet(cards) {
  let keys = arranged(cards).map(c => c.match(/data-card="([^"]+)"/)?.[1]).filter(Boolean);
  const nameOf = k => CARD_NAME[k] || (k.startsWith('g:meal:') ? MEAL_LABEL[k.slice(7)] : k.startsWith('pro:') ? k.slice(4).toUpperCase() : k);
  openSheet((el, close) => {
    const draw = () => {
      el.innerHTML = `<h2>Arrange</h2><p class="muted" style="margin:0 0 10px">Drag ≡ to put them in your order. Right-clicking any card opens this too.</p>
        <div class="sp-arr">${keys.map((k, i) => `<div class="sp-arr-row" draggable="true" data-i="${i}"><span class="sp-arr-h">≡</span><span>${esc(nameOf(k))}</span><span class="grow"></span><button class="textbtn" data-mv="-1" data-i="${i}" ${i === 0 ? 'disabled' : ''}>↑</button><button class="textbtn" data-mv="1" data-i="${i}" ${i === keys.length - 1 ? 'disabled' : ''}>↓</button></div>`).join('')}</div>
        <div class="actions"><button class="btn ghost" data-v="reset" style="margin-right:auto">Reset</button><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Done</button></div>`;
      let from = -1;
      el.querySelectorAll('.sp-arr-row').forEach(r => {
        r.ondragstart = () => { from = +r.dataset.i; r.classList.add('drag'); };
        r.ondragover = e => { e.preventDefault(); r.classList.add('over'); };
        r.ondragleave = () => r.classList.remove('over');
        r.ondrop = e => { e.preventDefault(); const to = +r.dataset.i; if (from >= 0 && from !== to) { const [k] = keys.splice(from, 1); keys.splice(to, 0, k); } draw(); };
      });
      el.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => { const i = +b.dataset.i, j = i + (+b.dataset.mv); [keys[i], keys[j]] = [keys[j], keys[i]]; draw(); });
      el.querySelector('[data-v="0"]').onclick = () => close();
      el.querySelector('[data-v="1"]').onclick = () => { update(x => { x.prefs.sportCardOrder = { ...(x.prefs.sportCardOrder || {}), [view]: keys }; }); close(); };
      el.querySelector('[data-v="reset"]').onclick = () => { update(x => { const o = { ...(x.prefs.sportCardOrder || {}) }; delete o[view]; x.prefs.sportCardOrder = o; }); close(); };
    };
    draw();
  }, { width: 520 });
}

// ================================================================== sheets
function sessionSheet(existing = null, fromPlan = null) {
  const l0 = log();
  const discs = [...l0.disciplines].sort(byOrder);
  if (!discs.length) return;
  let disciplineId = existing?.disciplineId || fromPlan?.disciplineId || discs[0].id;
  if (!discs.some(d => d.id === disciplineId)) disciplineId = discs[0].id;
  let dateMillis = existing?.dateMillis || (sod(selectedDay) === sod(Date.now()) ? Date.now() : sod(selectedDay) + 12 * 36e5);
  let rpe = existing?.rpe || 0;
  const sets = existing ? JSON.parse(JSON.stringify(existing.sets || [])) : [];
  if (!existing && fromPlan) {
    const exs = (fromPlan.exerciseIds || []).map(id => l0.exercises.find(e => e.id === id)).filter(Boolean);
    const n = Math.min(30, Math.max(0, fromPlan.targetSets));
    if (n > 0) for (let i = 0; i < n; i++) { const e = exs[i % Math.max(1, exs.length)]; sets.push({ id: crypto.randomUUID(), exerciseId: e?.id || '', exerciseName: e?.name || '', reps: fromPlan.targetReps, loadGrams: 0, holdSeconds: 0, done: false, toFailure: false }); }
    else exs.forEach(e => sets.push({ id: crypto.randomUUID(), exerciseId: e.id, exerciseName: e.name, reps: 0, loadGrams: 0, holdSeconds: 0, done: false, toFailure: false }));
  }
  const startMeters = existing?.distanceMeters || fromPlan?.targetMeters || 0;
  const f = {
    title: existing?.title ?? fromPlan?.title ?? '', note: existing?.note || '',
    minutes: existing?.durationSeconds > 0 ? String(Math.floor(existing.durationSeconds / 60)) : fromPlan?.targetMinutes > 0 ? String(fromPlan.targetMinutes) : '',
    km: startMeters > 0 ? (startMeters % 1000 === 0 ? String(startMeters / 1000) : `${Math.floor(startMeters / 1000)},${Math.floor((startMeters % 1000) / 100)}`) : ''
  };
  openSheet((el, close) => {
    const cur = () => disciplineOf(log(), disciplineId);
    const draw = () => {
      const l = log(), d = cur(), kind = d?.kind || 'STRENGTH';
      const mins = F.parseInt(f.minutes);
      const kcal = burnKcal(d?.metTenths || 0, l.profile.weightGrams, mins * 60);
      const burn = l.profile.weightGrams <= 0 ? 'Add your weight in Targets and this page will work out what a session burns.' : kcal <= 0 ? 'Minutes make the calorie estimate. Without them there is nothing to burn.' : `${d?.name || ''}, ${mins} min: about ${F.kcal(kcal)}.`;
      const vol = sets.reduce((a, x) => a + setVolumeGrams(x, l.profile.weightGrams), 0);
      el.innerHTML = `<div class="row-between"><h2>${existing ? 'Edit training' : 'Log training'}</h2><button class="chip" data-date>${esc(F.relativeDay(dateMillis))} ▾</button></div>
        ${existing?.detail ? workoutDetail(existing) : ''}
        <div class="chips sp-sports">${[...l.disciplines].sort(byOrder).map(x => `<button class="chip ${x.id === disciplineId ? 'on' : ''}" data-d="${esc(x.id)}">${glyphHtml(x)}${esc(x.name)}</button>`).join('')}</div>
        <input class="field" id="st" placeholder="Name it - Push, Long ride, Mobility" value="${esc(f.title)}" style="margin-top:12px">
        <div class="eyebrow" style="margin-top:14px">MINUTES</div>
        <div class="row" style="gap:8px;flex-wrap:wrap"><input class="field" id="sm" type="number" min="0" style="width:120px" value="${esc(f.minutes)}">${[15, 30, 45, 60, 90].map(v => `<button class="chip" data-min="${v}">${v}</button>`).join('')}</div>
        ${kind === 'ENDURANCE' ? `<div class="eyebrow" style="margin-top:14px">DISTANCE (KM)</div><input class="field" id="sk" inputmode="decimal" style="width:160px" value="${esc(f.km)}">` : ''}
        ${kind === 'STRENGTH' ? `<div class="row-between" style="margin-top:14px"><span class="eyebrow">SETS</span><span class="small muted">${sets.length ? `${sets.filter(x => x.done).length} of ${sets.length}${vol > 0 ? ` · ${F.volume(vol)}` : ''}` : ''}</span></div>
          <div class="sp-sets">${sets.map((x, i) => {
            const last = lastSetFor(l, x.exerciseId, x.exerciseName, dateMillis);
            return `<div class="sp-set ${x.done ? '' : 'todo'}" data-i="${i}">
              <button class="sp-set-done" data-done="${i}" title="Done">${x.done ? '✓' : ''}</button>
              <div class="sp-set-n"><button class="textbtn" data-ex="${i}">${i + 1}.  ${esc(setName(x, l) || 'Exercise')}</button>${last ? `<span class="small muted">Last: ${last[0].reps}${last[0].loadGrams > 0 ? ` × ${F.kg(last[0].loadGrams)}` : ''} · ${esc(F.relativeDay(last[1]))}</span>` : ''}</div>
              <input class="field sp-reps" data-reps="${i}" type="number" min="0" placeholder="${last ? last[0].reps : 'reps'}" value="${x.reps || ''}"><span class="small muted">reps</span>
              <input class="field sp-load" data-load="${i}" inputmode="decimal" placeholder="${last && last[0].loadGrams > 0 ? F.kg(last[0].loadGrams).replace(' kg', '') : 'kg'}" value="${x.loadGrams > 0 ? F.kg(x.loadGrams).replace(' kg', '') : ''}"><span class="small muted">kg</span>
              <button class="textbtn sp-set-x" data-rm="${i}" title="Remove">×</button></div>`;
          }).join('')}</div>
          <div class="row" style="gap:8px"><button class="btn ghost" data-act="addset">+ Set</button><button class="btn ghost" data-act="addex">+ Exercise</button></div>` : ''}
        <div class="eyebrow" style="margin-top:14px">EFFORT (RPE)</div>
        <div class="chips">${Array.from({ length: 10 }, (_, i) => `<button class="chip ${rpe === i + 1 ? 'on' : ''}" data-rpe="${i + 1}">${i + 1}</button>`).join('')}</div>
        <input class="field" id="sn" placeholder="Note" value="${esc(f.note)}" style="margin-top:12px">
        <div class="small muted" style="margin-top:8px">${esc(burn)}${kcal > 0 ? '<br>An estimate from the sport’s effort (MET) and your weight, not a measurement. Only a watch measures it: connect Garmin or Strava on the Garmin tab for real numbers.' : ''}</div>
        <div class="actions">${existing ? '<button class="btn ghost" data-act="delete" style="margin-right:auto">Delete</button>' : ''}<button class="btn ghost" data-act="cancel">Cancel</button><button class="btn solid" data-act="save">Save</button></div>`;
      const keep = () => {
        f.title = el.querySelector('#st').value; f.note = el.querySelector('#sn').value; f.minutes = el.querySelector('#sm').value;
        const k = el.querySelector('#sk'); if (k) f.km = k.value;
        el.querySelectorAll('[data-reps]').forEach(inp => { sets[+inp.dataset.reps].reps = F.parseInt(inp.value); });
        el.querySelectorAll('[data-load]').forEach(inp => { sets[+inp.dataset.load].loadGrams = F.parseKgToGrams(inp.value); });
      };
      el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { keep(); disciplineId = b.dataset.d; draw(); });
      el.querySelectorAll('[data-min]').forEach(b => b.onclick = () => { keep(); f.minutes = b.dataset.min; draw(); });
      el.querySelector('#sm').onchange = () => { keep(); draw(); };
      el.querySelectorAll('[data-rpe]').forEach(b => b.onclick = () => { keep(); rpe = rpe === +b.dataset.rpe ? 0 : +b.dataset.rpe; draw(); });
      el.querySelectorAll('[data-done]').forEach(b => b.onclick = () => { keep(); const x = sets[+b.dataset.done]; x.done = !x.done; draw(); });
      el.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { keep(); sets.splice(+b.dataset.rm, 1); draw(); });
      el.querySelectorAll('[data-ex]').forEach(b => b.onclick = async () => { keep(); const e = await pickExercise(disciplineId); if (e === undefined) return draw(); sets[+b.dataset.ex].exerciseId = e?.id || ''; sets[+b.dataset.ex].exerciseName = e?.name || ''; draw(); });
      el.querySelector('[data-act="addset"]')?.addEventListener('click', () => { keep(); const p = sets[sets.length - 1]; sets.push(p ? { ...p, id: crypto.randomUUID(), done: true } : { id: crypto.randomUUID(), exerciseId: '', exerciseName: '', reps: 0, loadGrams: 0, holdSeconds: 0, done: true, toFailure: false }); draw(); });
      el.querySelector('[data-act="addex"]')?.addEventListener('click', async () => { keep(); const e = await pickExercise(disciplineId); if (e !== undefined) sets.push({ id: crypto.randomUUID(), exerciseId: e?.id || '', exerciseName: e?.name || '', reps: 0, loadGrams: 0, holdSeconds: 0, done: true, toFailure: false }); draw(); });
      el.querySelector('[data-date]').onclick = async () => { keep(); const p = await pickDay({ selected: dateMillis, marks: sportMarks(), legend: '● training   ○ food', allowFuture: true, quick: quickDays() }); if (p != null) dateMillis = p; draw(); };
      el.querySelector('[data-act="cancel"]').onclick = () => close();
      const del = el.querySelector('[data-act="delete"]');
      if (del) del.onclick = async () => {
        close();
        if (!(await confirmSheet('Delete this session?', `${existing.title || 'This session'} on ${F.shortDay(existing.dateMillis)}. There is no undo.`))) return;
        update(x => { x.sport.sessions = x.sport.sessions.filter(y => y.id !== existing.id); tombstone(x, 'sport', `s:${existing.id}`); });
        toast('Session deleted');
      };
      el.querySelector('[data-act="save"]').onclick = async () => {
        keep();
        const d = cur(); if (!d) return;
        const minutes = F.parseInt(f.minutes);
        const meters = d.kind === 'ENDURANCE' ? F.parseKmToMeters(f.km) : 0;
        const clean = sets.filter(x => x.reps > 0 || x.loadGrams > 0 || x.holdSeconds > 0 || x.exerciseId || x.exerciseName);
        if (minutes <= 0 && meters <= 0 && !clean.length) {
          return openSheet((e2, c2) => { e2.innerHTML = `<h2>Nothing to save</h2><p class="muted">Give it minutes, a distance or at least one set - otherwise there is no training here to log.</p><div class="actions"><button class="btn solid" data-v>Got it</button></div>`; e2.querySelector('[data-v]').onclick = () => { c2(); sessionSheet(existing, fromPlan); }; }, { width: 440 });
        }
        const data = { disciplineId: d.id, title: f.title.trim() || d.name, dateMillis, durationSeconds: minutes * 60, distanceMeters: meters, sets: clean, rpe, note: f.note.trim(),
          caloriesKcal: existing?.caloriesKcal || 0, planItemId: existing?.planItemId || fromPlan?.id || null };
        update(x => {
          const row = existing && x.sport.sessions.find(y => y.id === existing.id);
          if (row) Object.assign(row, data); else x.sport.sessions.push(newSession(data));
        });
        play('check');
        close();
      };
    };
    draw();
  }, { width: 720 });
}

/** The watch's own numbers for an imported workout (SportWorkoutDetail). */
function workoutDetail(s) {
  const d = s.detail || {};
  const cell = (k, v) => (v ? `<div><span class="eyebrow">${k}</span><b>${esc(v)}</b></div>` : '');
  const pace = d.avgSpeedCmps > 0 ? (() => { const sPerKm = Math.round(100000 / d.avgSpeedCmps); return `${Math.floor(sPerKm / 60)}:${String(sPerKm % 60).padStart(2, '0')} /km`; })() : '';
  const zones = (d.hrZoneSeconds || []).filter(x => x >= 0);
  const zt = zones.reduce((a, v) => a + v, 0);
  return `<div class="sp-detail"><div class="sp-detail-grid">
    ${cell('AVG HEART RATE', s.avgHeartRate ? `${s.avgHeartRate} bpm` : '')}${cell('MAX HR', d.maxHeartRate ? `${d.maxHeartRate} bpm` : '')}${cell('MIN HR', d.minHeartRate ? `${d.minHeartRate} bpm` : '')}
    ${cell('ACTIVE KCAL', d.activeKcal ? F.int(d.activeKcal) : '')}${cell('ELEVATION', d.elevationGainMeters ? `${d.elevationGainMeters} m` : '')}${cell('STEPS', d.steps ? F.int(d.steps) : '')}
    ${cell('AVG SPEED', d.avgSpeedCmps ? `${(d.avgSpeedCmps * 0.036).toFixed(1).replace('.', ',')} km/h` : '')}${cell('TOP SPEED', d.maxSpeedCmps ? `${(d.maxSpeedCmps * 0.036).toFixed(1).replace('.', ',')} km/h` : '')}${cell('AVG PACE', pace)}
    ${cell('CADENCE', d.avgCadence ? `${d.avgCadence} ${d.cadenceUnit || ''}` : '')}${cell('AVG POWER', d.avgPowerW ? `${d.avgPowerW} W` : '')}${cell('MAX POWER', d.maxPowerW ? `${d.maxPowerW} W` : '')}
    ${cell('WEIGHTED POWER', d.normalizedPowerW ? `${d.normalizedPowerW} W` : '')}${cell('MOVING TIME', d.movingSeconds ? F.duration(d.movingSeconds) : '')}${cell('ELAPSED TIME', d.elapsedSeconds ? F.duration(d.elapsedSeconds) : '')}
    ${cell('RELATIVE EFFORT', d.relativeEffort ? String(d.relativeEffort) : '')}</div>
    ${zt > 0 ? `<div class="eyebrow" style="margin-top:10px">HEART RATE ZONES${d.zoneMaxHeartRate ? ` · percent of your max, ${d.zoneMaxHeartRate} bpm` : ''}</div><div class="sp-zones">${zones.map((v, i) => `<div><span>Z${i + 1}</span><i style="width:${v / zt * 100}%"></i><em>${F.duration(v) === '—' ? '0 min' : F.duration(v)}</em></div>`).join('')}</div>` : ''}
    ${d.device ? `<div class="small muted" style="margin-top:6px">${esc(d.device)}</div>` : ''}</div>`;
}

function pickExercise(disciplineId) {
  const l = log();
  const own = l.exercises.filter(e => e.disciplineId === disciplineId).sort(byOrder);
  const others = l.exercises.filter(e => e.disciplineId !== disciplineId).sort((a, b) => a.name.localeCompare(b.name));
  const list = [...own, ...others];
  return listSheet('Exercise', [...list.map(e => (e.muscle ? `${e.name}  ·  ${e.muscle}` : e.name)), 'Something else']).then(async k => {
    if (k < 0) return undefined;
    if (k < list.length) return list[k];
    const name = await promptSheet('Exercise', { placeholder: 'Name it' });
    return name && name.trim() ? { id: '', name: name.trim() } : null;
  });
}

function sportMarks() {
  const l = log(), m = new Map();
  l.sessions.forEach(s => { const d = sod(s.dateMillis); m.set(d, (m.get(d) || 0) | 1); });
  l.foodEntries.forEach(e => { const d = sod(e.dateMillis); m.set(d, (m.get(d) || 0) | 2); });
  return m;
}
function quickDays() {
  const now = Date.now(), q = [['Today', now], ['Yesterday', addDaysMs(sod(now), -1)]];
  const last = log().sessions.filter(s => sod(s.dateMillis) < sod(now)).sort((a, b) => b.dateMillis - a.dateMillis)[0];
  if (last) q.push(['Last training', last.dateMillis]);
  return q;
}

async function editPlanItem(existing, dow) {
  const l = log();
  const discs = [...l.disciplines].sort(byOrder);
  let item = existing;
  if (!item) {
    const k = await listSheet(`${F.weekdayShort(dow)} · what is it?`, ['Something else · work, a meal, sleep, errands', ...discs.map(d => `${d.glyph && d.glyph !== '•' ? d.glyph + ' ' : ''}${d.name}`)]);
    if (k < 0) return;
    const d = k > 0 ? discs[k - 1] : null;
    const last = planForWeekday(l, dow).filter(p => (p.endMinute ?? -1) >= 0 || (p.startMinute ?? -1) >= 0).pop();
    const start = last ? Math.max(last.endMinute ?? -1, last.startMinute ?? -1) : -1;
    item = newPlanItem({ dayOfWeek: dow, disciplineId: d?.id || '', title: d?.name || '', sortOrder: l.plan.filter(p => p.dayOfWeek === dow).length, startMinute: start, endMinute: start >= 0 ? Math.min(1439, start + 60) : -1 });
  }
  const d = item.disciplineId ? disciplineOf(l, item.disciplineId) : null, kind = d?.kind || 'STRENGTH';
  openSheet((el, close) => {
    const fld = (id, label, v, type = 'number') => `<label class="m-field"><span>${label}</span><input class="field" id="${id}" type="${type}" value="${esc(v)}"></label>`;
    el.innerHTML = `<h2>${esc(F.weekdayLong(item.dayOfWeek))}${d ? ` · ${esc(d.name)}` : ''}</h2><div class="stack">
      <div class="row" style="gap:10px">${fld('pf', 'From', (item.startMinute ?? -1) >= 0 ? hm(item.startMinute) : '', 'text')}${fld('pu', 'To (optional)', (item.endMinute ?? -1) >= 0 ? hm(item.endMinute) : '', 'text')}</div>
      ${fld('pt', d ? 'Name it - Push, Long ride' : 'What - Work, Lunch, Sleep', item.title, 'text')}
      ${d ? `<div class="row" style="gap:10px">${kind === 'STRENGTH' ? fld('ps', 'Sets', item.targetSets || '') + fld('pr', 'Reps per set', item.targetReps || '') : ''}${fld('pm', 'Minutes', item.targetMinutes || '')}${kind === 'ENDURANCE' ? fld('pk', 'Kilometres', item.targetMeters ? item.targetMeters / 1000 : '') : ''}</div>` : ''}
      ${fld('pn', 'Note', item.note, 'text')}
      </div>
      <div class="actions">${existing ? '<button class="btn ghost" data-v="del" style="margin-right:auto">Remove</button>' : ''}<button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
    timeBox(el.querySelector('#pf'), el.querySelector('#pu')); timeBox(el.querySelector('#pu'), el.querySelector('#pt'));
    el.querySelectorAll('input').forEach(i => i.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); el.querySelector('[data-v="1"]').click(); } }));
    const active = true;
    el.querySelector('[data-v="0"]').onclick = () => close();
    const del = el.querySelector('[data-v="del"]');
    if (del) del.onclick = () => { close(); removePlan(item); };
    el.querySelector('[data-v="1"]').onclick = () => {
      const v = id => el.querySelector(id)?.value || '';
      const title = v('#pt').trim() || d?.name || '';
      if (!title) return el.querySelector('#pt').focus();
      const startMinute = toMin(v('#pf')), endMinute = startMinute >= 0 ? toMin(v('#pu')) : -1;
      const data = { title, startMinute, endMinute: endMinute > startMinute ? endMinute : -1, targetSets: F.parseInt(v('#ps')), targetReps: F.parseInt(v('#pr')), targetMinutes: F.parseInt(v('#pm')) || (d && endMinute > startMinute ? endMinute - startMinute : 0), targetMeters: F.parseInt(v('#pk')) * 1000, note: v('#pn').trim(), active };
      update(x => { const row = x.sport.plan.find(p => p.id === item.id); if (row) Object.assign(row, data); else x.sport.plan.push({ ...item, ...data }); });
      close();
    };
  }, { width: 560 });
}

/** Three clicks: gone at once, with Undo. The removal reaches the phone only after Undo had its chance. */
function dropPlan(item) {
  // The tombstone goes at once: without it the next sync brought the line back for a few seconds
  // (gone - back - gone). Undo lifts the tombstone and puts the line back.
  update(x => { x.sport.plan = x.sport.plan.filter(p => p.id !== item.id); tombstone(x, 'sport', 'p:' + item.id); });
  play('whoosh_back');
  toastAction((item.title || 'Line') + ' removed · Undo', () => update(x => { untombstone(x, 'sport', 'p:' + item.id); if (!x.sport.plan.some(p => p.id === item.id)) x.sport.plan.push(item); }));
}

// ---------- WEEK PRESETS: one plan per life (a week in the States, a week on Bali) ----------
// prefs.planPresets = { name: [plan rows] }, prefs.planPreset = the one in use. The live plan stays
// in sport.plan (that is what the phone and Today read); switching stores the current week under
// its name and lays the other one down - rows that leave get a tombstone, rows that come back lose it.
const presetName = () => getState().prefs.planPreset || '';
function switchPreset(name) {
  update(x => {
    const p = x.prefs.planPresets = { ...(x.prefs.planPresets || {}) };
    const cur = x.prefs.planPreset;
    if (cur) p[cur] = JSON.parse(JSON.stringify(x.sport.plan));
    const next = JSON.parse(JSON.stringify(p[name] || []));
    const keep = new Set(next.map(r => r.id));
    x.sport.plan.forEach(r => { if (!keep.has(r.id)) tombstone(x, 'sport', 'p:' + r.id); });
    next.forEach(r => untombstone(x, 'sport', 'p:' + r.id));
    x.sport.plan = next;
    x.prefs.planPreset = name;
  });
}
async function presetMenu(anchor) {
  const s = getState(), names = Object.keys(s.prefs.planPresets || {}), cur = presetName();
  if (cur && !names.includes(cur)) names.unshift(cur);
  popMenu(anchor, `${names.map(n => `<button class="dp-row ${n === cur ? 'on' : ''}" data-n="${esc(n)}">${esc(n)}${n === cur ? ' ✓' : ''}</button>`).join('')}
    <button class="dp-row" data-new>+ New week${cur ? '' : ' (name this one)'}</button>${cur ? '<button class="dp-row" data-copy>Copy this week to a new one</button><button class="dp-row" data-ren>Rename</button><button class="dp-row danger" data-del>Delete this preset</button>' : ''}`, (m, close) => {
    m.querySelectorAll('[data-n]').forEach(b => b.onclick = () => { close(); if (b.dataset.n !== cur) { switchPreset(b.dataset.n); play('swish'); toast(`Week: ${b.dataset.n}`); } });
    const ask = async (title, value = '') => { close(); const v = (await promptSheet(title, { value, body: 'Bali, USA, Summer, Exams…' }))?.trim(); return v ? v.slice(0, 24) : ''; };
    m.querySelector('[data-new]').onclick = async () => {
      const n = await ask(cur ? 'Name the new week' : 'Name this week'); if (!n) return;
      if (!cur) { update(x => { x.prefs.planPreset = n; x.prefs.planPresets = { ...(x.prefs.planPresets || {}), [n]: JSON.parse(JSON.stringify(x.sport.plan)) }; }); return; }
      update(x => { x.prefs.planPresets = { ...(x.prefs.planPresets || {}), [n]: [] }; }); switchPreset(n); toast(`Week: ${n} - empty, fill it in`);
    };
    const cp = m.querySelector('[data-copy]');
    if (cp) cp.onclick = async () => { const n = await ask('Name the copy', cur + ' 2'); if (!n) return; update(x => { x.prefs.planPresets = { ...(x.prefs.planPresets || {}), [n]: x.sport.plan.map(r => ({ ...JSON.parse(JSON.stringify(r)), id: crypto.randomUUID() })) }; }); switchPreset(n); };
    const rn = m.querySelector('[data-ren]');
    if (rn) rn.onclick = async () => { const n = await ask('Rename this week', cur); if (!n || n === cur) return; update(x => { const p = { ...(x.prefs.planPresets || {}) }; p[n] = p[cur] || []; delete p[cur]; x.prefs.planPresets = p; x.prefs.planPreset = n; }); };
    const dl = m.querySelector('[data-del]');
    if (dl) dl.onclick = async () => { close(); if (!(await confirmSheet(`Delete "${cur}"?`, 'Only the saved preset goes. The week you see now stays as your plan.', 'Delete'))) return; update(x => { const p = { ...(x.prefs.planPresets || {}) }; delete p[cur]; x.prefs.planPresets = p; x.prefs.planPreset = ''; }); };
  });
}

async function removePlan(item) {
  const d = disciplineOf(log(), item.disciplineId);
  if (!(await confirmSheet('Remove from the plan?', `${item.title || d?.name || ''} on ${F.weekdayShort(item.dayOfWeek)}. Sessions already logged are not touched.`, 'Remove it'))) return;
  update(x => { x.sport.plan = x.sport.plan.filter(p => p.id !== item.id); tombstone(x, 'sport', `p:${item.id}`); });
  toast('Removed from the plan');
}

/** Ticking a planned line logs it exactly as written; un-ticking removes the session it stands for. */
async function tickPlan(item) {
  const l = log();
  const start = sod(selectedDay), end = addDaysMs(start, 1);
  const existing = l.sessions.find(s => s.dateMillis >= start && s.dateMillis < end && (s.planItemId === item.id || s.disciplineId === item.disciplineId));
  if (existing) {
    if (!(await confirmSheet('Undo this?', 'That removes the session logged against it. What you did will not be recorded any more.', 'Remove it'))) return;
    update(x => { x.sport.sessions = x.sport.sessions.filter(s => s.id !== existing.id); tombstone(x, 'sport', `s:${existing.id}`); });
    return;
  }
  const d = disciplineOf(l, item.disciplineId);
  const exs = (item.exerciseIds || []).map(id => l.exercises.find(e => e.id === id)).filter(Boolean);
  const sets = Array.from({ length: Math.min(30, Math.max(0, item.targetSets)) }, (_, i) => { const e = exs[i % Math.max(1, exs.length)]; return { id: crypto.randomUUID(), exerciseId: e?.id || '', exerciseName: e?.name || '', reps: item.targetReps, loadGrams: 0, holdSeconds: 0, done: true, toFailure: false }; });
  update(x => x.sport.sessions.push(newSession({ disciplineId: item.disciplineId, title: item.title || d?.name || '', dateMillis: sod(selectedDay) === sod(Date.now()) ? Date.now() : start + 12 * 36e5,
    durationSeconds: item.targetMinutes * 60, distanceMeters: item.targetMeters, sets, planItemId: item.id })));
  play('check');
  toast('Logged as planned');
}

function weighIn() {
  const l = log();
  const cur = [...l.weighIns].sort((a, b) => b.dateMillis - a.dateMillis)[0]?.grams || l.profile.weightGrams;
  return promptSheet('Weigh in', { value: cur > 0 ? F.kg(cur).replace(' kg', '') : '', placeholder: 'kg', body: 'Same time of day, ideally before breakfast - a scale read after dinner is measuring dinner.' }).then(v => {
    const g = F.parseKgToGrams(v);
    if (v === null || g <= 0) return;
    update(x => {
      const day = sod(selectedDay);
      const row = x.sport.weighIns.find(w => sod(w.dateMillis) === day);
      if (row) row.grams = g; else x.sport.weighIns.push({ id: crypto.randomUUID(), dateMillis: day + 8 * 36e5, grams: g, externalId: '' });
      x.sport.profile = { ...x.sport.profile, weightGrams: g };
    });
    toast('Weight saved');
  });
}

/** Your numbers - everything the calorie budget is computed from, one row each (SportPageController.showTargets). */
async function targets() {
  const p = log().profile;
  const t = targetKcal(p), m = maintenanceKcal(p);
  const ACT = [['SEDENTARY', 'Sedentary', 'Desk job, little walking'], ['LIGHT', 'Lightly active', 'On your feet some of the day'], ['MODERATE', 'Moderately active', 'Physical job, lots of walking'], ['HIGH', 'Very active', 'Hard physical work all day']];
  const GOALS = [['LOSE', 'Lose weight'], ['LEAN', 'Lose slowly'], ['MAINTAIN', 'Maintain'], ['GAIN_SLOW', 'Lean bulk · build muscle'], ['GAIN', 'Build mass']];
  const rows = [
    `Daily target · ${t > 0 ? F.kcal(t) : 'not set yet'}${p.customKcal > 0 ? ' · custom' : ''}${p.addWorkoutCalories ? ' + training' : ''}`, `Sex · ${p.sex === 'MALE' ? 'Male' : 'Female'}`, `Year of birth · ${p.birthYear > 0 ? p.birthYear : '—'}`,
    `Height · ${p.heightCm > 0 ? `${p.heightCm} cm` : '—'}`, `Weight · ${p.weightGrams > 0 ? F.kg(p.weightGrams) : '—'}`, `Day-to-day activity · ${ACT.find(a => a[0] === p.activity)?.[1] || ''}`,
    `Goal · ${GOALS.find(g => g[0] === p.goal)?.[1] || ''}`, `Macro split · ${p.proteinPercent}/${p.carbsPercent}/${p.fatPercent}`, `Water target · ${F.water(p.waterTargetMl)}`,
    `Add training calories · ${p.addWorkoutCalories ? 'Yes' : 'No'}`, `Custom calorie target · ${p.customKcal > 0 ? F.int(p.customKcal) : 'Off'}`
  ];
  const k = await listSheet(m > 0 ? `Maintenance ≈ ${F.kcal(m)}` : 'Your numbers', rows, { width: 520 });
  if (k < 0) return;
  const save = patch => { update(x => { x.sport.profile = { ...x.sport.profile, ...patch }; }); return targets(); };
  const ask = async (title, body, value) => promptSheet(title, { value, body, type: 'number' });
  if (k === 0) return targets();
  if (k === 1) return save({ sex: p.sex === 'MALE' ? 'FEMALE' : 'MALE' });
  if (k === 2) { const v = F.parseInt(await ask('Year of birth', 'Age changes what your body spends at rest.', p.birthYear || '')); if (v >= 1900 && v <= new Date().getFullYear()) return save({ birthYear: v }); return targets(); }
  if (k === 3) { const v = F.parseInt(await ask('Height in cm', '', p.heightCm || '')); if (v >= 80 && v <= 250) return save({ heightCm: v }); return targets(); }
  if (k === 4) { await weighIn(); return targets(); }
  if (k === 5) { const i = await listSheet('Before any logged training', ACT.map(a => `${a[1]} · ${a[2]}`)); if (i >= 0) return save({ activity: ACT[i][0] }); return targets(); }
  // A goal is a number on top of maintenance. A custom target used to win silently, so the goal
  // seemed to do nothing: picking a goal now switches the custom target off and says so.
  if (k === 6) {
    const i = await listSheet('Goal', GOALS.map(g => `${g[1]} · ${m > 0 ? F.kcal(Math.max(1200, m + GOAL_DELTA[g[0]])) : `${GOAL_DELTA[g[0]] > 0 ? '+' : ''}${GOAL_DELTA[g[0]]} kcal`}`));
    if (i < 0) return targets();
    if (p.customKcal > 0) toast(`Custom target ${F.int(p.customKcal)} is off - ${GOALS[i][1]} sets it now${p.addWorkoutCalories ? ', plus what you burn training' : ''}.`, { ms: 5000 });
    return save({ goal: GOALS[i][0], customKcal: 0 });
  }
  if (k === 7) { const i = await listSheet('Protein / carbs / fat', ['30 / 40 / 30 · balanced', '40 / 30 / 30 · high protein', '25 / 50 / 25 · endurance', '35 / 25 / 40 · low carb']); const s = [[30, 40, 30], [40, 30, 30], [25, 50, 25], [35, 25, 40]][i]; if (s) return save({ proteinPercent: s[0], carbsPercent: s[1], fatPercent: s[2] }); return targets(); }
  if (k === 8) { const v = F.parseInt(await ask('Water target in ml', 'A glass is 250 ml.', p.waterTargetMl)); if (v >= 250 && v <= 8000) return save({ waterTargetMl: v }); return targets(); }
  if (k === 9) return save({ addWorkoutCalories: !p.addWorkoutCalories });
  if (k === 10) { const v = await ask('Custom calorie target', 'Anything you type here wins over everything above it. Leave it at 0 to go back to the computed budget.', p.customKcal || ''); if (v !== null) return save({ customKcal: Math.max(0, F.parseInt(v)) }); return targets(); }
}

async function sportsSheet() {
  const discs = [...log().disciplines].sort(byOrder);
  const k = await listSheet('Sports · MET = how hard it is · calories are estimates', discs.map(d => `${d.glyph && d.glyph !== '•' ? d.glyph + ' ' : ''}${d.name}  ·  ${Math.trunc(d.metTenths / 10)},${d.metTenths % 10} MET`));
  if (k < 0) return;
  const d = discs[k];
  const hasPhoto = !!iconOf(d), hasIcon = hasPhoto || (d.glyph && d.glyph !== '•');
  const acts = ['Choose an emoji', hasPhoto ? 'Change photo' : 'Use my own photo', 'Effort (MET)', ...(hasIcon ? ['No icon'] : [])];
  const a = await listSheet(d.name, acts);
  const setPhoto = uri => update(x => { x.prefs.sportIcons = { ...(x.prefs.sportIcons || {}), [d.id]: uri }; });
  if (a === 0) { const e = await listSheet('Choose an emoji', GLYPH_CHOICES); if (e >= 0) { setPhoto(''); update(x => { const r = x.sport.disciplines.find(y => y.id === d.id); if (r) r.glyph = GLYPH_CHOICES[e]; }); toast(`${d.name} updated`); } }
  if (a === 1) { if (!window.desktop) return toast('Photos work in the installed app'); const uri = await window.desktop.pickImage(); if (uri) { setPhoto(uri); toast(`${d.name} updated`); } }
  if (a === 2) { const v = await promptSheet(d.name, { value: String(d.metTenths), type: 'number', body: 'MET is how hard the sport is, and it is what the calorie estimate is built on. 3 is a stroll, 8 a steady run, 12 an all-out effort. Typed in tenths: 80 = 8,0.' }); const met = F.parseInt(v); if (met >= 5 && met <= 250) { update(x => { const r = x.sport.disciplines.find(y => y.id === d.id); if (r) r.metTenths = met; }); toast(`${d.name} updated`); } }
  if (a === 3) { setPhoto(''); update(x => { const r = x.sport.disciplines.find(y => y.id === d.id); if (r) r.glyph = ''; }); toast(`${d.name} updated`); }
}

function exportCsv() {
  const l = log();
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const day = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const rows = ['Type,Date,Name,Minutes,Distance km,Sets,Volume kg,Kcal,Protein g,Carbs g,Fat g,Weight kg'];
  l.sessions.forEach(s => { const t = sessionTotals(s, l); rows.push(['training', day(s.dateMillis), q(s.title || disciplineOf(l, s.disciplineId)?.name), Math.floor(s.durationSeconds / 60), (s.distanceMeters / 1000).toFixed(2), t.setsDone, (t.volumeGrams / 1000).toFixed(1), t.kcal, '', '', '', ''].join(',')); });
  l.foodEntries.forEach(e => rows.push(['food', day(e.dateMillis), q(e.name), '', '', '', '', e.kcal, ((e.proteinDg || 0) / 10).toFixed(1), ((e.carbsDg || 0) / 10).toFixed(1), ((e.fatDg || 0) / 10).toFixed(1), ''].join(',')));
  l.weighIns.forEach(w => rows.push(['weight', day(w.dateMillis), '', '', '', '', '', '', '', '', '', (w.grams / 1000).toFixed(1)].join(',')));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv' }));
  a.download = `spartan-${day(Date.now())}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('CSV saved - it opens in Excel');
}

async function eraseAll() {
  const l = log();
  if (!(await confirmSheet('Erase everything?', `${l.sessions.length} sessions, ${l.foodEntries.length} meals and ${l.weighIns.length} weigh-ins go for good. Your height, weight and targets stay.`, 'Erase'))) return;
  update(x => {
    x.sport.sessions.forEach(s => tombstone(x, 'sport', `s:${s.id}`));
    x.sport.foodEntries.forEach(e => tombstone(x, 'sport', `fe:${e.id}`));
    x.sport.weighIns.forEach(w => tombstone(x, 'sport', `w:${w.id}`));
    x.sport.sessions = []; x.sport.foodEntries = []; x.sport.weighIns = [];
  });
  toast('Sport data erased');
}

function optionsMenu(anchor, rerender, cards) {
  popMenu(anchor, `<div class="dp-h">SPARTAN</div>
    ${view !== 'plan' ? '<button class="dp-row" data-o="arrange">Arrange cards</button>' : ''}
    <button class="dp-row" data-o="numbers">Your numbers and targets</button>
    <button class="dp-row" data-o="sports">Sports & photos</button>
    <button class="dp-row" data-o="period">Period · ${PERIOD_LABEL[period]}</button>
    <button class="dp-row" data-o="csv">Export to CSV</button>
    <button class="dp-row danger" data-o="erase">Erase all Spartan data</button>`, (m, close) => {
    m.querySelectorAll('[data-o]').forEach(b => b.onclick = async () => {
      close();
      const o = b.dataset.o;
      if (o === 'arrange') arrangeSheet(cards);
      if (o === 'numbers') targets();
      if (o === 'sports') sportsSheet();
      if (o === 'csv') exportCsv();
      if (o === 'erase') eraseAll();
      if (o === 'period') {
        const P = ['WEEK', 'MONTH', 'YEAR', 'ALL'];
        const k = await listSheet('Stats period', P.map(p => PERIOD_LABEL[p]));
        if (k >= 0) { if (P[k] !== 'WEEK' && !requirePro('The month, the year and the load charts are Pro.')) return; period = P[k]; offset = 0; view = 'stats'; rerender(); }
      }
    });
  }, {});
}

// ================================================================== the page
export default {
  id: 'spartan',
  tab: 'Spartan',
  title: 'Spartan',
  tagline: 'Train the body they named after.',
  render(el) {
    ensureSeeds();
    const s = getState();
    const watch = watchLabel(s);
    const LENSES = [['today', 'Today'], ['plan', 'Plan'], ['food', 'Food'], ['stats', 'Stats'], ...(watch ? [['watch', watch]] : [])];
    if (!LENSES.some(l => l[0] === view)) view = 'today';
    if (sod(selectedDay) > sod(Date.now())) selectedDay = sod(Date.now());
    const rerender = () => this.render(el);
    const cards = view === 'today' ? buildToday() : view === 'plan' ? buildPlan() : view === 'food' ? buildFood() : view === 'stats' ? buildStats() : null;
    const body = cards ? `<div class="sp-cards sp-view-${view}">${arranged(cards).join('')}</div>` : renderWatch(s);
    const r = rangeFor(period, Date.now(), offset);
    const stepper = view === 'plan' || view === 'watch' ? '' : view === 'stats'
      ? `<div class="m-nav"><button class="btn ghost" data-step="-1" ${period === 'ALL' ? 'disabled' : ''}>‹</button><span class="eyebrow">${esc(period === 'ALL' ? 'EVERYTHING RECORDED' : offset === 0 ? `THIS ${PERIOD_LABEL[period].toUpperCase()} · ${r.label.toUpperCase()}` : offset === -1 ? `LAST ${PERIOD_LABEL[period].toUpperCase()} · ${r.label.toUpperCase()}` : r.label.toUpperCase())}</span><button class="btn ghost" data-step="1" ${period === 'ALL' || offset >= 0 ? 'disabled' : ''}>›</button></div>`
      : `<div class="m-nav"><button class="btn ghost" data-step="-1">‹</button><button class="eyebrow m-rlabel" data-act="pickday">${esc(F.relativeDay(selectedDay).toUpperCase())}  ▾</button><button class="btn ghost" data-step="1" ${sod(selectedDay) >= sod(Date.now()) ? 'disabled' : ''}>›</button></div>`;
    const buttons = view === 'watch' ? '' : `${view !== 'plan' ? '<button class="btn" data-act="food">+ Food</button>' : ''}${view !== 'food' ? `<button class="btn solid" data-act="training">${view === 'plan' ? '+ Add to plan' : '+ Training'}</button>` : ''}`;
    el.innerHTML = `
      <div class="spartan">
        <div class="m-top" data-rise>
          <div class="chips">${LENSES.map(([k, l]) => `<button class="chip ${k === view ? 'on' : ''}" data-v="${k}">${esc(l)}</button>`).join('')}
            ${view === 'stats' ? `<span class="b-sep"></span>${['WEEK', 'MONTH', 'YEAR', 'ALL'].map(p => `<button class="chip ${p === period ? 'on' : ''}" data-p="${p}">${PERIOD_LABEL[p]}${p !== 'WEEK' && !isPro() ? '<span class="pro-lock">PRO</span>' : ''}</button>`).join('')}` : ''}</div>
          ${stepper}
          <div class="row">${view === 'plan' ? `<button class="btn sp-preset" data-act="preset" title="Week presets - a different week for each life">WEEK · ${esc(presetName() || 'NAME IT')} ▾</button>` : ''}${buttons}<button class="btn ghost" data-act="menu" title="Arrange, numbers, sports, export">···</button></div>
        </div>
        ${body}
      </div>`;

    el.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { view = b.dataset.v; rerender(); play('swish'); });
    // Like the bottom bar and the five tabs: resting the pointer on Today / Plan / Food / Stats opens it.
    el.querySelectorAll('.chips [data-v]').forEach(b => { let dwell = 0;
      b.onpointerenter = () => { if (getState().prefs.navHover === false || b.classList.contains('on')) return; clearTimeout(dwell); dwell = setTimeout(() => { if (b.isConnected && !b.classList.contains('on')) b.click(); }, 170); };
      b.onpointerleave = () => clearTimeout(dwell); });
    el.querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
      if (b.dataset.p !== 'WEEK' && !requirePro('The month, the year and the load charts are Pro.')) return;
      period = b.dataset.p; offset = 0; rerender(); play('swish');
    });
    el.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
      const dir = +b.dataset.step;
      if (view === 'stats') {
        if (dir < 0 && !isPro()) return requirePro('Free shows the last 7 days. Older weeks are Pro.');
        offset = Math.min(0, offset + dir);
      } else {
        const next = addDaysMs(selectedDay, dir);
        if (sod(next) > sod(Date.now())) return;
        selectedDay = sod(next);
      }
      rerender(); play('tap');
    });
    el.querySelector('[data-act="pickday"]')?.addEventListener('click', async () => {
      const p = await pickDay({ selected: selectedDay, marks: sportMarks(), legend: '● training   ○ food', quick: quickDays() });
      if (p != null) { selectedDay = sod(p); rerender(); }
    });
    el.querySelector('[data-act="preset"]')?.addEventListener('click', e => presetMenu(e.currentTarget));
    el.querySelector('[data-act="menu"]').onclick = e => optionsMenu(e.currentTarget, rerender, cards || []);
    el.querySelector('[data-act="food"]')?.addEventListener('click', () => openFood(suggestedMeal()));
    el.querySelector('[data-act="training"]')?.addEventListener('click', async () => {
      if (view !== 'plan') return sessionSheet();
      const today = calDow(Date.now());
      const k = await listSheet('Which day?', WEEK_DAYS.map(d => `${F.weekdayLong(d)}${d === today ? '  ·  Today' : ''}`));
      if (k >= 0) editPlanItem(null, WEEK_DAYS[k]);
    });
    if (view === 'watch') { wireWatch(el, rerender); return; }

    // Card actions
    const act = (k, fn) => el.querySelectorAll(`[data-act="${k}"]`).forEach(b => { b.onclick = fn; });
    act('targets', targets);
    act('toplan', () => { view = 'plan'; rerender(); });
    act('addsession', () => sessionSheet());
    act('weigh', weighIn);
    act('unlock', () => requirePro('The month, the year and the load charts are Pro.'));
    act('dotsinfo', () => openSheet((sh, c) => { sh.innerHTML = `<h2>What is DOTS?</h2><p class="muted">DOTS is the score powerlifting federations use to compare lifters of different body weights. It takes your best squat, bench press and deadlift and scales their total by your body weight, so a lighter lifter and a heavier one can be measured on one line. Here it uses your best estimated one-rep max per lift from the last six months.</p><div class="actions"><button class="btn solid" data-v>OK</button></div>`; sh.querySelector('[data-v]').onclick = () => c(); }, { width: 520 }));
    el.querySelectorAll('[data-act^="plan-add:"]').forEach(b => b.onclick = () => editPlanItem(null, +b.dataset.act.split(':')[1]));
    el.querySelectorAll('[data-quick]').forEach(r => {
      const [f, t, w] = ['from', 'to', 'what'].map(k => r.querySelector(`[data-q="${k}"]`));
      timeBox(f, t); timeBox(t, w);
      r.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); quickAdd(+r.dataset.quick, r); } };
    });
    el.querySelectorAll('[data-act^="meal-add:"]').forEach(b => b.onclick = () => openFood(b.dataset.act.split(':')[1]));
    el.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { if (+b.dataset.day > sod(Date.now())) return; selectedDay = +b.dataset.day; if (view === 'stats') view = 'today'; rerender(); });
    el.querySelectorAll('[data-water]').forEach(b => b.onclick = () => { addWater(+b.dataset.water); });
    el.querySelectorAll('[data-cups]').forEach(b => b.onclick = () => { const cur = log().waterByDay[sportDayKey(sod(selectedDay))] || 0; addWater(+b.dataset.cups * GLASS - cur); });
    el.querySelectorAll('[data-again]').forEach(b => b.onclick = () => {
      const f = log().foods.find(x => x.id === b.dataset.again); if (!f) return;
      logFoodItem(f, +b.dataset.g || 100, suggestedMeal(), foodMoment());
      toast(`${f.name} · ${F.kcal(Math.trunc(f.kcalPer100 * (+b.dataset.g || 100) / 100))}`);
    });
    // Rows: click = open, right-click = remove, the circle = log as planned.
    el.querySelectorAll('.sp-row').forEach(row => {
      const { kind, id } = row.dataset;
      const l = log();
      // A plan line: one click opens it, three clicks delete it (Undo in the toast).
      let n = 0, wait = 0;
      row.onclick = e => {
        if (e.target.closest('[data-tick]')) { const p = l.plan.find(x => x.id === id); if (p) tickPlan(p); return; }
        if (kind === 'plan' || kind === 'todayplan') {
          n++; clearTimeout(wait);
          if (n >= 3) { n = 0; const p = l.plan.find(x => x.id === id); if (p) dropPlan(p); return; }
          if (n > 1) return;
          wait = setTimeout(() => { n = 0; const p = log().plan.find(x => x.id === id); if (!p) return; if (kind === 'plan') editPlanItem(p, p.dayOfWeek); else sessionSheet(null, p); }, 300);
          return;
        }
        if (kind === 'todayplan') { const p = l.plan.find(x => x.id === id); if (p) sessionSheet(null, p); }
        if (kind === 'session') { const x = l.sessions.find(y => y.id === id); if (x) sessionSheet(x); }
        if (kind === 'plan') { const p = l.plan.find(x => x.id === id); if (p) editPlanItem(p, p.dayOfWeek); }
        if (kind === 'food') { const x = l.foodEntries.find(y => y.id === id); if (x) foodEntrySheet(x); }
      };
      row.oncontextmenu = async e => {
        e.preventDefault();
        if (kind === 'todayplan' || kind === 'plan') { const p = l.plan.find(x => x.id === id); if (p) removePlan(p); }
        if (kind === 'session') {
          const x = l.sessions.find(y => y.id === id); if (!x) return;
          if (!(await confirmSheet('Delete this session?', `${x.title || 'This session'} on ${F.shortDay(x.dateMillis)}. There is no undo.`))) return;
          update(y => { y.sport.sessions = y.sport.sessions.filter(q => q.id !== id); tombstone(y, 'sport', `s:${id}`); });
          toast('Session deleted');
        }
        if (kind === 'food') { const x = l.foodEntries.find(y => y.id === id); if (!x) return; update(y => { y.sport.foodEntries = y.sport.foodEntries.filter(q => q.id !== id); tombstone(y, 'sport', `fe:${id}`); }); toast(`Removed ${x.name}`); }
      };
    });
    // Right-click on a card's empty space = Arrange, like holding a card on the phone.
    el.querySelectorAll('.sp-card').forEach(c => c.addEventListener('contextmenu', e => {
      if (e.defaultPrevented || e.target.closest('.sp-row, button, input')) return;
      e.preventDefault();
      if (view !== 'plan') arrangeSheet(cards);
    }));
  }
};

function addWater(delta) {
  const key = sportDayKey(sod(selectedDay));
  update(x => { const v = Math.max(0, (x.sport.waterByDay[key] || 0) + delta); if (v) x.sport.waterByDay[key] = v; else delete x.sport.waterByDay[key]; });
  play('tap');
}
/** The moment a food logged now belongs to: now today, noon on an earlier day. */
const foodMoment = () => (sod(selectedDay) === sod(Date.now()) ? Date.now() : sod(selectedDay) + 12 * 36e5);
function openFood(meal) {
  lens.foodDay = Math.round((sod(selectedDay) - sod(Date.now())) / 864e5);
  foodPicker(meal);
}
function foodEntrySheet(entry) {
  openSheet((el, close) => {
    let meal = entry.meal;
    el.innerHTML = `<h2>Edit entry</h2><div class="stack">
      <div class="chips">${Object.entries(MEAL_LABEL).map(([k, l]) => `<button class="chip ${k === meal ? 'on' : ''}" data-m="${k}">${l}</button>`).join('')}</div>
      <input class="field" id="fn" value="${esc(entry.name)}" placeholder="Name">
      <div class="row" style="gap:8px"><label class="m-field"><span>Grams</span><input class="field" id="fg" type="number" value="${entry.grams || ''}"></label><label class="m-field"><span>kcal</span><input class="field" id="fk" type="number" value="${entry.kcal}"></label></div>
      <div class="row" style="gap:8px"><label class="m-field"><span>Protein g</span><input class="field" id="fp" inputmode="decimal" value="${F.gramsBare(entry.proteinDg || 0)}"></label><label class="m-field"><span>Carbs g</span><input class="field" id="fc" inputmode="decimal" value="${F.gramsBare(entry.carbsDg || 0)}"></label><label class="m-field"><span>Fat g</span><input class="field" id="ff" inputmode="decimal" value="${F.gramsBare(entry.fatDg || 0)}"></label></div></div>
      <div class="actions"><button class="btn ghost" data-v="del" style="margin-right:auto">Delete</button><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
    el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { meal = b.dataset.m; el.querySelectorAll('[data-m]').forEach(y => y.classList.toggle('on', y === b)); });
    // Changing the grams rescales everything, as long as the entry came from a library food.
    const grams = el.querySelector('#fg');
    grams.oninput = () => {
      const g = F.parseInt(grams.value); if (!(g > 0) || !(entry.grams > 0)) return;
      const k = g / entry.grams;
      el.querySelector('#fk').value = Math.round(entry.kcal * k);
      el.querySelector('#fp').value = F.gramsBare(Math.round((entry.proteinDg || 0) * k));
      el.querySelector('#fc').value = F.gramsBare(Math.round((entry.carbsDg || 0) * k));
      el.querySelector('#ff').value = F.gramsBare(Math.round((entry.fatDg || 0) * k));
    };
    const dg = id => Math.round((parseFloat(String(el.querySelector(id).value).replace(',', '.')) || 0) * 10);
    el.querySelector('[data-v="0"]').onclick = () => close();
    el.querySelector('[data-v="del"]').onclick = () => { update(x => { x.sport.foodEntries = x.sport.foodEntries.filter(y => y.id !== entry.id); tombstone(x, 'sport', `fe:${entry.id}`); }); close(); };
    el.querySelector('[data-v="1"]').onclick = () => {
      const kcal = F.parseInt(el.querySelector('#fk').value);
      if (!(kcal >= 0)) return shake(el.querySelector('#fk'));
      update(x => { const r = x.sport.foodEntries.find(y => y.id === entry.id); if (r) Object.assign(r, { meal, name: el.querySelector('#fn').value.trim() || entry.name, grams: F.parseInt(grams.value), kcal, proteinDg: dg('#fp'), carbsDg: dg('#fc'), fatDg: dg('#ff') }); });
      close();
    };
  }, { width: 560 });
}
