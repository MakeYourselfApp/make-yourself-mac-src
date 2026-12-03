// Getting Started - the phone's GettingStartedActivity: twenty pages, each with its own animated
// scene (tour-stage.js), what it is, where it lives and the one move that saves time on it. The
// phone's words, with the laptop's moves (click for tap, the touchpad for swipes, right-click for
// long-press). Opens by itself once on a new install; afterwards Settings → Support → Help Center.
// ← / → or a two-finger sweep turn the page, Esc leaves.
import { getState, update } from '../store.js';
import { esc } from '../ui.js';
import { play } from '../sound.js';
import { TourStage } from '../tour-stage.js';

const P = (eyebrow, headline, body, where, scene, shortcut = null) => ({ eyebrow, headline, body, where, scene, shortcut });
export const PAGES = [
  P('MAKE YOURSELF', 'Discipline you can\nactually measure.', 'Most apps ask what you plan to do. This one scores what you did — every single day, out of 100%. Finish everything you set and the day closes at 101%: the extra point is for going past what you owed.\n\nNo motivation required. Just a number that is either true or it isn\'t.', null, 'SCORE'),
  P('THE ONE THING TO LEARN', 'Four moves.\nOne row.', 'Click a task\'s words once and it is done. Twice, it opens. Three times, it is gone. Drag it and it goes anywhere in the list.\n\nTen seconds to learn, and you stop opening menus. Twenty tasks a day at five seconds each is half an hour a week — a full working day every year, taken back from an app that is supposed to be saving you time. Every screen ahead has a move like this, and each one is printed on its own page.', 'Works in Tasks and on the Dashboard', 'GESTURES', '1 click done · 2 clicks details · 3 clicks delete · drag to reorder'),
  P('TASKS', 'Your day,\nout of 100%.', 'Write down what matters tonight. Tick it off tomorrow. The day fills as you go, and at midnight it is written into your record for good.\n\nRepeat a task and it comes back on its own. Schedule one and it waits for the day it belongs to. Small enough to keep up for a year, honest enough to be worth keeping.', 'Bottom bar → Tasks', 'TASKS', 'Click the WORDS, not the little circle — same result, a far bigger target'),
  P('GETTING AROUND', 'Two fingers.\nAny page.', 'You never have to aim at the bottom bar. Sweep two fingers sideways on the touchpad and the pages move with them. Or press Ctrl 1 to Ctrl 6, or click a page\'s name.\n\nOn the Discipline page the same sweep over the Aurelius…Spartan switch walks the five.', 'Anywhere · Bottom bar', 'NAVIGATE', 'Two fingers to change page · Ctrl 1–6 · Alt ← →'),
  P('DISCIPLINE', 'Five pages,\nfive names.', 'AURELIUS — he wrote only to himself, and so do you: notes, voice, video, all private. DAEDALUS — he built the wings; you build pages. SOCRATES — he questioned everything he was told; this is what you read. MIDAS — everything he touched, and every zloty you spend. SPARTAN — the body, the training and what you feed it.\n\nOne row across the top moves between them. No digging, no folders, nothing to set up first.', 'Bottom bar → Discipline', 'PAGES'),
  P('AURELIUS', 'Say it out loud.\nNobody is listening.', 'A chat with one member. Type it, record your voice, or record a round video of yourself with the camera and say it to your own face.\n\nRight-click any message to edit it, send it to a Daedalus page or select several. Ctrl+F searches everything you ever wrote, by word or by day.', 'Discipline → Aurelius', 'RECORD', 'Click to record · click again to send · Esc throws it away'),
  P('DAEDALUS', 'A notebook that\nkeeps the shape.', 'Pages with covers, headings, to-dos, quotes, images, links, dates, counters and voice notes. Start from a template or from nothing.\n\nEnter splits a block in two; backspace on an empty one deletes it and hands the cursor back up — so a seven-item checklist is seven lines of typing, not seven trips to a menu. The ⋮ beside any block holds the rest: colour, size, duplicate, move, delete.', 'Discipline → Daedalus', 'IDEAS', '"/" on an empty line for every block · right-click a page on the grid'),
  P('THE ISLAND', 'Catch the thought\nbefore it\'s gone.', 'Ctrl+Q brings the island down from the top of the screen, over whatever program you are in. I to write an idea, V for a voice note, D to dictate, T for today\'s tasks, F to start Focus.\n\nEverything you catch today lands on one page in Daedalus, dated and written as a to-do list. Tomorrow starts a fresh page.', 'Ctrl+Q anywhere in Windows · Settings → App Preferences → Behavior', 'WIDGET', 'Ctrl+Q in · the letter for what you want · Ctrl+Q away'),
  P('SOCRATES', 'The pile you\nactually finished.', 'Every book you are reading, with the page you are on and the time behind it. Results shows where the hours really went.\n\nSame idea as the day score, pointed at the one habit that compounds hardest.', 'Discipline → Socrates', 'BOOKS'),
  P('MIDAS', 'Where it went,\nin three clicks.', 'Expense, amount, category — done, and the balance is already right. Budgets that warn you before the end of the month, goals you can put money into, and subscriptions listed so they stop being invisible.\n\nThe charts answer the question you actually have: is this month worse than the last one?', 'Discipline → Midas', 'MONEY', 'Click the period to open the calendar · right-click an entry to duplicate it'),
  P('SPARTAN', 'Train it and\nfeed it. One page.', 'Write the week once — legs on Monday, ride on Saturday — and it repeats itself for good. One click on a planned line\'s circle logs it exactly as written.\n\nGym, bike, pool, mat: each sport asks for what it actually has, so nobody types a rep weight for a bike ride. And the calories are on the same page, because they are the same question.', 'Discipline → Spartan', 'PROOF', 'Click the circle on a planned line to log the whole session in one move'),
  P('GARMIN · STRAVA', 'Everything your\nwatch saw.', 'Connect your watch on the phone once, through Health Connect, and a new tab appears on Spartan here too, named after your watch. Steps, heart rate, sleep stages, HRV, blood oxygen, VO₂ max, weight and every workout — by the day, the week or the month.', 'Settings → Connections · Discipline → Spartan → Garmin', 'WATCH', 'Hover a bar to read the day'),
  P('FOCUS MODE', 'Kill the noise\nfor an hour.', 'Start a session and the clock runs against your name. Every minute you hold is banked into your Boost hours for good, split by the mode you chose.\n\nESCAPE FROM FLOW ends it and keeps the time. RESET throws it away — and RETURN LAST RESET gives it back.', 'Press F anywhere · Motivation → Focus', 'FOCUS'),
  P('FOCUS FOLLOWS YOU', 'Leave Focus.\nKeep the clock.', 'Step out of Focus and the session keeps running in the pill in the title bar and in the tray. Every task has its own timer too — press play on the row and the minutes count into your Boost hours.\n\nTurn on SILENT and this app stays quiet while the clock runs.', 'Title bar pill · Tasks → play button on any row', 'PILL', 'Click the pill to go back · Space runs and pauses'),
  P('THE MIRROR', 'The photo you\ndon\'t want to see.', 'Put the picture you are trying to leave behind in the Accountability Mirror, and the one you are running at in the dream frame — a photo or a video, with the countdown to the deadline you set running under it.\n\nBoth of them sit one click from the day you are actually having. That is the whole trick.', 'Bottom bar → Motivation', 'MIRROR'),
  P('CLEAN TIME', 'The number that\nonly goes up.', 'On the Accountability Mirror, start the count for the thing you are done with. It runs to the second, even with the laptop off.\n\nSlip, and I BROKE IT puts the counter back to zero and keeps your best run. It counts again from zero when you press START THE COUNT.', 'Motivation → Accountability Mirror', 'CLEAN', 'I BROKE IT resets to zero · START THE COUNT begins again'),
  P('STATISTIC', 'Proof,\nnot vibes.', 'One question matters: are you better than last week? Completion, streaks, focus hours, your best and worst days, the compounding — drawn, dated and impossible to argue with.\n\nThis is the page you will come back for.', 'Bottom bar → Statistic', 'PROOF'),
  P('FULL HISTORY', 'Seven days,\nor all of them.', 'Free gives you the last week. Pro opens every chart back to the day you installed the app — the 365-day grid, period against period, the breakdowns, and the instrument-panel look for the whole app.\n\nPro is bought on the phone and follows your Google account here.', 'Statistic → any locked chart · Settings → Account & Profile', 'HISTORY'),
  P('THE CHEAT SHEET', 'Screenshot\nthis one.', 'Everything the app answers without a menu. None of it is required — but every one is a few seconds, dozens of times a day, for as long as you use this.\n\nRight-click is the phone\'s long-press everywhere: messages, books, pages, entries, focus modes, sessions.', 'Settings → Support → Help Center → Getting Started, any time', 'CHEATSHEET', '1 click · 2 clicks · 3 clicks · drag · two fingers · right-click'),
  P('THE WHOLE POINT', 'Start today.\nNot Monday.', 'One task. One tick. That is the entire first day — and tomorrow the streak does the arguing for you.\n\n1% better every day is thirty-seven times better in a year. The maths is not the hard part. Showing up is. This app makes showing up countable.', null, 'STREAK')
];

