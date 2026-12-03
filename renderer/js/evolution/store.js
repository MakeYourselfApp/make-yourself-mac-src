// EVOLUTION - one photo of yourself on a rhythm you pick, kept for years, played back as a film.
// The phone's EvolutionStore + EvolutionText, line for line where the rules are the same.
//
// WHERE THE PHOTOS LIVE: userData/evolution/photos/evo_<takenAtMillis>.jpg (main.js), and - for
// Pro, signed in - the account's cloud folder users/{uid}/evolution, the SAME folder the phone
// uses (cloud.js here). So a photo taken on the phone plays in the laptop's film and the other way
// round. The file name is the record; listing the folder is reading the data.
//
// ONE PHOTO PER SLOT. A slot is the calendar period the cadence names - the day, the week (starting
// on the anchor's weekday), the month or the year. A second photo in the same slot REPLACES the
// first: a timelapse is only a timelapse if the spacing is even.
import { getState, update } from '../store.js';
import { dateLocale } from '../i18n.js';

export const CADENCES = ['daily', 'weekly', 'monthly', 'yearly'];
export const GUIDES = ['face', 'body', 'grid', 'off'];
export const PHOTO_W = 1080, PHOTO_H = 1440;
export const THUMB_W = 270, THUMB_H = 360;
/** The most one stored photo may weigh - a third of what storage.rules would accept. */
export const MAX_BYTES = 1024 * 1024;
/** Spans (days since the first photo) at which a film is "ready" and the app says so. */
export const MILESTONE_DAYS = [7, 30, 60, 90, 180, 365, 730, 1095, 1460, 1825, 2555, 3650];

export const E = () => getState().evolution;
export const set = fn => update(s => fn(s.evolution), { silent: true });

// ---------- Days (never step by 24 h - DST) ----------
export const startOfDay = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
export const addDays = (ms, n) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); };
export const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / 864e5);

// ---------- Photos (a cache of the folder, refreshed after every change) ----------
let photos = [];
const listeners = new Set();
export const all = () => photos;
export const first = () => photos[0] || null;
export const latest = () => photos[photos.length - 1] || null;
export const onPhotos = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export const src = p => `media://${p.name}`;
export const thumbSrc = p => `media://evot_${p.name.slice(4)}`;

export async function refresh() {
  photos = window.desktop?.evo ? await window.desktop.evo.list() : [];
  listeners.forEach(fn => fn(photos));
  return photos;
}

/** "Day N" of a frame: calendar days since the first photo, the first being day 1. */
export const dayNumber = (f, p) => daysBetween(f.takenAt, p.takenAt) + 1;
export const today = () => (photos.length ? daysBetween(photos[0].takenAt, Date.now()) + 1 : 1);

// ---------- Settings ----------
export const cadence = () => (CADENCES.includes(E().cadence) ? E().cadence : 'daily');
/** Changing the rhythm moves the ANCHOR to today: "weekly" means every week on the day you chose it. */
export function setCadence(c) { set(e => { e.cadence = c; e.anchor = Date.now(); e.setUp = true; }); }
const anchor = () => E().anchor > 0 ? E().anchor : Date.now();

// ---------- Rhythm ----------
const p2 = n => String(n).padStart(2, '0');
function weekStart(ms, weekday) {
  let day = startOfDay(ms);
  for (let g = 0; new Date(day).getDay() !== weekday && g < 7; g++) day = addDays(day, -1);
  return day;
}
/** The calendar period [ms] falls in. Two photos with the same key are one frame. */
export function slotKey(c, ms) {
  const d = new Date(ms);
  if (c === 'weekly') return 'W' + weekStart(ms, new Date(anchor()).getDay());
  if (c === 'monthly') return `${d.getFullYear()}${p2(d.getMonth() + 1)}`;
  if (c === 'yearly') return `${d.getFullYear()}`;
  return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
}
export function photoInCurrentSlot(now = Date.now()) {
  const c = cadence(), slot = slotKey(c, now);
  return [...photos].reverse().find(p => slotKey(c, p.takenAt) === slot) || null;
}
const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
/** The day inside the current slot the photo is FOR. */
export function dueDayInCurrentSlot(now = Date.now()) {
  const a = new Date(anchor());
  const t = new Date(startOfDay(now));
  switch (cadence()) {
    case 'weekly': return weekStart(now, a.getDay());
    case 'monthly': return new Date(t.getFullYear(), t.getMonth(), Math.min(a.getDate(), daysInMonth(t.getFullYear(), t.getMonth()))).getTime();
    case 'yearly': return new Date(t.getFullYear(), a.getMonth(), Math.min(a.getDate(), daysInMonth(t.getFullYear(), a.getMonth()))).getTime();
    default: return t.getTime();
  }
}
/** True when today is (or is past) this slot's photo day and the slot is still empty. */
export const isDue = (now = Date.now()) => !photoInCurrentSlot(now) && startOfDay(now) >= dueDayInCurrentSlot(now);
/** Days until the next photo is due - 0 when it is due now. */
export function daysUntilDue(now = Date.now()) {
  if (isDue(now)) return 0;
  const t = startOfDay(now), due = dueDayInCurrentSlot(now), c = cadence();
  if (!photoInCurrentSlot(now) && due > t) return daysBetween(t, due);
  for (let i = 1; i <= 400; i++) {
    const probe = addDays(t, i);
    if (slotKey(c, probe) !== slotKey(c, now) && startOfDay(probe) >= dueDayInCurrentSlot(probe)) return i;
  }
  return 1;
}
function previousSlot(c, ms) {
  const d = new Date(startOfDay(ms));
  if (c === 'weekly') return addDays(ms, -7);
  if (c === 'monthly') return new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  if (c === 'yearly') return new Date(d.getFullYear() - 1, 0, 1).getTime();
  return addDays(ms, -1);
}
/** Slots in a row with a photo, ending with the current one (or the one before, while it is open). */
export function streak(now = Date.now()) {
  const c = cadence();
  const keys = new Set(photos.map(p => slotKey(c, p.takenAt)));
  if (!keys.size) return 0;
  let cursor = now, n = 0;
  if (!keys.has(slotKey(c, cursor))) cursor = previousSlot(c, cursor);
  while (keys.has(slotKey(c, cursor)) && n < 5000) { n++; cursor = previousSlot(c, cursor); }
  return n;
}

