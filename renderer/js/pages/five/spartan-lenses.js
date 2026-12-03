// Spartan's food picker (the phone's SportFoodSheet) and the watch (Garmin / Strava) lens.
//
// FOOD is the calorie tracker: the day's budget, what is left, macros against their targets,
// water, the meals, and a food picker that gets faster with use (recent / most eaten first,
// SportFoodItem.useCount - the phone's rule). A food entry keeps its OWN copied macros, so fixing
// a food later never rewrites what was logged from it last year.
// STATS is the period view (a week free; month and year are Pro, as on the phone).
// The WATCH lens reads the phone's Health Connect days (sync kind "health") and the workouts and
// sleep the watch wrote into the sport log. The laptop has no Health Connect of its own, so all of
// it arrives from the phone.
import { getState, update } from '../../store.js';
import { esc, openSheet, toast } from '../../ui.js';
import { play } from '../../sound.js';
import { shake } from '../../motion.js';
import { startOfDay, addDays, isoDow } from '../../logic.js';
import { tombstone } from '../../sync.js';
import { isPro, requirePro } from '../../pro.js';
import { MEALS, mealFor, newFoodEntry, sessionKcal, targetKcal, sportDayKey } from './data.js';

export const lens = { foodDay: 0, statsPeriod: 'WEEK', statsOffset: 0, watchSpan: 'WEEK', watchDay: 0 };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const g = dg => Math.round((dg || 0) / 10);            // decigrams -> grams
const dayLabel = d => { const t = startOfDay(), x = startOfDay(d); return x === t ? 'Today' : x === startOfDay(addDays(new Date(), -1)) ? 'Yesterday' : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };
const hm = min => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;

/** Logs [grams] of a library food on the day being looked at, and moves the food up the picker. */
function logFood(item, grams, meal) {
  const day = addDays(new Date(), lens.foodDay);
  logFoodItem(item, grams, meal, lens.foodDay === 0 ? Date.now() : startOfDay(day) + 12 * 36e5);
}

/** One library food into the diary at [at] - the phone's SportMath.scaleFood + addFoodEntry. */
export function logFoodItem(item, grams, meal, at) {
  const k = grams / 100;
  update(x => {
    x.sport.foodEntries.push(newFoodEntry({
      name: item.brand ? `${item.name} · ${item.brand}` : item.name, grams, meal, dateMillis: at, foodItemId: item.id,
      kcal: Math.trunc(item.kcalPer100 * k), proteinDg: Math.trunc(item.proteinDgPer100 * k), carbsDg: Math.trunc(item.carbsDgPer100 * k), fatDg: Math.trunc(item.fatDgPer100 * k)
    }));
    const f = x.sport.foods.find(y => y.id === item.id);
    if (f) { f.useCount = (f.useCount | 0) + 1; f.lastUsedAt = Date.now(); }
  });
  play('coin');
}

/** The phone's redesigned add-food sheet: search + new + quick add on top, a + per row that logs
 *  at the remembered portion without closing, and "Create “query”" when nothing matches. */
