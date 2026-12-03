// THE ISLAND - a long round pill at the top middle of the screen, over every program.
//
// Resting, it is a small black pill that says where your day is (or the Focus clock while a
// session runs). As the pointer comes close it swells toward it; over it, it opens into five
// quick things, each with its letter:
//   T  Tasks    - today's habits and tasks: tick them off, type one + Enter to add it
//   F  Focus    - the clock with RUN / BREAK (F again runs or breaks), Open Focus for the full page
//   I  Ideas    - write it down, Enter puts it in today's Daedalus page  (W works too)
//   V  Voice    - a voice note into today's Daedalus page (V again stops and saves)
//   D  Dictate  - speak, the words come back as text and are copied, ready to paste anywhere
// Control+Q brings it out from anywhere with its letters live (Control+Q again or Esc puts it away
// completely). Opened by the pointer passing by, the letters stay with the program you are in.
//
// It owns no data: what it shows comes from the app window (island-bridge.js) and what it does is
// asked of the app window, so the one data file keeps one owner.
import { Wave, analyserForStream } from './wave.js';
import { recordAac, canRecordAac } from './audio-aac.js';

const D = window.desktop?.island;
const pad = n => String(n).padStart(2, '0');
const $ = s => document.querySelector(s);
const islandEl = $('#island');
const SECTIONS = [['tasks', 'T', 'Tasks'], ['focus', 'F', 'Focus'], ['ideas', 'I', 'Ideas'], ['voice', 'V', 'Voice'], ['dictate', 'D', 'Dictate']];
const KEYS = { t: 'tasks', f: 'focus', i: 'ideas', w: 'ideas', v: 'voice', d: 'dictate' };

let state = null;          // the app's snapshot
let section = localStorage.getItem('island.section') || 'tasks';
// KEY MODE: opened on purpose (Control+Q or a click) - only then are the letters taken. An island that
// opened because the pointer passed by never catches a key you meant for Chrome.
let keyMode = false;
let expanded = false, pinned = false, hoverTimer = 0, leaveTimer = 0;
let rec = null;            // { kind, started, stream, stop, wave }
let dictated = '';         // the last dictation, shown for Save / Copy
let saved = '';            // a short "done" line under a section

// ------------------------------------------------------------ the island's own numbers
// Small statistics about the island itself, shown in the tiles beside the open section: what was
// captured, ticked and started FROM HERE. They are counters about this window, not app data, so
// they live in its localStorage (60 days kept) and never reach the data file or the phone.
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function loadStats() { try { return JSON.parse(localStorage.getItem('island.stats')) || {}; } catch (_) { return {}; } }
const stats = { days: {}, total: { c: 0, w: 0, t: 0, f: 0 }, ...loadStats() };
/** c = captures (idea, voice note, dictation), w = words, t = tasks ticked, f = Focus runs. */
function count(what, n = 1) {
  const day = stats.days[dayKey()] ||= { c: 0, w: 0, t: 0, f: 0 };
  day[what] += n; stats.total[what] += n;
  const keys = Object.keys(stats.days).sort();
  keys.slice(0, Math.max(0, keys.length - 60)).forEach(k => delete stats.days[k]);
  try { localStorage.setItem('island.stats', JSON.stringify(stats)); } catch (_) {}
}
const words = t => (String(t).trim().match(/\S+/g) || []).length;
function week() {
  const out = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); out.push({ n: stats.days[dayKey(d)]?.c || 0, l: 'SMTWTFS'[d.getDay()] }); }
  return out;
}
function streak() {
  let n = 0; const d = new Date();
  if (!stats.days[dayKey(d)]?.c) d.setDate(d.getDate() - 1);   // today still open
  while (stats.days[dayKey(d)]?.c) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
const big = n => n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : String(n);
function statTiles() {
  const today = stats.days[dayKey()] || { c: 0, w: 0, t: 0, f: 0 };
  const wk = week(), max = Math.max(1, ...wk.map(d => d.n)), sum = wk.reduce((a, d) => a + d.n, 0), st = streak();
  const left = `<div class="stat light"><small>CAPTURED TODAY</small><b>${today.c}</b><em>${today.c === 1 ? 'thought kept' : 'thoughts kept'}</em></div>
    <div class="stat"><small>LAST 7 DAYS</small><div class="bars">${wk.map((d, i) => `<i class="${i === 6 ? 'now' : ''}" style="--h:${Math.max(6, Math.round(d.n / max * 100))}%"><u>${d.l}</u></i>`).join('')}</div><em>${sum} captured${st > 1 ? ` · ${st} days in a row` : ''}</em></div>`;
  const right = `<div class="stat"><small>WORDS</small><b>${big(stats.total.w)}</b><em>${today.w ? `+${big(today.w)} today` : 'written and dictated here'}</em></div>
    <div class="stat"><small>DONE FROM HERE</small><b>${big(stats.total.t)}</b><em>tasks ticked · ${big(stats.total.f)} Focus ${stats.total.f === 1 ? 'run' : 'runs'}</em></div>`;
  return { left, right };
}

// ------------------------------------------------------------ talking to the app
const cmd = (name, arg) => (D ? D.cmd(name, arg) : Promise.resolve(null));
// White Black (the app's style) keeps the white tiles; every other style is the all-black island.
// Liquid Glass makes it a pane of glass, tinted with the app's palette.
// BEHIND THE GLASS. The main process sends a small picture of the screen under this window
// (main.js sendBehind) once, when the island opens; it is drawn on a canvas that fills the window,
// blurred by CSS, and cut to the island's outline every frame WHILE IT IS OPEN. The resting pill is
// plain smoked glass: no picture, no loop - an always-on-top window that repaints every frame and a
// screen capture twice a second made the whole laptop's pointer stutter (1.0.42).
const behind = document.getElementById('behind');
let glassOn = false, behindLoop = 0, behindAt = 0, behindAsked = 0;
D?.on('island:behind', pic => {
  if (!glassOn || !pic?.bgra) return;
  if (behind.width !== pic.w || behind.height !== pic.h) { behind.width = pic.w; behind.height = pic.h; }
  const px = new Uint8ClampedArray(pic.bgra.buffer, pic.bgra.byteOffset, pic.w * pic.h * 4).slice();
  for (let i = 0; i < px.length; i += 4) { const b = px[i]; px[i] = px[i + 2]; px[i + 2] = b; px[i + 3] = 255; }   // BGRA -> RGBA
  behind.getContext('2d').putImageData(new ImageData(px, pic.w, pic.h), 0, 0);
  behindAt = Date.now();
  // Taken on the approach (main.js): kept ready, shown the moment the island opens.
  if (!(expanded || warming)) return;
  behind.classList.add('has');
  if (expanded && !behindLoop) cutBehind();
});
function cutBehind() {
  behindLoop = glassOn && behind.classList.contains('has') ? requestAnimationFrame(cutBehind) : 0;
  if (!behindLoop) return;
  const r = islandEl.getBoundingClientRect(), cs = getComputedStyle(islandEl);
  const rad = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.height / 2, r.width / 2);
  behind.style.clipPath = `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px round ${rad}px)`;
  behind.style.opacity = cs.opacity;
}
function setGlass(on) {
  if (on === glassOn) return;
  glassOn = on;
  D?.glass?.(on);
  behind.classList.toggle('on', on);
  if (!on) behind.classList.remove('has');
}
const wear = () => {
  setGlass(state?.style === 'glass');
  islandEl.dataset.style = state?.style === 'wb' ? 'wb' : state?.style === 'glass' ? 'glass' : 'mono';
  if (state?.tint) islandEl.style.setProperty('--tint', state.tint); else islandEl.style.removeProperty('--tint');
};
D?.on('island:state', s => { state = s; wear(); face(); if (expanded && !typing() && !islandEl.querySelector('.leaving')) draw(); });
// Ctrl+Q, from anywhere: out and open with the letters live - or, if it is open, away completely.
function summon() {
  if (expanded) return hideNow();
  reveal();
  keyMode = true; pinned = true;
  open();
  syncKeys();
}
D?.on('island:summon', summon);
D?.on('island:cursor', (x, y) => pointer(x, y));
cmd('state').then(s => { if (s) { state = s; wear(); face(); } setTimeout(warm, 1500); });