// ---------- Milestones ----------
export const spanDays = () => (photos.length ? daysBetween(photos[0].takenAt, latest().takenAt) + 1 : 0);
export const reachedMilestone = () => [...MILESTONE_DAYS].reverse().find(m => spanDays() >= m) || 0;
export const unseenMilestone = () => (reachedMilestone() > (E().seenMilestone || 0) ? reachedMilestone() : 0);
export const markMilestoneSeen = () => set(e => { e.seenMilestone = reachedMilestone(); });
export function nextMilestone() {
  const span = spanDays();
  const next = MILESTONE_DAYS.find(m => m > span);
  return next ? { days: next, inDays: next - span } : null;
}

// ---------- Saving ----------
/** Canvas -> JPEG within MAX_BYTES: quality steps 0.9 -> 0.5, so a busy photo shrinks instead of failing. */
export async function encodeWithinBudget(canvas) {
  for (let q = 0.9; ; q -= 0.1) {
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', q));
    if (blob.size <= MAX_BYTES || q <= 0.51) return new Uint8Array(await blob.arrayBuffer());
  }
}
async function thumbOf(source) {
  const c = document.createElement('canvas');
  c.width = THUMB_W; c.height = THUMB_H;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, THUMB_W, THUMB_H);
  return new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82))).arrayBuffer());
}

/** Stores a finished 1080x1440 frame, replacing whatever sat in the same slot. */
export async function save(canvas, takenAt = Date.now()) {
  const c = cadence(), slot = slotKey(c, takenAt);
  const replaced = photos.filter(p => slotKey(c, p.takenAt) === slot);
  const name = `evo_${takenAt}.jpg`;
  const ok = await window.desktop.evo.save(name, await encodeWithinBudget(canvas), await thumbOf(canvas));
  if (!ok) throw new Error('save failed');
  for (const p of replaced) await remove(p, { refreshAfter: false });
  set(e => { e.setUp = true; if (!e.anchor) e.anchor = Date.now(); });
  await refresh();
  return photos.find(p => p.name === name);
}

/** A photo that came down from the cloud: stored under its own name, thumbnail rebuilt. */
export async function adopt(name, bytes) {
  if (photos.some(p => p.name === name)) return true;
  let bmp;
  try { bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })); } catch (_) { return false; }
  const ok = await window.desktop.evo.save(name, bytes, await thumbOf(bmp));
  bmp.close();
  if (ok) set(e => { e.setUp = true; });
  return ok;
}

/** Deletes one photo here, and remembers it so the next cloud sync deletes it up there too. */
export async function remove(p, { refreshAfter = true } = {}) {
  await window.desktop.evo.remove(p.name);
  set(e => {
    e.uploaded = (e.uploaded || []).filter(n => n !== p.name);
    if (!(e.tombstones || []).includes(p.name)) e.tombstones = [...(e.tombstones || []), p.name];
  });
  if (refreshAfter) await refresh();
}

// ---------- Words (EvolutionText) ----------
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** A span as people think of it: "1 week", "3 months", "2 years". */
export function spanText(days) {
  if (days >= 365) return plural(Math.floor(days / 365), 'year');
  if (days >= 30) return plural(Math.floor(days / 30), 'month');
  if (days >= 7) return plural(Math.floor(days / 7), 'week');
  return plural(days, 'day');
}
export const photosText = n => plural(n, 'photo');
export const dateText = ms => new Date(ms).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
export const timeText = m => `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
export const nextPhotoText = d => (d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${plural(d, 'day')}`);
export const CADENCE_LABEL = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };
export const CADENCE_NOTE = {
  daily: 'The real timelapse. Every change, day by day.',
  weekly: 'One photo a week, on this weekday. A smooth film without the daily habit.',
  monthly: 'Twelve frames a year, on this day of the month. Big jumps, easy to keep.',
  yearly: 'Once a year, on this date. Year against year. The long game.'
};
export const shortSpan = d => (d >= 365 ? `${Math.floor(d / 365)}Y` : d >= 30 ? `${Math.floor(d / 30)}M` : `${Math.floor(d / 7)}W`);
