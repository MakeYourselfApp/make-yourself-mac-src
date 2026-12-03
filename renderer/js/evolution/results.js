// YOUR RESULTS and BODY WEIGHT - the phone's EvolutionResults and EvolutionWeight.
//
// A RESULT is something the person did and chose to write down - "-12 kg", "First marathon",
// a whole sentence. No limit on how many, none on how long. In the film they come first, before
// what the app measured itself; the film holds the newest FILM_RESULTS of them.
//
// BODY WEIGHT is deliberately not a result: it is a reading, taken again and again. Off until
// asked for in Evolve's settings, then one slim line on the hub with its own rhythm (every day or
// once a week). The readings are Spartan's weigh-ins - one weight per day, one place it is kept.
import { getState, update } from '../store.js';
import { E, set, daysBetween, startOfDay } from './store.js';

export const FILM_RESULTS = 8;

/** Oldest first, in the order they were added. */
export const results = () => E().results || [];

/** Adds or replaces (same id). Blank value AND blank label is not a result. */
export function putResult(r) {
  const clean = { id: r.id || Date.now(), value: (r.value || '').trim(), label: (r.label || '').trim() };
  if (!clean.value && !clean.label) return;
  set(e => {
    const list = e.results || (e.results = []);
    const at = list.findIndex(x => x.id === clean.id);
    if (at >= 0) list[at] = clean; else list.push(clean);
  });
}
export const removeResult = id => set(e => { e.results = (e.results || []).filter(x => x.id !== id); });

const NUMBER = /^([^\d]{0,3}?)(\d{1,9}(?:[.,]\d{1,2})?)(.*)$/;
const card = (number, prefix, suffix, label, fixedText) => ({ number, decimals: 0, prefix, suffix, label, detail: '', score: Infinity, fixedText });

/** The film card. A leading whole number under 1000 counts up; everything else is shown as typed. */
export function toAchievement(r) {
  if (!r.value) return card(0, '', '', '', r.label);                   // no value: the label is the headline
  const m = NUMBER.exec(r.value);
  if (m && /^\d+$/.test(m[2]) && +m[2] < 1000) return card(+m[2], m[1], m[3], r.label);
  return card(0, '', '', r.label, r.value);
}

/** What the film shows: the user's own results first, then the app's measured ones. */
export function forFilm(measured) {
  const own = results().slice(-FILM_RESULTS).map(toAchievement);
  return [...own, ...measured.slice(0, Math.min(4, Math.max(0, FILM_RESULTS - own.length)))];
}

// ---------- Body weight ----------
export const WEIGHT_MODES = ['off', 'daily', 'weekly'];
export const weightMode = () => (WEIGHT_MODES.includes(E().weightMode) ? E().weightMode : 'off');
export const setWeightMode = m => set(e => { e.weightMode = m; });

/** latest / delta in grams (null when there is nothing to say), and whether a reading is due. */
export function weightState(sinceMs) {
  const all = (getState().sport?.weighIns || []).filter(w => w.grams > 0).sort((a, b) => a.dateMillis - b.dateMillis);
  const latest = all[all.length - 1] || null;
  // "Since day 1" starts at the first reading on or after the first photo's day.
  const first = all.find(w => daysBetween(sinceMs, w.dateMillis) >= 0) || null;
  const age = latest ? daysBetween(latest.dateMillis, Date.now()) : null;
  const mode = weightMode();
  return {
    latest: latest?.grams ?? null, latestAt: latest?.dateMillis ?? 0,
    delta: latest && first && first !== latest ? latest.grams - first.grams : null,
    due: mode === 'daily' ? age == null || age >= 1 : mode === 'weekly' ? age == null || age >= 7 : false
  };
}

/** "82.4", "82,4" or "82" -> grams; null for anything that is not a body weight. */
export function parseKg(text) {
  const kg = parseFloat(String(text).trim().replace(',', '.'));
  if (!Number.isFinite(kg) || kg < 20 || kg > 400) return null;
  return Math.round(kg * 10) * 100;
}

/** "82,5 kg" / "80 kg" - the way Spartan prints a weight. */
export function kgText(grams) {
  const a = Math.abs(grams), whole = Math.floor(a / 1000), tenth = Math.floor((a % 1000) / 100);
  return `${grams < 0 ? '-' : ''}${whole}${tenth ? `,${tenth}` : ''} kg`;
}

/** Today's reading into Spartan's log: one per day, replaced rather than appended. */
export function logWeight(grams) {
  update(x => {
    const day = startOfDay(Date.now());
    const row = x.sport.weighIns.find(w => startOfDay(w.dateMillis) === day);
    if (row) row.grams = grams; else x.sport.weighIns.push({ id: crypto.randomUUID(), dateMillis: day + 8 * 36e5, grams, externalId: '' });
    x.sport.profile = { ...x.sport.profile, weightGrams: grams };
  });
}