// THE FIRST OPEN. The first swell used to pay for everything at the moment the pointer arrived:
// building the tiles, their styles and layout, the first PAINT of the big panel (text, gradient,
// shadows - nothing of it had ever been drawn), and with glass on the screen capturer starting up
// and the blurred picture's first frame. So shortly after start the island really opens once, at
// 1% opacity and with no animation, for under a second, then folds back. Every later open is warm.
let warmed = false, warming = false;
function warm() {
  if (warmed || expanded) return;
  warmed = true; warming = true;
  try { draw(false); } catch (_) { /* the real open draws it again */ }
  islandEl.classList.add('warming', 'open');
  islandEl.classList.remove('collapsed');
  if (glassOn) D?.behindNow?.();
  setTimeout(() => {
    if (!expanded) { islandEl.classList.remove('open'); islandEl.classList.add('collapsed'); behind.classList.remove('has'); }
    // a timer, not a frame: a window that is not being drawn gets no frames, and the island must
    // never be left at 1%
    setTimeout(() => { islandEl.classList.remove('warming'); warming = false; }, 60);
  }, 900);
}

// ------------------------------------------------------------ the resting pill
const hms = ms => { const t = Math.floor(ms / 1000); return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t % 3600 / 60))}:${pad(t % 60)}`; };
const short = ms => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
function focusElapsed() {
  if (!state) return 0;
  const f = state.focus;
  return f.elapsed + (f.running ? Date.now() - state.at : 0);
}
// THE PILL'S WORDS. It never just sits there saying "nothing planned": every six seconds it says
// something else - the day's score, a fact about the user's own numbers (only ones that are true
// and worth saying, see facts()), or one of sixty lines. Focus and recording take the pill over.
const LINES = ['No zero days.', 'Plan it. Then prove it.', 'Empty day. Your move.', 'Discipline starts now.', 'Nobody is coming. Start.',
  'One task. Then the next.', 'Earn tonight’s sleep.', 'Write the day. Own it.', 'Comfort is the enemy.', 'Make yourself. Today.',
  'Do it tired.', 'Do it anyway.', 'Numbers don’t lie.', 'Be the proof.', 'Win the morning.', 'Finish what you started.',
  'Hard now. Easy later.', 'Small wins. Every day.', 'Stay on the line.', 'Excuses cost streaks.', 'You said you would.', 'Show up. Again.',
  'The day is watching.', 'One percent. Daily.', 'Close the feed. Work.', 'Quiet work. Loud results.', 'Lock in.',
  'Your future is counting.', 'Nothing changes by itself.', 'Start before you’re ready.', 'Kill the snooze.', 'Outwork yesterday.',
  'Keep the promise.', 'Be hard to beat.', 'Pressure builds you.', 'Stop planning. Start.', 'Boring wins.', 'Same time tomorrow.',
  'Trust the reps.', 'No one sees it. Do it.', 'Tired is not done.', 'Raise the floor.', 'Less talk. More ticks.', 'Protect the streak.',
  'Own the next hour.', 'This is the work.', 'Focus is a weapon.', 'Leave no task alive.', 'Prove it on paper.', 'Earn the mirror.',
  'Become undeniable.', 'Average is a choice.', 'Be the one who did.', 'Discipline is freedom.', 'Easy days build nothing.',
  'Do the first thing.', 'Stack the days.', 'Midnight keeps the score.', 'You versus yesterday.', 'Built, not born.'];
const SLOT = 6000;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/**
 * What the user's own numbers have to say right now - plain sentences that name the thing they
 * count (a first version said "6 idea pages written" and nobody knew what it meant). A line is
 * offered only when it is true and worth a second look: the aim is "I did not know that".
 */
function facts() {
  const f = state?.facts; if (!f) return [];
  const out = [], left = f.total - f.done, today = stats.days[dayKey()] || { c: 0, w: 0 };
  const hours = ms => Math.floor(ms / 3600000);
  // today
  if (f.total && left === 0) out.push(`All ${plural(f.total, 'task')} done today.`);
  else if (f.done >= 1) out.push(`${plural(f.done, 'task')} done today.`);
  if (f.done >= 1 && left === 1) out.push('One task left today.');
  else if (f.done >= 1 && left > 1) out.push(`${left} tasks left today.`);
  if (state.pct > 100) out.push(`Today: ${state.pct}%. Over the line.`);
  if (f.focusToday >= 60000) out.push(`${short(f.focusToday)} in Focus today.`);
  // the record
  if (f.streak >= 2) out.push(`${f.streak} perfect days in a row.`);
  if (f.weekDone >= 3) out.push(`${f.weekDone} tasks done in 7 days.`);
  if (f.weekAvg >= 1) out.push(`Your last 7 days: ${f.weekAvg}%.`);
  if (f.doneAll >= 10) out.push(`${big(f.doneAll)} tasks done since day one.`);
  if (f.days >= 2) out.push(`Day ${f.days} with Make Yourself.`);
  if (f.habits >= 1) out.push(`${plural(f.habits, 'habit')} repeating every week.`);
  // focus
  if (hours(f.focusAll) >= 1) out.push(`${plural(hours(f.focusAll), 'hour')} in Focus, in total.`);
  if (hours(f.focusAll) >= 16) out.push(`Focus so far: ${Math.floor(hours(f.focusAll) / 8)} work days.`);
  if (f.sessions >= 3) out.push(`${f.sessions} Focus sessions finished.`);
  if (f.longest >= 600000) out.push(`Longest Focus run: ${short(f.longest)}.`);
  if (f.topMode) out.push(`Top Focus mode: ${f.topMode}.`);
  // books
  if (f.books >= 1 && f.booksRead >= 1) out.push(`${f.booksRead} of ${plural(f.books, 'book')} finished.`);
  if (f.books - f.booksRead >= 1) out.push(`${plural(f.books - f.booksRead, 'book')} still unfinished.`);
  if (f.pages >= 10) out.push(`${big(f.pages)} book pages read.`);
  if (f.readMin >= 60) out.push(`${plural(Math.floor(f.readMin / 60), 'hour')} spent reading.`);
  // ideas, journal, quotes
  if (f.ideas >= 1) out.push(`${plural(f.ideas, 'page')} in your Ideas.`);
  if (f.notes >= 5) out.push(`${big(f.notes)} journal messages.`);
  if (f.quotes >= 1) out.push(`${plural(f.quotes, 'quote')} in Saved Quotes.`);
  // caught through this island
  if (today.c >= 1) out.push(`${plural(today.c, 'note')} saved here today.`);
  if (stats.total.w >= 100) out.push(`${big(stats.total.w)} words written here.`);
  if (stats.total.t >= 5) out.push(`${big(stats.total.t)} tasks ticked from here.`);
  return out;
}
function say(el, key, text) {
  if (el.dataset.line === key) { if (key === 's') el.textContent = text; return; }   // the score keeps itself current
  el.dataset.line = key;
  el.textContent = text;
  el.classList.toggle('long', text.length > 26);
  el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
}
function face() {
  const el = $('#face');
  islandEl.classList.toggle('live', !!state?.focus.running || !!rec);
  const plain = t => { delete el.dataset.line; el.classList.remove('swap', 'long'); el.textContent = t; };
  if (rec) return plain(`${rec.kind === 'voice' ? 'REC' : 'LISTENING'} ${hms(Date.now() - rec.started).slice(3)}`);
  if (!state) return plain('Make Yourself');
  if (state.focus.running) return plain(hms(focusElapsed()));
  const slot = Math.floor(Date.now() / SLOT), has = state.tasks.length > 0;
  const left = state.tasks.filter(t => !t.done).length;
  // with a plan: score, fact, score, line...   without one: line, fact, line, fact...
  const turn = has ? slot % 4 : slot % 2 ? 1 : 3;
  if (turn === 0 || turn === 2) return say(el, 's', `${state.pct}%  ·  ${left ? `${left} left` : 'all done'}`);
  const list = turn === 1 ? facts() : [];
  if (list.length) return say(el, 'f' + slot, list[Math.floor(slot / 2) % list.length]);
  say(el, 'l' + slot, LINES[(slot * 7) % LINES.length]);
}
setInterval(() => { face(); const c = $('#fclock'); if (c) c.textContent = hms(focusElapsed()); const rt = $('#rtime'); if (rt && rec) rt.textContent = hms(Date.now() - rec.started).slice(3); }, 250);

// ------------------------------------------------------------ where it sits, and moving it
// The island lives on an edge or in a corner of the screen (main.js islandBounds). ax = l | c | r,
// ay = t | m | b; island.css puts the pill against that edge inside the window, so the panel
// always opens away from it. PRESS THE PILL (or the top line of the open panel) AND PULL: it lifts,
// follows the pointer anywhere on the screen, and on release springs into the nearest edge or
// corner. The spot is remembered (prefs.islandAnchor, saved by the app window).
let ax = 'c', ay = 't';
const PILL_W = 440, PILL_H = 68, EDGE = 8;
function setAnchor(a) { [ax, ay] = String(a || 'c-t').split('-'); islandEl.dataset.ax = ax; islandEl.dataset.ay = ay; }
/** The resting pill's centre inside the window, for an anchor. */
function pillCentre(x = ax, y = ay) {
  return {
    x: x === 'l' ? EDGE + PILL_W / 2 : x === 'r' ? innerWidth - EDGE - PILL_W / 2 : innerWidth / 2,
    y: y === 't' ? EDGE + PILL_H / 2 : y === 'b' ? innerHeight - EDGE - PILL_H / 2 : innerHeight / 2
  };
}
setAnchor('c-t');
D?.anchor?.().then(a => setAnchor(a));

let drag = null, draggedAt = 0;
let dropped = false;      // just set down under the pointer: it must not pop open until the pointer has left it once
function dragDown(e) {
  if (e.button !== 0 || rec || e.target.closest('button, input, textarea')) return;
  drag = { x: e.screenX, y: e.screenY, id: e.pointerId, on: false };
  clearTimeout(hoverTimer);
}
islandEl.querySelector('.pill-face').addEventListener('pointerdown', dragDown);
islandEl.querySelector('.top').addEventListener('pointerdown', dragDown);
addEventListener('pointermove', e => {
  if (!drag || drag.on || Math.hypot(e.screenX - drag.x, e.screenY - drag.y) < 7) return;
  drag.on = true;
  try { islandEl.setPointerCapture(drag.id); } catch (_) { /* the release still arrives on the window */ }
  if (expanded) { pinned = false; close(); }
  if (hidden) reveal();
  aim(0);
  D?.interactive(true);                       // close() let the mouse through - keep hold of it
  islandEl.classList.add('dragging');
  const c = pillCentre();
  D?.dragStart(c.x, c.y);                     // main.js now keeps the pill's centre under the pointer
});
async function dragUp() {
  if (!drag) return;
  const was = drag; drag = null;
  if (!was.on) return;
  draggedAt = Date.now();
  dropped = true;
  let res = null;
  // never wait for ever on the other process: a second and a half, then it is put back in place
  try { res = await Promise.race([D?.dragEnd(), new Promise(r => setTimeout(() => r(null), 1500))]); } catch (_) { /* the window stays where it is */ }
  islandEl.classList.remove('dragging');
  if (!res) { D?.settle?.(); return; }
  // The window jumps to its new part of the screen in one step; the pill is first put back,
  // inside it, exactly where it was dropped, and then springs into its new place.
  const c0 = pillCentre();
  const [nx, ny] = res.anchor.split('-');
  const c1 = pillCentre(nx, ny);
  islandEl.classList.add('placing');          // no transitions, invisible for the frame of the jump
  setAnchor(res.anchor);
  islandEl.style.setProperty('--dx', `${(res.from.x + c0.x) - (res.to.x + c1.x)}px`);
  islandEl.style.setProperty('--dy', `${(res.from.y + c0.y) - (res.to.y + c1.y)}px`);
  try { await D?.settle(); } catch (_) { /* shown where it is */ }
  void islandEl.offsetWidth;
  requestAnimationFrame(() => {
    islandEl.classList.remove('placing');
    islandEl.classList.add('landing');
    islandEl.style.setProperty('--dx', '0px'); islandEl.style.setProperty('--dy', '0px');
    setTimeout(() => islandEl.classList.remove('landing'), 750);
  });
  lastActive = Date.now();
  cmd('setAnchor', { anchor: res.anchor });
}
addEventListener('pointerup', dragUp);
addEventListener('pointercancel', dragUp);

// ------------------------------------------------------------ the pointer: swell, open, close
let k = 0, kTarget = 0;
// IT IS THERE WHEN ASKED FOR, AND GONE OTHERWISE. Left alone for HIDE_AFTER the pill slides out of
// the screen - a pointer working NEAR it (the browser's tabs are right under it) does not keep it.
// It comes back when the pointer RESTS on its edge, on the pill's own width, for EDGE_HOLD: a
// pointer thrown at the edge on its way to a tab keeps moving or leaves, and wakes nothing.
// (Settings > Behavior "Island from the screen edge" off: Control+Q only.)
const HIDE_AFTER = 2500, EDGE_HOLD = 220;
let hidden = false, lastActive = Date.now(), lastD = 0;
let edgeTimer = 0, edgeAt = null;
function edgeOff() { clearTimeout(edgeTimer); edgeTimer = 0; edgeAt = null; }
function hide() { if (hidden || expanded || rec) return; hidden = true; aim(0); islandEl.classList.add('hidden'); D?.interactive(false); }
function reveal() { if (!hidden) return; hidden = false; lastActive = Date.now(); islandEl.classList.remove('hidden'); }
setInterval(() => { if (!expanded && !rec && !hidden && Date.now() - lastActive > HIDE_AFTER) hide(); }, 1000);

function pointer(x, y) {
  const r = islandEl.getBoundingClientRect();
  if (drag?.on) { D?.interactive(true); return; }            // being carried: nothing opens, nothing hides
  if (hidden) {
    // The edge of the screen it sits on, within reach of where the pill is.
    const c = pillCentre();
    const atEdge = ay === 't' ? y <= 3 : ay === 'b' ? y >= innerHeight - 3 : ax === 'l' ? x <= 3 : x >= innerWidth - 3;
    const near = ay === 'm' ? Math.abs(y - c.y) < 120 : Math.abs(x - c.x) < PILL_W / 2;
    if (!atEdge || !near || state?.edge === false) return edgeOff();
    if (edgeAt && Math.hypot(x - edgeAt.x, y - edgeAt.y) < 8) return;   // still resting: the clock runs on
    edgeOff();
    edgeAt = { x, y };
    edgeTimer = setTimeout(() => { edgeOff(); if (hidden) { reveal(); open(); } }, EDGE_HOLD);
    return;
  }
  const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
  const d = Math.hypot(dx, dy);
  const over = d <= (expanded ? 0 : 2);
  D?.interactive(over || (expanded && d < 1));
  if (!expanded) {
    aim(Math.max(0, 1 - d / 260));
    // The pointer is at the pill: take the picture behind it now, so the glass is already blurred
    // when it opens. Only this close - a capture makes Windows redraw the pointer (a small hitch).
    if (glassOn && d < 140 && Date.now() - behindAsked > 3000) { behindAsked = Date.now(); D?.behindNow?.(); }
    if (over) lastActive = Date.now();
    clearTimeout(hoverTimer);
    if (!over) dropped = false;
    if (over && !drag && !dropped) hoverTimer = setTimeout(open, 140);
  } else {
    // Leaving an open island: it waits a moment (a pointer that slips out and back is not a goodbye).
    const near = d < 28;
    lastD = d;
    if (near) { clearTimeout(leaveTimer); leaveTimer = 0; lastActive = Date.now(); }
    else if (!pinned && !rec && !typing() && !leaveTimer) leaveTimer = setTimeout(() => { leaveTimer = 0; close(); }, 420);
  }
}
// The swell runs only while it is moving: a loop left running for ever in this always-on-top
// transparent window made Windows recompose it every frame, all day (2026-10-24).
let swellRaf = 0;
function aim(v) { kTarget = v; if (!swellRaf) swellRaf = requestAnimationFrame(swell); }
function swell() {
  k += (kTarget - k) * 0.22;
  if (Math.abs(kTarget - k) < 0.001) k = kTarget;
  islandEl.style.setProperty('--k', k.toFixed(3));
  swellRaf = k === kTarget ? 0 : requestAnimationFrame(swell);
}

function open() {
  if (expanded) return;
  expanded = true;
  aim(1);
  islandEl.classList.remove('collapsed');
  islandEl.classList.add('open');
  D?.interactive(true);
  // A picture from the approach (under 4 s old) shows at once; a fresh one replaces it when it lands.
  if (glassOn && Date.now() - behindAt < 4000) { behind.classList.add('has'); if (!behindLoop) cutBehind(); }
  if (glassOn) D?.behindNow?.();
  lastActive = Date.now();
  draw(true);
  syncKeys();
}
function close() {
  if (!expanded || rec) return;
  expanded = false; pinned = false; keyMode = false;
  clearTimeout(leaveTimer); leaveTimer = 0;
  islandEl.classList.remove('open');
  islandEl.classList.add('collapsed');
  // the picture goes once the panel has folded back into the pill
  setTimeout(() => { if (!expanded) behind.classList.remove('has'); }, 450);
  saved = '';
  D?.interactive(false);
  D?.keys(false);
  D?.release();
  lastActive = Date.now();
}
islandEl.querySelector('.pill-face').addEventListener('click', () => { if (Date.now() - draggedAt < 400) return; pinned = true; keyMode = true; D?.focus(); open(); syncKeys(); });
/** Put it away completely - off the top of the screen until the top edge or Ctrl+Q brings it back. */
function hideNow() { if (rec) return; close(); hide(); }
// Keyboard went to another program: the island is no longer being typed in, so if the pointer is
// away from it, it folds (the pointer-move path alone never fired when the pointer was still).
window.addEventListener('blur', () => {
  pinned = false;
  setTimeout(() => { if (expanded && !rec && !document.hasFocus() && lastD >= 28) close(); }, 600);
});

// ------------------------------------------------------------ drawing the open island
// Only while the island's own window has the keyboard: a field keeps its text (and stays the
// document's activeElement) after you click another program, and that used to hold the island open for ever.
const typing = () => { const a = document.activeElement; return document.hasFocus() && a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.value; };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function tabs() {
  $('#tabs').innerHTML = SECTIONS.map(([id, key, label]) => `<button class="tab ${id === section ? 'on' : ''}" data-s="${id}"><kbd>${key}</kbd><span>${label}</span></button>`).join('') +
    '';
  $('#when').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
  $('#tabs').querySelectorAll('[data-s]').forEach(b => {
    b.onclick = () => pick(b.dataset.s, true);
    b.onmouseenter = () => { if (!rec && !typing()) pick(b.dataset.s); };
  });
}
$('#openapp').onclick = () => { D?.openApp(); close(); };

function pick(id, act = false) {
  if (rec && id !== rec.kind) return;
  if (id !== section) {
    section = id; localStorage.setItem('island.section', id);
    saved = '';
    draw(true);
  }
  if (act) actOn(id);
}

/** A letter or a click on the section you are already in does its main thing. */
function actOn(id) {
  if (id === 'focus') return focusToggle();
  if (id === 'voice') return rec ? stopRec() : startRec('voice');
  if (id === 'dictate') return rec ? stopRec() : startRec('dictate');
  if (id === 'ideas') { D?.focus(); setTimeout(() => $('#idea')?.focus(), 30); }
  if (id === 'tasks') { D?.focus(); setTimeout(() => $('#tadd')?.focus(), 30); }
}

function draw(animate = false) {
  tabs();
  const body = $('#body');
  // A redraw must not take the caret away. The app sends its state on every change and every 15 s,
  // and a field that was focused but still EMPTY was rebuilt under the user: the caret was gone, so
  // the letters they then typed were shortcuts again - typing a task's name started Focus (F),
  // jumped to Ideas (I)... The field in focus is remembered and given back.
  const a = document.activeElement;
  const held = a && a.id && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && body.contains(a) ? { id: a.id, value: a.value, at: a.selectionStart } : null;
  const st = statTiles();
  body.innerHTML = `<aside class="stats">${st.left}</aside><div class="tile" data-s="${section}">${RENDER[section]()}</div><aside class="stats">${st.right}</aside>`;
  body.classList.toggle('in', animate);
  const tile = body.querySelector('.tile');
  WIRE[section]?.(tile);
  if (held) {
    const again = body.querySelector('#' + held.id);
    if (again) { again.value = held.value; again.focus(); try { again.setSelectionRange(held.at, held.at); } catch (_) { /* not a text field */ } }
  }
  if (animate) { tile.classList.remove('in'); void tile.offsetWidth; tile.classList.add('in'); }
}

const RENDER = {
  tasks() {
    // A finished task leaves the list (it fades out when ticked) - what is shown is what is left.
    const all = state?.tasks || [], list = all.filter(t => !t.done);
    return `<div class="pane"><div class="head"><b>Today</b><span>${all.length - list.length}/${all.length} done</span></div>
      <div class="tlist">${list.length ? list.map(t => `<div class="trow" data-id="${esc(t.id)}"><i></i><span>${esc(t.name)}</span>${t.habit ? '<em>habit</em>' : ''}<button class="ttm ${t.run ? 'on' : ''}" data-tm="${esc(t.id)}" title="${t.run ? 'Pause the timer' : 'Start a timer'}"><canvas class="tball" width="44" height="44"></canvas><u data-base="${t.ms - (t.run ? Date.now() - t.run : 0)}" data-run="${t.run}">${t.run || t.ms ? hms(t.ms) : ''}</u></button></div>`).join('')
        : `<div class="empty">${all.length ? '<b>All done.</b>Nothing left for today.' : 'Nothing for today yet.'}</div>`}</div>
      <input id="tadd" class="field" placeholder="+ Add a task for today, press Enter" maxlength="120"></div>`;
  },
  focus() {
    const f = state?.focus || { running: false, paused: false, mode: 'deep work', today: 0 };
    return `<div class="focus">
      <div class="fmode">${esc(String(f.mode).toUpperCase())} · ${f.running ? 'IN FLOW' : f.paused ? 'ON A BREAK' : 'READY'}</div>
      <div class="fclock ${f.running ? 'run' : ''}" id="fclock">${hms(focusElapsed())}</div>
      <div class="frow"><button class="big ${f.running ? 'ghost' : ''}" data-f="toggle">${f.running ? 'BREAK' : 'RUN'}</button><button class="ghost" data-f="open">Open Focus</button></div>
      <div class="sub">${short(f.today)} focused today · press F to ${f.running ? 'break' : 'run'}</div></div>`;
  },
  ideas() {
    return `<div class="pane"><div class="head"><b>Write it down</b><span>→ today's Daedalus page</span></div>
      <textarea id="idea" class="field area" placeholder="A thought, before it goes…  (Enter saves, Shift+Enter new line)" maxlength="2000"></textarea>
      <div class="sub">${esc(saved)}</div></div>`;
  },
  voice() {
    const on = rec?.kind === 'voice';
    return `<div class="pane"><div class="head"><b>Voice note</b><span>→ today's Daedalus page</span></div>
      <div class="stage"><button class="mic ${on ? 'on' : ''}" data-r="voice" title="${on ? 'Stop and save' : 'Record'}">${MIC}</button>
        ${on ? '<b class="rbig" id="rtime">0:00</b><canvas class="wave" id="wave"></canvas>' : ''}</div>
      ${hint('V', on ? 'Stop and save' : 'Record', on ? '' : saved)}</div>`;
  },
  dictate() {
    if (dictated && !rec) {
      return `<div class="pane"><div class="head"><b>Dictated</b><span>copied - paste it anywhere</span></div>
        <textarea id="dtext" class="field area">${esc(dictated)}</textarea>
        <div class="frow"><button class="big" data-d="save">Save to Daedalus</button><button class="ghost" data-d="copy">Copy</button><button class="ghost" data-d="again">Again</button></div></div>`;
    }
    const on = rec?.kind === 'dictate', sending = on && rec.phase === 'sending';
    return `<div class="pane"><div class="head"><b>Dictate</b><span>${state?.cloudDictate ? '→ text, copied and ready to paste' : '→ Windows voice typing'}</span></div>
      <div class="stage"><button class="mic ${on ? 'on' : ''}" data-r="dictate">${DICT}</button>
        ${sending ? '<b class="rbig small">Writing it down…</b>' : on ? '<b class="rbig" id="rtime">0:00</b><canvas class="wave" id="wave"></canvas>' : ''}</div>
      ${hint('D', sending ? 'One moment' : on ? 'Done' : 'Speak', on ? '' : saved)}</div>`;
  }
};

/** The one quiet line under a recorder: its key, what the key does now, and the last result. */
const hint = (key, label, note) => `<div class="hint"><kbd>${key}</kbd><span>${label}</span>${note ? `<em>${esc(note)}</em>` : ''}</div>`;

const WIRE = {
  tasks(b) {
    b.querySelectorAll('[data-tm]').forEach(x => x.onclick = e => { e.stopPropagation(); cmd('toggleTimer', { id: x.dataset.tm }); });
    // A running task timer ticks here too.
    clearInterval(WIRE.tick);
    WIRE.tick = setInterval(() => b.querySelectorAll('u[data-run]').forEach(u => { if (+u.dataset.run) u.textContent = hms(+u.dataset.base + Date.now() - +u.dataset.run); }), 1000);
    b.querySelectorAll('.trow').forEach(r => r.onclick = () => {
      if (r.classList.contains('done')) return;
      r.classList.add('done', 'leaving'); count('t');
      setTimeout(() => { r.remove(); cmd('toggleTask', { id: r.dataset.id }); }, 560);   // after it has faded out
    });
    const inp = b.querySelector('#tadd');
    inp.onfocus = () => D?.focus();
    inp.onkeydown = async e => {
      if (e.key !== 'Enter' || !inp.value.trim()) return;
      const text = inp.value; inp.value = '';
      await cmd('addTask', { text });
    };
  },
  focus(b) {
    b.querySelector('[data-f="toggle"]').onclick = focusToggle;
    b.querySelector('[data-f="open"]').onclick = () => { cmd('focusOpen'); close(); };
  },
  ideas(b) {
    const ta = b.querySelector('#idea');
    ta.onfocus = () => D?.focus();
    ta.onkeydown = async e => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      e.preventDefault();
      if (!ta.value.trim()) return;
      const ok = await cmd('note', { text: ta.value });
      if (ok) { count('c'); count('w', words(ta.value)); ta.value = ''; saved = 'Saved to Daedalus ✓'; draw(); $('#idea')?.focus(); pulse(); }
    };
  },
  voice(b) { b.querySelector('[data-r]').onclick = () => actOn('voice'); startWave(); },
  dictate(b) {
    b.querySelector('[data-r]')?.addEventListener('click', () => actOn('dictate'));
    startWave();
    const t = b.querySelector('#dtext');
    if (!t) return;
    t.oninput = () => { dictated = t.value; };
    b.querySelector('[data-d="save"]').onclick = async () => { if (await cmd('note', { text: t.value })) { dictated = ''; saved = 'Saved to Daedalus ✓'; draw(); pulse(); } };
    b.querySelector('[data-d="copy"]').onclick = () => copy(t.value);
    b.querySelector('[data-d="again"]').onclick = () => { dictated = ''; startRec('dictate'); };
  }
};

function startWave() {
  const c = $('#wave');
  if (!c || !rec?.stream) return;
  rec.wave?.stop?.();
  rec.wave = new Wave(c, { compact: true });
  try { rec.wave.follow(analyserForStream(rec.stream)); } catch (_) { rec.wave.start(); }
}

async function focusToggle() {
  const f = await cmd('focusToggle');
  if (f && state) { state.focus = f; state.at = Date.now(); }
  if (f?.running) count('f');
  face();
  if (section === 'focus') draw();
  pulse();
}

// ------------------------------------------------------------ voice and dictation
async function startRec(kind) {
  if (rec) return;
  D?.focus();
  pinned = true;
  if (kind === 'dictate' && !(state?.cloudDictate && await canRecordAac())) return windowsDictation();
  try {
    if (kind === 'dictate') {
      const h = await recordAac();
      rec = { kind, phase: 'rec', started: Date.now(), stream: h.stream, stop: h.stop };
    } else {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? { mimeType: 'audio/webm;codecs=opus' } : undefined);
      const chunks = [];
      mr.ondataavailable = e => e.data.size && chunks.push(e.data);
      mr.start(250);
      rec = { kind, phase: 'rec', started: Date.now(), stream,
        stop: () => new Promise(res => { mr.onstop = () => { stream.getTracks().forEach(t => t.stop()); res(new Blob(chunks, { type: 'audio/webm' })); }; mr.stop(); }) };
    }
  } catch (_) { toast('No microphone access'); return; }
  section = kind; draw(true); face();
}

async function stopRec() {
  if (!rec || rec.phase !== 'rec') return;
  const r = rec;
  const ms = Date.now() - r.started;
  r.phase = 'sending';
  r.wave?.stop?.();
  draw();
  try {
    if (r.kind === 'voice') {
      const blob = await r.stop();
      rec = null;
      if (ms < 700) { saved = ''; return; }
      const ok = await cmd('voice', { bytes: new Uint8Array(await blob.arrayBuffer()), ms });
      saved = ok ? `Voice note (${Math.round(ms / 1000)} s) saved to Daedalus ✓` : 'Could not save the voice note';
      if (ok) { count('c'); pulse(); }
    } else {
      const { files } = await r.stop();
      rec = null; draw();
      const out = await cmd('transcribe', { files });
      if (out?.text) { dictated = out.text; count('c'); count('w', words(out.text)); copy(out.text, true); pulse(); }
      else {
        saved = out?.error === 'not_pro' ? 'Cloud dictation needs Pro active on your phone - Windows voice typing instead.'
          : out?.error === 'signed_out' ? 'Sign in in the app for cloud dictation - Windows voice typing instead.'
          : out?.text === '' ? 'Nothing was heard.' : 'Dictation did not work - Windows voice typing instead.';
        if (out?.text !== '') return windowsDictation();
      }
    }
  } finally { rec = null; draw(); face(); }
}

/** The free path: Windows voice typing (Win+H) into the Ideas field. */
function windowsDictation() {
  section = 'ideas'; localStorage.setItem('island.section', 'ideas');
  D?.focus(); pinned = true;
  draw(true);
  setTimeout(() => { $('#idea')?.focus(); window.desktop?.voiceTyping?.(); }, 120);
}

async function copy(text, quiet = false) {
  try { await navigator.clipboard.writeText(text); if (!quiet) toast('Copied - paste it anywhere'); } catch (_) { toast('Could not copy'); }
}

// ------------------------------------------------------------ keys
// While the island is OPEN its letters are taken for the whole of Windows (main.js registers them
// as global shortcuts only for that time): in Chrome, F is Focus. Closed - or while you type in one
// of its fields - they are released and F is just F again.
const inField = () => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
function syncKeys() { D?.keys(expanded && keyMode && !inField()); }
document.addEventListener('focusin', syncKeys);
document.addEventListener('focusout', () => setTimeout(syncKeys, 0));
D?.on('island:key', key => handleKey(key));

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { hideNow(); return; }
  if (inField() || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === ' ' && section === 'focus') { e.preventDefault(); focusToggle(); return; }
  if (KEYS[e.key.toLowerCase()]) { e.preventDefault(); handleKey(e.key); }
});

function handleKey(key) {
  if (key === 'Escape') { hideNow(); return; }
  const id = KEYS[String(key).toLowerCase()];
  if (!id) return;
  lastActive = Date.now();
  if (hidden) reveal();
  if (!expanded) open();
  pick(id);
  actOn(id);
  // F does its job at once - Focus runs (or breaks) - and the island gets out of the way again.
  if (id === 'focus') setTimeout(() => { if (expanded && !rec && !inField()) hideNow(); }, 1300);
}

// ------------------------------------------------------------ small things
function pulse() { islandEl.classList.remove('pulse'); void islandEl.offsetWidth; islandEl.classList.add('pulse'); }
let toastTimer = 0;
function toast(t) { const el = $('#toast'); el.textContent = t;
  const r = islandEl.getBoundingClientRect();
  el.style.left = `${r.left + r.width / 2}px`;
  el.style.top = ay === 'b' ? `${r.top - 52}px` : `${r.bottom + 14}px`; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 2600); }
const MIC = '<svg viewBox="0 0 24 24"><rect x="9" y="2.8" width="6" height="11.4" rx="3"/><path d="M6.2 11a5.8 5.8 0 0 0 11.6 0M12 16.8v4"/></svg>';
const DICT = '<svg viewBox="0 0 24 24"><path d="M4 7h9M4 12h6M4 17h9"/><path d="M16 9v6M19 7v10M22 10v4"/></svg>';
face();
// The first appearance: the pill drops in from above the screen edge.
requestAnimationFrame(() => islandEl.classList.add('ready'));
// For the automated screenshot checks only (MY_SHOTS) - nothing in the app calls these.
window.__island = { summon: () => summon(), pointer: (x, y) => pointer(x, y), key: k => handleKey(k), get hidden() { return hidden; }, get open() { return expanded; } };


// THE TIMER'S BALL, as on the app's task rows: the app's blob turning - slowly at rest, fast while
// its task is timed. Same 90 frames as the app (assets/blob), one loop that stops when none are shown.
const BLOB = [];
let ballRaf = 0, ballLast = 0, slow = 0, fast = 0;
function ballFrame(ph) {
  if (!BLOB.length) for (let i = 0; i < 90; i++) { const im = new Image(); im.src = 'assets/blob/b_' + String(i + 1).padStart(3, '0') + '.webp'; BLOB.push(im); }
  const im = BLOB[Math.floor(ph) % 90];
  return im.complete && im.naturalWidth ? im : null;
}
function drawBalls(t) {
  const balls = document.querySelectorAll('canvas.tball');
  if (!balls.length) { ballRaf = 0; return; }
  const dt = Math.min(0.05, (t - ballLast) / 1000 || 0); ballLast = t;
  slow = (slow + 9 * dt) % 90; fast = (fast + 72 * dt) % 90;
  balls.forEach(c => {
    const on = c.parentElement.classList.contains('on');
    const img = ballFrame(on || c.parentElement.matches(':hover') ? fast : slow);
    if (!img) return;
    const ctx = c.getContext('2d'), w = c.width, k = on ? 1 + .12 * Math.sin(t / 110) : 1, size = w * 1.12 * k;
    ctx.clearRect(0, 0, w, w);
    ctx.drawImage(img, (w - size) / 2, (w - size) / 2, size, size);
  });
  ballRaf = requestAnimationFrame(drawBalls);
}
new MutationObserver(() => { if (!ballRaf && document.querySelector('canvas.tball')) ballRaf = requestAnimationFrame(drawBalls); }).observe(document.body, { childList: true, subtree: true });