export function foodPicker(meal) {
  let tab = 'recent', q = '', basket = 0;
  openSheet((el, close) => {
    const draw = () => {
      const foods = getState().sport.foods;
      let list = [...foods];
      if (q) list = list.filter(f => `${f.name} ${f.brand || ''}`.toLowerCase().includes(q.toLowerCase()));
      else if (tab === 'recent') list = list.filter(f => f.lastUsedAt).sort((a, b) => b.lastUsedAt - a.lastUsedAt);
      else if (tab === 'most') list = list.filter(f => f.useCount).sort((a, b) => b.useCount - a.useCount);
      else list = list.filter(f => !f.builtIn).sort((a, b) => a.name.localeCompare(b.name));
      el.innerHTML = `<div class="row-between"><h2>${MEALS.find(m => m[0] === meal)?.[1] || 'Food'}</h2><div class="chips">${MEALS.map(([k, l]) => `<button class="chip ${k === meal ? 'on' : ''}" data-meal="${k}">${l}</button>`).join('')}</div></div>
        <div class="row" style="gap:8px"><input class="field" id="fq" placeholder="Search your foods" value="${esc(q)}" autofocus><button class="btn" data-act="new">NEW FOOD</button><button class="btn" data-act="quick">QUICK ADD</button></div>
        ${q ? '' : `<div class="chips" style="margin:10px 0">${[['recent', 'Recent'], ['most', 'Most eaten'], ['mine', 'My foods']].map(([k, l]) => `<button class="chip ${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>`}
        <div class="fp-list">${list.slice(0, 80).map(f => `<div class="fp-row"><div><b>${esc(f.name)}</b><span class="small muted">${f.brand ? esc(f.brand) + ' · ' : ''}${f.kcalPer100} kcal / 100 g${f.servingGrams ? ` · ${esc(f.servingName || 'portion')} ${f.servingGrams} g` : ''}</span></div>
            <input class="field fp-g" data-g="${esc(f.id)}" type="number" min="1" value="${f.servingGrams || 100}"><span class="small muted">g</span><button class="btn solid fp-add" data-add="${esc(f.id)}">+</button></div>`).join('')
          || `<div class="muted" style="padding:20px 0">${q ? `No food called “${esc(q)}” yet. <button class="textbtn" data-act="create">CREATE “${esc(q)}”</button>` : tab === 'mine' ? 'Foods you create show up here.' : 'Nothing yet - search, or create a food.'}</div>`}</div>
        <div class="actions"><span class="small muted" style="margin-right:auto">${basket ? `${basket} added` : ''}</span><button class="btn solid" data-v="0">Done</button></div>`;
      const fq = el.querySelector('#fq');
      fq.oninput = () => { q = fq.value; const pos = fq.selectionStart; draw(); const f2 = el.querySelector('#fq'); f2.focus(); f2.setSelectionRange(pos, pos); };
      el.querySelectorAll('[data-meal]').forEach(b => b.onclick = () => { meal = b.dataset.meal; draw(); });
      el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
      el.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
        const f = getState().sport.foods.find(x => x.id === b.dataset.add);
        const grams = Math.max(1, parseInt(el.querySelector(`[data-g="${b.dataset.add}"]`).value, 10) || 100);
        logFood(f, grams, meal); basket++;
        b.textContent = '✓'; setTimeout(draw, 350);
      });
      el.querySelector('[data-v="0"]').onclick = () => close();
      el.querySelector('[data-act="new"]').onclick = () => newFoodForm(el, q, draw);
      const create = el.querySelector('[data-act="create"]');
      if (create) create.onclick = () => newFoodForm(el, q, draw);
      el.querySelector('[data-act="quick"]').onclick = () => quickAdd(el, meal, () => { basket++; draw(); });
    };
    draw();
  }, { width: 760 });
}

function newFoodForm(el, name, back) {
  el.innerHTML = `<h2>New food</h2><div class="stack">
      <input class="field" id="nn" placeholder="Name" value="${esc(name)}" autofocus>
      <input class="field" id="nb" placeholder="Brand (optional)">
      <div class="set-sub">Per 100 g</div>
      <div class="row" style="gap:8px"><input class="field" id="nk" type="number" placeholder="kcal"><input class="field" id="np" type="number" step="0.1" placeholder="protein g"><input class="field" id="nc" type="number" step="0.1" placeholder="carbs g"><input class="field" id="nf" type="number" step="0.1" placeholder="fat g"></div>
      <div class="row" style="gap:8px"><input class="field" id="nsn" placeholder="Portion name (a slice, a bowl…)"><input class="field" id="nsg" type="number" placeholder="Portion grams"></div>
    </div><div class="actions"><button class="btn ghost" data-v="0">Back</button><button class="btn solid" data-v="1">Save food</button></div>`;
  el.querySelector('[data-v="0"]').onclick = back;
  el.querySelector('[data-v="1"]').onclick = () => {
    const n = el.querySelector('#nn').value.trim();
    const k = parseInt(el.querySelector('#nk').value, 10);
    if (!n) return shake(el.querySelector('#nn'));
    if (!(k >= 0)) return shake(el.querySelector('#nk'));
    const dg = id => Math.round((parseFloat(String(el.querySelector(id).value).replace(',', '.')) || 0) * 10);
    update(x => x.sport.foods.push({ id: crypto.randomUUID(), name: n, brand: el.querySelector('#nb').value.trim(), kcalPer100: k, proteinDgPer100: dg('#np'), carbsDgPer100: dg('#nc'), fatDgPer100: dg('#nf'),
      servingName: el.querySelector('#nsn').value.trim(), servingGrams: parseInt(el.querySelector('#nsg').value, 10) || 0, builtIn: false, useCount: 0, lastUsedAt: 0 }));
    toast('Food saved - add it with +');
    back();
  };
}

function quickAdd(el, meal, back) {
  el.innerHTML = `<h2>Quick add</h2><div class="stack"><input class="field" id="qn" placeholder="What" autofocus><div class="row" style="gap:8px"><input class="field" id="qk" type="number" placeholder="kcal"><input class="field" id="qp" type="number" step="0.1" placeholder="protein g (optional)"></div></div>
    <div class="actions"><button class="btn ghost" data-v="0">Back</button><button class="btn solid" data-v="1">Add</button></div>`;
  el.querySelector('[data-v="0"]').onclick = back;
  el.querySelector('[data-v="1"]').onclick = () => {
    const k = parseInt(el.querySelector('#qk').value, 10);
    if (!(k > 0)) return shake(el.querySelector('#qk'));
    const day = addDays(new Date(), lens.foodDay);
    update(x => x.sport.foodEntries.push(newFoodEntry({ name: el.querySelector('#qn').value.trim() || 'Quick add', kcal: k, meal,
      proteinDg: Math.round((parseFloat(String(el.querySelector('#qp').value).replace(',', '.')) || 0) * 10), dateMillis: lens.foodDay === 0 ? Date.now() : startOfDay(day) + 12 * 36e5 })));
    play('coin');
    back();
  };
}

// ================================================================== WATCH (Garmin / Strava)
const ORIGIN = { 'com.garmin.android.apps.connectmobile': 'Garmin', 'com.strava': 'Strava', 'com.sec.android.app.shealth': 'Samsung Health', 'com.fitbit.FitbitMobile': 'Fitbit', 'fi.polar.polarflow': 'Polar', 'com.stt.android.suunto': 'Suunto', 'com.coros.coros': 'COROS', 'com.whoop.android': 'WHOOP', 'com.ouraring.oura': 'Oura' };

/** "Garmin" if the watch data came from Garmin Connect, else Strava, else the app, else "Watch". Null = nothing connected. */
export function watchLabel(s) {
  const days = Object.keys(s.health || {}).filter(k => k.startsWith('h:'));
  const origins = s.health?.origins?.list || [];
  const workouts = (s.sport.sessions || []).some(x => x.source) || (s.sport.sleep || []).some(x => x.source);
  if (!days.length && !workouts) return null;
  const named = origins.map(o => ORIGIN[o]).filter(Boolean);
  const src = (s.sport.sessions || []).map(x => ORIGIN[x.source] || '').find(Boolean);
  return named.includes('Garmin') || src === 'Garmin' ? 'Garmin' : named.includes('Strava') || src === 'Strava' ? 'Strava' : named[0] || src || 'Watch';
}

const dayKey = d => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
const hday = (s, d) => s.health?.[`h:${dayKey(d)}`] || null;

function bars(values, labels, { fmt = v => v, hi = -1 } = {}) {
  const max = Math.max(1, ...values);
  const every = Math.ceil(values.length / 10);
  return `<div class="w-bars">${values.map((v, i) => `<div class="w-bar ${i === hi ? 'hi' : ''}" title="${esc(labels[i])}: ${esc(String(fmt(v)))}"><div class="cap"><i style="--h:${v ? Math.max(4, v / max * 100) : 0}%"></i></div><span>${i % every === 0 || i === values.length - 1 ? esc(labels[i]) : ''}</span></div>`).join('')}</div>`;
}

function line(values, labels) {
  const pts = values.map((v, i) => [i, v]).filter(p => p[1] > 0);
  if (pts.length < 2) return '<div class="muted small" style="padding:14px 0">Not enough readings yet.</div>';
  const W = 560, H = 130, lo = Math.min(...pts.map(p => p[1])) - 2, hi = Math.max(...pts.map(p => p[1])) + 2;
  const x = i => (i / Math.max(1, values.length - 1)) * (W - 20) + 10, y = v => 10 + (H - 30) * (1 - (v - lo) / (hi - lo));
  const every = Math.ceil(values.length / 8);
  return `<svg viewBox="0 0 ${W} ${H}" class="m-trend"><path d="${pts.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}" class="line"/>${pts.map(([i, v]) => `<circle cx="${x(i)}" cy="${y(v)}" r="3" class="dot"/>`).join('')}
    ${labels.map((l, i) => i % every === 0 ? `<text x="${x(i)}" y="${H - 4}" class="ax" text-anchor="middle">${esc(l)}</text>` : '').join('')}</svg>`;
}

function sleepFor(s, d) {
  // A night belongs to the day it ends on.
  const from = startOfDay(d), to = startOfDay(addDays(d, 1));
  return (s.sport.sleep || []).filter(x => (x.endMillis || x.dateMillis) >= from && (x.endMillis || x.dateMillis) < to).sort((a, b) => b.totalMinutes - a.totalMinutes)[0] || null;
}

/** Sleep score, GarminInsights: duration vs 8 h 50%, deep share vs 15% 20%, REM vs 20% 20%, awake 10%. */
function sleepScore(n) {
  if (!n || !n.totalMinutes) return null;
  const t = n.totalMinutes, dur = Math.min(1, t / 480);
  if (!(n.deepMinutes || n.remMinutes || n.lightMinutes)) return Math.round(dur * 100);
  const deep = Math.min(1, (n.deepMinutes / t) / 0.15), rem = Math.min(1, (n.remMinutes / t) / 0.2), awake = Math.max(0, 1 - (n.awakeMinutes || 0) / Math.max(1, t) / 0.1);
  return Math.round((dur * 0.5 + deep * 0.2 + rem * 0.2 + awake * 0.1) * 100);
}

export function renderWatch(s) {
  const name = watchLabel(s) || 'Watch';
  // Free is the last 7 days, as on the phone (HealthLens): Day and Week, Day no further back than 6.
  const pro = isPro();
  if (!pro) { if (lens.watchSpan === 'MONTH') lens.watchSpan = 'WEEK'; lens.watchDay = Math.max(lens.watchDay, -6); }
  const span = lens.watchSpan;
  const today = new Date();
  const n = span === 'DAY' ? 1 : span === 'WEEK' ? 7 : 30;
  const end = span === 'DAY' ? addDays(today, lens.watchDay) : today;
  const days = Array.from({ length: n }, (_, i) => addDays(end, i - n + 1));
  const H = days.map(d => hday(s, d));
  const lbl = days.map(d => span === 'WEEK' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] : String(d.getDate()));
  const sum = k => H.reduce((a, h) => a + (h?.[k] || 0), 0);
  const avgOf = k => { const v = H.map(h => h?.[k] || 0).filter(Boolean); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
  const nights = days.map(d => sleepFor(s, d));
  const workouts = (s.sport.sessions || []).filter(x => x.source && x.dateMillis >= startOfDay(days[0]) && x.dateMillis < startOfDay(addDays(end, 1))).sort((a, b) => b.dateMillis - a.dateMillis);
  const sportName = id => s.sport.disciplines.find(d => d.id === id)?.name || 'Workout';
  const card = (title, big, cap, body = '') => `<div class="card pad w-card" data-rise><div class="eyebrow">${title}</div><div class="w-big">${big}</div><div class="small muted">${cap}</div>${body}</div>`;
  const noData = !H.some(Boolean) && !nights.some(Boolean) && !workouts.length;
  let cards = '';
  if (span === 'DAY') {
    const h = H[0] || {};
    const hr = (h.hrAvgByHour || []).length === 24 ? h.hrAvgByHour : null;
    const night = nights[0];
    cards = [
      card('STEPS', (h.steps || 0).toLocaleString('en').replace(/,/g, ' '), `${((h.distanceMeters || 0) / 1000).toFixed(1).replace('.', ',')} km${h.floorsTenths ? ` · ${Math.round(h.floorsTenths / 10)} floors` : ''}`,
        (h.stepsByHour || []).length === 24 ? bars(h.stepsByHour, h.stepsByHour.map((_, i) => `${i}:00`)) : ''),
      card('HEART RATE', h.restingHr ? `${h.restingHr} <span class="w-unit">bpm resting</span>` : '—', h.hrAvg ? `average ${h.hrAvg} · ${h.hrMin || '—'}–${h.hrMax || '—'} bpm` : 'no readings', hr ? line(hr, hr.map((_, i) => `${i}h`)) : ''),
      card('ACTIVE CALORIES', String(h.activeKcal || 0), `${h.totalKcal || 0} kcal in total`, (h.activeKcalByHour || []).length === 24 ? bars(h.activeKcalByHour, h.activeKcalByHour.map((_, i) => `${i}:00`)) : ''),
      card('SLEEP', night ? hm(night.totalMinutes) : '—', night ? `score ${sleepScore(night)} · deep ${hm(night.deepMinutes)} · REM ${hm(night.remMinutes)} · light ${hm(night.lightMinutes)}` : 'no night recorded',
        night && (night.deepMinutes || night.remMinutes) ? `<div class="w-stack"><i class="deep" style="flex:${night.deepMinutes}"></i><i class="rem" style="flex:${night.remMinutes}"></i><i class="light" style="flex:${night.lightMinutes}"></i><i class="awake" style="flex:${night.awakeMinutes || 0}"></i></div><div class="w-legend"><span class="deep">Deep</span><span class="rem">REM</span><span class="light">Light</span><span class="awake">Awake</span></div>` : ''),
      ...(!pro ? [card('BODY', 'Pro', 'HRV, SpO₂, VO₂ max and breathing are part of Pro.')] : h.hrvTenths || h.spo2Tenths || h.vo2MaxTenths || h.respirationTenths ? [card('BODY', [h.hrvTenths ? `HRV ${Math.round(h.hrvTenths / 10)} ms` : '', h.vo2MaxTenths ? `VO₂ max ${(h.vo2MaxTenths / 10).toFixed(1)}` : ''].filter(Boolean).join(' · ') || '—',
        [h.spo2Tenths ? `SpO₂ ${(h.spo2Tenths / 10).toFixed(1)}%` : '', h.respirationTenths ? `${(h.respirationTenths / 10).toFixed(1)} breaths/min` : ''].filter(Boolean).join(' · '))] : [])
    ].join('');
  } else {
    const steps = H.map(h => h?.steps || 0);
    const rhr = H.map(h => h?.restingHr || 0);
    const act = H.map(h => h?.activeKcal || 0);
    const sl = nights.map(x => x?.totalMinutes || 0);
    const scores = nights.map(sleepScore).filter(v => v != null);
    cards = [
      card('STEPS', Math.round(avgOf('steps')).toLocaleString('en').replace(/,/g, ' '), `a day · ${sum('steps').toLocaleString('en').replace(/,/g, ' ')} in total · ${(sum('distanceMeters') / 1000).toFixed(1).replace('.', ',')} km`, bars(steps, lbl, { hi: n - 1 })),
      card('RESTING HEART RATE', avgOf('restingHr') ? `${Math.round(avgOf('restingHr'))} <span class="w-unit">bpm</span>` : '—', 'lower over time = fitter heart', line(rhr, lbl)),
      card('SLEEP', sl.some(Boolean) ? hm(sl.filter(Boolean).reduce((a, b) => a + b, 0) / sl.filter(Boolean).length) : '—', scores.length ? `a night · score ${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)}` : 'a night',
        `<div class="w-bars">${nights.map((x, i) => `<div class="w-bar" title="${esc(lbl[i])}"><div class="cap stack">${x ? `<i class="deep" style="height:${x.deepMinutes / 600 * 100}%"></i><i class="rem" style="height:${x.remMinutes / 600 * 100}%"></i><i class="light" style="height:${(x.lightMinutes || (x.hasStages ? 0 : x.totalMinutes)) / 600 * 100}%"></i>` : ''}</div><span>${i % Math.ceil(n / 10) === 0 ? esc(lbl[i]) : ''}</span></div>`).join('')}</div>`),
      card('ACTIVE CALORIES', String(Math.round(avgOf('activeKcal'))), `a day · ${sum('activeKcal')} in total`, bars(act, lbl, { hi: n - 1 }))
    ].join('');
  }
  const wlist = workouts.length ? `<div class="card pad" data-rise><div class="eyebrow">WORKOUTS FROM ${esc(name.toUpperCase())}</div>${workouts.slice(0, 30).map(x => `<div class="s-item"><span>${esc(sportName(x.disciplineId))}${x.title ? ` · <span class="muted">${esc(x.title)}</span>` : ''}</span><span class="small">${dayLabel(new Date(x.dateMillis))} · ${Math.round(x.durationSeconds / 60)} min${x.distanceMeters ? ` · ${(x.distanceMeters / 1000).toFixed(1).replace('.', ',')} km` : ''}${x.avgHeartRate ? ` · ${x.avgHeartRate} bpm` : ''}</span></div>`).join('')}</div>` : '';
  return `
    <div class="f-head" data-rise>
      <div class="chips">${[['DAY', 'Day'], ['WEEK', 'Week'], ['MONTH', 'Month']].map(([k, l]) => `<button class="chip ${span === k ? 'on' : ''}" data-ws="${k}">${l}${k === 'MONTH' && !pro ? '<span class="pro-lock">PRO</span>' : ''}</button>`).join('')}</div>
      ${span === 'DAY' ? `<div class="m-nav"><button class="btn ghost" data-wd="-1">‹</button><span class="eyebrow">${esc(dayLabel(end).toUpperCase())}</span><button class="btn ghost" data-wd="1" ${lens.watchDay >= 0 ? 'disabled' : ''}>›</button></div>` : `<span class="eyebrow">LAST ${n} DAYS</span>`}
    </div>
    ${noData ? `<div class="card pad" data-rise><div class="t1">Nothing from ${esc(name)} for this ${span.toLowerCase()} yet.</div><div class="muted">The phone reads your watch through Health Connect and sends it here when it syncs. Open the app on the phone and it arrives.</div></div>` : `<div class="w-grid">${cards}</div>${wlist}`}`;
}

export function wireWatch(el, rerender) {
  el.querySelectorAll('[data-ws]').forEach(b => b.onclick = () => { if (b.dataset.ws === 'MONTH' && !requirePro('The month view of your watch data is part of Pro.')) return; lens.watchSpan = b.dataset.ws; rerender(); play('swish'); });
  el.querySelectorAll('[data-wd]').forEach(b => b.onclick = () => {
    const next = Math.min(0, lens.watchDay + (+b.dataset.wd));
    if (next < -6 && !requirePro('Free shows the last 7 days. Older days are Pro.')) return;
    lens.watchDay = next; rerender();
  });
}

export { tombstone };
