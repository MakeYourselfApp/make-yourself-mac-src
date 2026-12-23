// Page guides: the first time a new person opens a page, an arrow walks over its REAL buttons -
// "click this, that happens". One short guide per page (and per page of the Five), so it spreads
// over the first days by itself. Settings → Support → Help Center → Page guides plays them again.
import { getState, update } from './store.js';
import { esc } from './ui.js';

// [selector inside the open page (or the whole window when it starts with #), title, what happens]
const GUIDES = {
  dashboard: [
    ['[data-act=focus]', 'Focus', 'Click it and a clock starts. Every minute you hold is saved to your hours.'],
    ['.dash-cards .card', 'Freeze days', 'Miss a day and one of these saves your streak. Show up every day to earn more.'],
    ['.chart-card', 'Success Chart', 'Every day gets a score. Double-click the chart to see your whole history.'],
    ['[data-act=goals]', 'Goals', 'Click to set a goal for the week, the month or longer.'],
    ['[data-act=friends]', 'Friends', 'Add a friend by code and see each other\'s day.'],
    ['#nav .items', 'The pages', 'Click a name to open it, or sweep two fingers sideways on the touchpad.']
  ],
  tasks: [
    ['.add-plus', 'Add your first task', 'Click +, write one thing you will do today, save.'],
    ['[data-filter=all]', 'Kinds', 'Task happens once. Habit and Daily come back. Extra 1% is going past your plan.'],
    ['.check', 'Done', 'Tick it and the day\'s score goes up.'],
    ['.task-timer', 'Timer', 'Press play to count the time you spend on this one task.']
  ],
  aurelius: [
    ['.five-tabs', 'Five pages in one', 'Aurelius, Daedalus, Socrates, Midas, Spartan. Click a name to switch.'],
    ['.j-input', 'Write to yourself', 'A private chat with one member. Enter sends.'],
    ['[data-act=attach]', 'Add a photo', 'Click to attach photos or videos.'],
    ['[data-act=audio]', 'Say it', 'Click to record your voice, click again to send. The camera beside it records video.']
  ],
  daedalus: [
    ['[data-act=new]', 'New page', 'Click for an empty page. Type "/" inside it to see every block.'],
    ['[data-act=tpl]', 'Templates', 'Click to start from a ready page.'],
    ['.dg-search', 'Search', 'Type a word to find any page.'],
    ['.dg-card', 'Your pages', 'Click to open. Right-click to pin, duplicate or delete.']
  ],
  socrates: [
    ['[data-act=add]', 'Add a book', 'Click and put in the book you are reading now.'],
    ['[data-set=pagesRead]', 'Pages and time', 'Click the number to write where you are.'],
    ['[data-act=results]', 'Results', 'Click to see where your reading hours went.']
  ],
  midas: [
    ['[data-act=out]', 'Expense', 'Click, type the amount, pick a category. The balance updates.'],
    ['[data-act=in]', 'Income', 'The same for money coming in.'],
    ['[data-act=menu]', 'More', 'Budgets, goals, wallets and export live here.']
  ],
  spartan: [
    ['[data-v=plan]', 'Plan your week', 'Click Plan and write the week once. It repeats by itself.'],
    ['[data-act=training]', 'Training', 'Click to log what you did today.'],
    ['[data-act=food]', 'Food', 'Click to add a meal and count calories.']
  ],
  motivation: [
    ['.dream', 'Your dream', 'Put a photo or video of what you are working for.'],
    ['[data-act=next]', 'Quotes', 'Click the arrows for the next one, SAVE keeps it.']
  ],
  statistic: [
    ['[data-act=range]', 'Period', 'Click to change from a day to a week or longer.'],
    ['[data-act=focus-title]', 'Focus statistics', 'Click the title to see your focus hours.'],
    ['[data-act=life]', 'Life score', 'Click to see how it is counted.']
  ],
  settings: [
    ['[data-section=prefs]', 'Make it yours', 'Colours, notifications, sounds and shortcuts.'],
    ['[data-section=account]', 'Account', 'Sign in to keep your phone and laptop the same.'],
    ['[data-section=support]', 'Help', 'Play these guides again from here any time.']
  ],
  // The screens that open on top of the pages.
  focus: [
    ['[data-act=run]', 'Run', 'Click and the clock starts. BREAK pauses it.'],
    ['.f-mode', 'Mode', 'Pick what you are working on. + adds your own.'],
    ['[data-act=silent]', 'Silent', 'Click to keep the app quiet while you focus.'],
    ['[data-act=escape]', 'Finish', 'Ends the session and saves the time.']
  ],
  goals: [
    ['.goal-input', 'Your goal', 'Write what you want to reach, then click +.'],
    ['.goal-idea', 'Ideas', 'Or click one of these to start.']
  ],
  friends: [
    ['[data-act=code]', 'Your code', 'Click and send the code to a friend.'],
    ['.fr-input', 'Join', 'Got a code from a friend? Paste it here and click Join.']
  ],
  quotes: [
    ['.sqp-search', 'Saved quotes', 'Everything you saved. Type to find one.'],
    ['[data-sf="3"]', 'Stars', 'Rate quotes and show only the strongest.']
  ],
  mirror: [
    ['[data-act=media]', 'The mirror', 'Add the photo you want to leave behind.'],
    ['.mp-clean', 'Clean time', 'Counts how long you have stayed off it.']
  ],
  page: [
    ['.ip-dock', 'Build the page', 'Click to add a heading, text, picture or voice. Drag one onto the page.'],
    ['[data-act=info]', 'Page menu', 'Cover, template, share with a friend, delete.'],
    ['[data-act=back]', 'Back', 'Everything is saved by itself.']
  ]
};