let open = false;

export function openTour({ at = 0 } = {}) {
  if (open) return;
  open = true;
  const layer = document.createElement('section');
  layer.className = 'tour';
  layer.innerHTML = `
    <div class="tour-bar"><div class="tour-segs">${PAGES.map(() => '<i></i>').join('')}</div><button class="textbtn tour-skip">Skip</button></div>
    <div class="tour-body">
      <div class="tour-stage"><canvas></canvas></div>
      <div class="tour-text"><div class="eyebrow tour-eyebrow"></div><h1 class="tour-head"></h1><div class="tour-copy"></div><div class="tour-where"></div><div class="tour-short"></div></div>
    </div>
    <div class="tour-nav"><button class="btn ghost tour-back">Back</button><span class="tour-count"></span><button class="btn solid tour-next">Next</button></div>`;
  document.body.appendChild(layer);
  const stage = new TourStage(layer.querySelector('canvas'));
  stage.setInk(getComputedStyle(document.documentElement).getPropertyValue('--ink') || '#ffffff');
  let i = Math.max(0, Math.min(PAGES.length - 1, at));
  const show = (dir = 0) => {
    const p = PAGES[i];
    layer.querySelectorAll('.tour-segs i').forEach((s, k) => s.classList.toggle('on', k <= i));
    layer.querySelector('.tour-eyebrow').textContent = p.eyebrow;
    layer.querySelector('.tour-head').innerHTML = esc(p.headline).replace(/\n/g, '<br>');
    layer.querySelector('.tour-copy').innerHTML = p.body.split('\n\n').map(x => `<p>${esc(x)}</p>`).join('');
    layer.querySelector('.tour-where').textContent = p.where || '';
    layer.querySelector('.tour-short').textContent = p.shortcut ? `→  ${p.shortcut}` : '';
    layer.querySelector('.tour-back').style.visibility = i === 0 ? 'hidden' : '';
    layer.querySelector('.tour-next').textContent = i === PAGES.length - 1 ? 'Get to work' : 'Next';
    layer.querySelector('.tour-count').textContent = `${i + 1} / ${PAGES.length}`;
    const txt = layer.querySelector('.tour-text');
    txt.animate?.([{ opacity: 0, transform: `translateX(${dir * 40}px)` }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.16,1,.3,1)' });
    stage.play(p.scene, getState().prefs.animations !== false);
  };
  const go = d => { const j = i + d; if (j < 0) return; if (j >= PAGES.length) return close(); i = j; play('swish'); show(d); };
  function close() {
    open = false;
    stage.stop();
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', onResize);
    layer.classList.add('out');
    setTimeout(() => layer.remove(), 300);
    update(x => { x.prefs.tourSeen = true; }, { silent: true });
  }
  const onKey = e => {
    if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(-1); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
  const onResize = () => stage.draw();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', onResize);
  let acc = 0, last = 0;
  layer.addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
    const now = performance.now();
    if (now - last > 300) acc = 0;
    last = now;
    acc += getState().prefs.swipeClassic ? e.deltaX : -e.deltaX;
    if (Math.abs(acc) > 160) { go(acc > 0 ? 1 : -1); acc = 0; last = now + 500; }
  }, { passive: true });
  layer.querySelector('.tour-next').onclick = () => go(1);
  layer.querySelector('.tour-back').onclick = () => go(-1);
  layer.querySelector('.tour-skip').onclick = close;
  requestAnimationFrame(() => { layer.classList.add('on'); show(); });
}