// What lies over the pages, and which guide it gets. [guide, the layer, something only it has]
const OVER = [
  ['focus', '#focus-layer.on', '.f-escape'],
  ['goals', '#sheet-layer.on', '.goal-input'],
  ['friends', '#sheet-layer.on', '.fr-input'],
  ['quotes', '.screen.show', '.sqp-title'],
  ['mirror', '.screen.show', '.mp-title'],
  ['page', '.screen.show', '.ip-dock']
];

let live = null;
/** The surface in front: { key, root }. A layer without a guide gives no key - nothing starts. */
function surface(currentPage) {
  if (document.querySelector('.tour, .lockpage, .coach')) return {};
  for (const [key, layer, mark] of OVER) {
    const root = [...document.querySelectorAll(layer)].pop();
    if (root?.querySelector(mark)) return { key, root };
  }
  if (document.querySelector('.screen.show, #focus-layer.on, #sheet-layer.on')) return {};
  const root = document.querySelector('.page.target');
  const page = currentPage();
  return { key: page === 'discipline' ? root?.querySelector('.five-body')?.dataset.tab : page, root };
}

let root = null;
const find = sel => {
  const from = sel.startsWith('#') ? document : root;
  return (from && [...from.querySelectorAll(sel)].find(e => e.offsetWidth && e.offsetHeight)) || null;
};

function run(key) {
  // Only what is really there: an empty list has no row to point at, and that step is left out.
  const steps = GUIDES[key].filter(([sel]) => find(sel));
  if (!steps.length) return;
  const layer = document.createElement('div');
  layer.className = 'coach';
  layer.innerHTML = `<div class="coach-hole"></div><div class="coach-card"><i></i><b></b><p></p>
    <div class="coach-row"><span></span><button class="textbtn coach-skip">Skip</button><button class="btn solid coach-next"></button></div></div>`;
  document.body.appendChild(layer);
  const [hole, card] = layer.children;
  let i = 0, el = null;

  const place = () => {
    if (!el?.isConnected) el = find(steps[i][0]);
    if (!el) return;
    const r = el.getBoundingClientRect(), pad = 8;
    Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + 2 * pad}px`, height: `${r.height + 2 * pad}px` });
    const w = card.offsetWidth, h = card.offsetHeight, gap = 22;
    const below = r.bottom + gap + h < innerHeight - 8 || r.top - gap - h < 8;
    const x = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2));
    const y = Math.max(8, Math.min(innerHeight - h - 8, below ? r.bottom + gap : r.top - gap - h));
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
    card.classList.toggle('above', !below);
    card.style.setProperty('--ax', `${Math.max(22, Math.min(w - 22, r.left + r.width / 2 - x))}px`);
  };
  const show = () => {
    const [sel, title, text] = steps[i];
    el = find(sel);
    el?.scrollIntoView({ block: 'nearest' });
    card.querySelector('b').textContent = title;
    card.querySelector('p').innerHTML = esc(text);
    card.querySelector('span').textContent = `${i + 1} / ${steps.length}`;
    card.querySelector('.coach-next').textContent = i === steps.length - 1 ? 'Got it' : 'Next';
    place();
  };
  const close = (seen = true) => {
    clearInterval(timer);
    removeEventListener('keydown', onKey, true);
    layer.remove();
    live = null;
    if (seen) update(s => { s.prefs.coachSeen = { ...s.prefs.coachSeen, [key]: true }; }, { silent: true });
  };
  const next = () => { if (++i >= steps.length) close(); else show(); };
  // The guide owns the keyboard while it is up, so a stray key cannot act on the page under it.
  const onKey = e => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === ' ') next();
  };
  addEventListener('keydown', onKey, true);
  // Clicks never reach the app: the lit control only moves the guide on (nobody deletes by learning).
  layer.addEventListener('wheel', e => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
  layer.addEventListener('pointerdown', e => e.stopPropagation());
  hole.onclick = next;
  card.querySelector('.coach-next').onclick = next;
  card.querySelector('.coach-skip').onclick = () => close();
  // Pages redraw and slide under us; follow the control, and leave if it is gone for good.
  const timer = setInterval(() => { place(); if (!find(steps[i][0])) close(false); }, 300);
  live = { close };
  show();
}

/** Forget what was seen and start over - also switches the guides on for someone who never had them. */
export function replayGuides() {
  update(s => { s.prefs.coachOn = true; s.prefs.coachSeen = {}; }, { silent: true });
}

export function startCoach(currentPage) {
  // Same rule as Getting Started: someone with days in the app is not a beginner.
  const s = getState();
  if (s.prefs.coachOn === undefined) {
    const fresh = s.tasks.length <= 3 && s.messages.length <= 3;
    update(x => { x.prefs.coachOn = fresh; }, { silent: true });
  }
  let last = null;
  setInterval(() => {
    const p = getState().prefs;
    if (!p.coachOn || live || document.hidden) { last = null; return; }
    const { key, root: front } = surface(currentPage);
    // Two ticks on the same page before starting: sweeping past a page does not open its guide.
    if (key && key === last && GUIDES[key] && !p.coachSeen?.[key]) { root = front; run(key); }
    last = key;
  }, 700);
}