/** A new install sees the tour once (GettingStartedActivity.consumeFirstRun). */
export function maybeFirstRunTour() {
  const s = getState();
  if (s.prefs.tourSeen) return;
  // Someone who already has days in the app is not a beginner - no tour, just remember it.
  if (s.tasks.length > 3 || s.messages.length > 3) { update(x => { x.prefs.tourSeen = true; }, { silent: true }); return; }
  openTour();
}

/** Shortcuts - every move the screen never mentions, on one sheet (the phone's Shortcuts guide). */
export const SHORTCUTS = [
  ['Tasks & Dashboard', [['Click a task\'s words', 'Done'], ['Double-click', 'Details'], ['Triple-click', 'Delete (with Undo)'], ['Drag a row', 'Reorder']]],
  ['Getting around', [['Two fingers sideways on the touchpad', 'Change page'], ['Ctrl 1 … Ctrl 6', 'Go to a page'], ['Alt ← / Alt →', 'Previous / next page'], ['Ctrl Tab', 'Next page'], ['Ctrl + / Ctrl − / Ctrl 0', 'Bigger / smaller / reset']]],
  ['Focus', [['F', 'Open Focus'], ['Space (in Focus)', 'Run / break'], ['Esc (in Focus)', 'Step out, keep the clock']]],
  ['Anywhere in Windows', [['Ctrl+Q', 'The island: tasks, ideas, voice, dictate, Focus'], ['Ctrl+Shift+M', 'Quick note into Daedalus']]],
  ['Aurelius', [['Enter / Shift+Enter', 'Send / new line'], ['Ctrl+F', 'Search by word or day'], ['Right-click a message', 'Edit, send to page, select, delete'], ['Ctrl/Shift+click', 'Select several']]],
  ['Daedalus', [['"/" on an empty line', 'Every block'], ['# - [] > 1.', 'Heading, list, to-do, quote, numbered'], ['Enter / Backspace', 'Split / merge blocks'], ['Right-click a page card', 'Pin, duplicate, copy, delete']]],
  ['Everywhere else', [['Right-click', 'The phone\'s long-press: books, entries, sessions, focus modes'], ['Double-click the Success Chart', 'Your History'], ['Click Statistic twice', 'Focus statistics']]]
];
