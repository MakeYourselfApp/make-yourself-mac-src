// Daedalus - Ideas, the phone's IdeasActivity + IdeaPageActivity on a laptop.
//
// TWO VIEWS, like the phone: first the whole page shows every page you have (a grid of cards, or a
// list), and opening one switches to the working view - the pages down the left for jumping
// between them, the open page on the right. "All pages" goes back to the overview.
//
// A page is the phone's block page (ideas-model.js): headings H1-H3, text, to-dos, bullets,
// numbered lists, quotes, callouts, dividers, counters, targets, dates, links, places, pictures
// (from the computer or from the internet), voice notes and video, a cover, a colour per block and
// the phone's templates. Typing is saved as it happens, silently, so the caret never jumps.
import { getState, update } from '../../store.js';
import { esc, confirmSheet, fmtDate, openSheet, toast, toastAction, STR, popMenu, listSheet, promptSheet } from '../../ui.js';
import { clipHtml, readClip, writeClip } from './idea-clip.js';
import { renderMarkdown, parseMarkdown, parseHtml, parseNotion, looksMarkdown, htmlHasShape, NOTION_TYPE } from './idea-markdown.js';
import { openGraph, mountGraph, graphStats } from './graph.js';
import { play } from '../../sound.js';
import { spin, popIn } from '../../motion.js';
import { tombstone, untombstone } from '../../sync.js';
import { onSharedApplied, myRole, joinPresence, leavePresence, presenceCaret, presenceTyping, peopleHere, onPresence } from '../../sharing.js';
import { openShareSheet } from '../../sharesheet.js';
import { openScreen } from '../../screen.js';
import { requirePro, FREE, isPro } from '../../pro.js';
import { Wave, analyserFor, analyserForStream } from '../../wave.js';
import { openViewer } from '../../viewer.js';
import { pickDay } from '../../daypick.js';
import { systemDictation, transcribe, recordAac, canRecordAac, cloudDictationPossible } from '../../dictate.js';
import { posterAt } from './aurelius.js';
import {
  T, TEXTUAL, block, page as newPage, previewText, taskCount, doneCount, wordCount, haystack, isEmpty,
  ordinal, toPlainText, dateLabel, phoneOnly, linksOf, parentOf, sliceRuns, shiftRuns, MENTION
} from './ideas-model.js';

let openId = null;
let query = '';
let filter = 'all';          // all | pinned | unfinished (the phone's three chips)
let root = null;
let pendingFocus = null; // { id, at: 'end' | 'start' | number }

const layout = () => ['list', 'map'].includes(getState().prefs.daedalusGrid) ? getState().prefs.daedalusGrid : 'grid';
// "With cover" / "Name only" on the overview - synced with the phone (settingsync ideaCovers).
const showCovers = () => getState().prefs.ideaCovers !== false;
const current = () => getState().ideas.find(p => p.id === openId);

// The phone's IdeasSort - pinned pages always lead, whatever the order.
const SORTS = [['recent', 'Recently edited'], ['created', 'Newest first'], ['alpha', 'A to Z'], ['unfinished', 'Most left to do']];
const sortKey = () => getState().prefs.ideasSort || 'recent';
function sorted(s) {
  const left = p => taskCount(p) - doneCount(p);
  const by = {
    recent: (a, b) => b.updatedAt - a.updatedAt,
    created: (a, b) => b.createdAt - a.createdAt,
    alpha: (a, b) => (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { sensitivity: 'base' }),
    unfinished: (a, b) => (left(b) - left(a)) || b.updatedAt - a.updatedAt
  }[sortKey()] || ((a, b) => b.updatedAt - a.updatedAt);
  return [...s.ideas]
    .filter(p => query.trim() || !parentOf(p, s.ideas))
    .filter(p => filter === 'all' || (filter === 'pinned' ? p.pinned : taskCount(p) > doneCount(p)))
    .filter(p => !query || haystack(p).includes(query.toLowerCase()))
    .sort((a, b) => (b.pinned - a.pinned) || by(a, b));
}

function emptyText(s) {
  if (!s.ideas.length) return ['Nothing written down yet.', 'Create Page starts a blank one. Templates starts one that already knows what it is for. Ctrl+Shift+M catches a thought from anywhere in Windows.'];
  if (query.trim()) return [`Nothing matches "${query.trim()}".`, 'Search looks inside every page, not only the titles.'];
  if (filter === 'pinned') return ['No pinned pages yet.', 'Click a page twice to pin it.'];
  if (filter === 'unfinished') return ['Nothing left unfinished.', ''];
  return ['Nothing here.', ''];
}

/** Change the open page (or a block of it) and save, without redrawing - typing stays put. */
function edit(fn, { redraw = false } = {}) {
  histRecord();
  update(x => {
    const p = x.ideas.find(i => i.id === openId);
    if (!p) return;
    fn(p);
    p.updatedAt = Date.now();
  }, { silent: true });
  if (current()?.shared) presenceTyping();
  if (redraw) drawBlocks();
  updateEyebrow();
  refreshSide();
}

// ---------------------------------------------------------------- undo / redo of the open page
// The page is drawn from the blocks, so the browser's own undo has nothing to undo (and the app has no
// menu). Every change is kept as a snapshot - one per burst of typing (900 ms) or per structural change -
// and Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) walk them.
const hist = { id: null, undo: [], redo: [], at: 0 };
const histSnap = () => { const p = getState().ideas.find(i => i.id === openId); return p ? JSON.stringify(p.blocks) : null; };
function histRecord() {
  if (hist.id !== openId) { hist.id = openId; hist.undo = []; hist.redo = []; hist.at = 0; }
  const now = Date.now();
  if (!hist.undo.length || now - hist.at > 900) {
    const s = histSnap();
    if (s && s !== hist.undo[hist.undo.length - 1]) { hist.undo.push(s); if (hist.undo.length > 120) hist.undo.shift(); }
  }
  hist.at = now;
  hist.redo = [];
}
function histStep(dir) {
  if (hist.id !== openId || !openId) return false;
  const from = dir < 0 ? hist.undo : hist.redo, to = dir < 0 ? hist.redo : hist.undo;
  const cur = histSnap();
  let s = from.pop();
  while (s && s === cur && from.length) s = from.pop();     // a snapshot equal to what is on screen is no step
  if (!s || s === cur) return false;
  if (cur) to.push(cur);
  update(x => { const p = x.ideas.find(i => i.id === openId); if (p) { p.blocks = JSON.parse(s); p.updatedAt = Date.now(); } }, { silent: true });
  hist.at = 0;
  drawBlocks(); updateEyebrow(); refreshSide();
  return true;
}
document.addEventListener('keydown', e => {
  if (!edRoot || !(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k !== 'z' && k !== 'y') return;
  if (document.getElementById('sheet-layer')?.classList.contains('on')) return;
  const t = e.target;
  if (t && t.matches && t.matches('input, textarea, select')) return;   // fields (title, search) keep their own undo
  const redo = k === 'y' || (k === 'z' && e.shiftKey);
  if (histStep(redo ? 1 : -1)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

// ================================================================== the overview
let tplRested = 0;
function renderGrid() {
  const s = getState();
  const items = sorted(s);
  const L = layout();
  // With no page yet (or one) the way to start one stands big in the middle; from two pages on it
  // takes its place in the bar at the top.
  const hero = s.ideas.length < 2;
  root.innerHTML = `
    <div class="dg">
      <div class="dg-tools" data-rise>
        <input class="field dg-search" placeholder="Search your pages…" value="${esc(query)}">
        <div class="chips">${[['all', 'All'], ['pinned', 'Pinned'], ['unfinished', 'Unfinished']].map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
        <button class="chip" data-act="sort" title="Sort pages">Sort ▾</button>
        <div class="dg-seg"><button class="${L === 'grid' ? 'on' : ''}" data-l="grid" title="Cards">▦</button><button class="${L === 'list' ? 'on' : ''}" data-l="list" title="List">☰</button><button class="${L === 'map' ? 'on' : ''}" data-l="map" title="Map: move, resize and connect pages"><svg viewBox="0 0 24 24" width="16" height="16" style="vertical-align:middle"><path d="M6 6L18 9M6 6L9 18M18 9L9 18" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="6" cy="6" r="3" fill="currentColor"/><circle cx="18" cy="9" r="3" fill="currentColor"/><circle cx="9" cy="18" r="3" fill="currentColor"/></svg></button></div>
        <div class="dg-seg dg-cv"><button class="${showCovers() ? 'on' : ''}" data-cv="1" title="With cover"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="1.6"/><path d="M3 15.4l5.6-5 5 5 2.8-2.6 4.6 4.2"/><circle cx="15.8" cy="8.9" r="1.4"/></svg></button><button class="${showCovers() ? '' : 'on'}" data-cv="0" title="Name only"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="1.6"/><path d="M6.6 9.2h2.6M6.6 13.6h10.8"/></svg></button></div>
        <div class="dg-seg dg-show" title="What stands above your pages"${L === 'map' ? ' hidden' : ''}><button class="${showStats() ? 'on' : ''}" data-show="daedalusStats">STATS</button><button class="${showBall() ? 'on' : ''}" data-show="daedalusGraph">GRAPH</button></div>
        <button class="btn" data-act="tpl">TEMPLATES</button>
        ${hero ? '' : '<button class="btn solid" data-act="new">+ NEW PAGE</button>'}
      </div>
      <div class="dg-brain-slot"></div>
      ${items.length ? `<div class="dg-count eyebrow">${items.length} ${items.length === 1 ? 'PAGE' : 'PAGES'} · ${(SORTS.find(x => x[0] === sortKey()) || SORTS[0])[1].toUpperCase()}${showCovers() ? '' : ' · NAME ONLY'}</div>` : ''}
      <div class="dg-${L}${showCovers() ? '' : ' names'}" data-rise>
        ${L === 'map' && items.length ? '' : items.length ? items.map(p => card(p)).join('') : `<div class="dg-empty"><div class="t1">${esc(emptyText(s)[0])}</div><div class="muted">${esc(emptyText(s)[1])}</div></div>`}
      </div>
      ${hero ? '<div class="dg-hero"><button class="dg-hero-btn press" data-act="new"><i></i><span>New page</span></button><div class="muted">Ideas, plans, notes - one page each.</div></div>' : ''}
    </div>`;
  // Resting the pointer presses, like the bottom bar (Settings > Behavior "Open pages on hover"):
  // All / Pinned / Unfinished, the cards-or-list switch and Templates. The overview is drawn again
  // after each press, so the pointer "enters" the new button at once - a button that is already
  // on does nothing, and Templates waits before it may open again.
  const rest = (b, may, act) => {
    let t = 0;
    b.onpointerenter = () => {
      if (getState().prefs.navHover === false || !may()) return;
      clearTimeout(t);
      t = setTimeout(() => { if (b.isConnected && may()) act(); }, 170);
    };
    b.onpointerleave = () => clearTimeout(t);
  };
  root.querySelectorAll('[data-f], [data-l], [data-cv]').forEach(b => rest(b, () => !b.classList.contains('on'), () => b.click()));
  const tpl = root.querySelector('[data-act="tpl"]');
  if (tpl) rest(tpl, () => Date.now() - tplRested > 1500 && !document.getElementById('sheet-layer').classList.contains('on'), () => { tplRested = Date.now(); tpl.click(); });
  const search = root.querySelector('.dg-search');
  search.oninput = e => { query = e.target.value; const pos = search.selectionStart; renderGrid(); const f = root.querySelector('.dg-search'); f.focus(); f.setSelectionRange(pos, pos); };
  // Clicking the live filter again clears it, like the phone.
  root.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { filter = filter === b.dataset.f ? 'all' : b.dataset.f; renderGrid(); });
  root.querySelector('[data-act="sort"]').onclick = async () => {
    const k = await listSheet('Sort pages by', SORTS.map(x => x[1]));
    if (k >= 0) { update(x => { x.prefs.ideasSort = SORTS[k][0]; }, { silent: true }); renderGrid(); play('swish'); }
  };
  root.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { update(x => { x.prefs.daedalusGrid = b.dataset.l; }, { silent: true }); renderGrid(); play('tap'); });
  // Not silent: settingsync hears the change and sends it to the phone.
  root.querySelectorAll('[data-cv]').forEach(b => b.onclick = () => { update(x => { x.prefs.ideaCovers = b.dataset.cv === '1'; }); renderGrid(); play('tap'); });
  root.querySelector('[data-act="new"]').onclick = e => { spin(e.currentTarget); newIdea(); };
  root.querySelector('[data-act="tpl"]').onclick = () => templatesSheet(true);
  root.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { update(x => { x.prefs[b.dataset.show] = x.prefs[b.dataset.show] === false; }, { silent: true }); renderGrid(); play('tap'); });
  placeBrain();
  if (L === 'map' && items.length) mountMap(root.querySelector('.dg-map'), items);
  root.querySelectorAll('[data-open]').forEach(b => pageGestures(b, b.dataset.open));
}

// ================================================================== the map
// A board where every page is a card he can drag and resize; the dot on a card's right edge drags
// a link onto another card (a page block at the end of that page, so the phone and the graph see
// it too). Clicking a line removes the link. Places live in prefs.ideaMap, per page id.
function mountMap(el, items) {
  const pos = () => getState().prefs.ideaMap || {};
  const save = (id, v) => update(x => { x.prefs.ideaMap = { ...(x.prefs.ideaMap || {}), [id]: v }; }); // not silent: settingsync sends it to the cloud
  el.innerHTML = '<svg class="mp-lines"></svg>' + items.map((p, k) => {
    const q = pos()[p.id] || { x: 30 + (k % 4) * 270, y: 30 + Math.floor(k / 4) * 220, w: 240, h: showCovers() ? 190 : 90 };
    return `<div class="mp-node" data-id="${p.id}" style="left:${q.x}px;top:${q.y}px;width:${q.w}px;height:${q.h}px">${card(p)}<i class="mp-dot" title="Drag onto another page to link them"></i><i class="mp-size" title="Drag to resize"></i></div>`;
  }).join('');
  const svg = el.querySelector('.mp-lines');
  const node = id => el.querySelector(`.mp-node[data-id="${id}"]`);
  const mid = n => ({ x: n.offsetLeft + n.offsetWidth / 2, y: n.offsetTop + n.offsetHeight / 2 });
  const fit = () => {
    let w = 0, h = 0;
    el.querySelectorAll('.mp-node').forEach(n => { w = Math.max(w, n.offsetLeft + n.offsetWidth); h = Math.max(h, n.offsetTop + n.offsetHeight); });
    el.style.height = h + 60 + 'px'; svg.setAttribute('width', w + 60); svg.setAttribute('height', h + 60);
  };
  const lines = (extra = '') => {
    const ideas = getState().ideas;
    // looked up once: with many pages a search per link made dragging crawl
    const byId = new Map(ideas.map(p => [p.id, p])), els = new Map([...el.querySelectorAll('.mp-node')].map(n => [n.dataset.id, n]));
    const at = new Map();
    const centre = id => at.get(id) || (at.set(id, mid(els.get(id))), at.get(id));
    svg.innerHTML = items.flatMap(p => linksOf(byId.get(p.id) || p, ideas).filter(t => els.has(t)).map(t => {
      const a = centre(p.id), b = centre(t);
      return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" data-from="${p.id}" data-to="${t}"><title>Click to remove this link</title></line>`;
    })).join('') + extra;
    svg.querySelectorAll('line[data-from]').forEach(l => l.onclick = () => {
      // a [[name]] mention is text he wrote: it stays, only page blocks come off
      update(x => {
        const p = x.ideas.find(i => i.id === l.dataset.from); if (!p) return;
        p.blocks = (p.blocks || []).filter(b => !(b.type === T.PAGE && b.url === l.dataset.to));
        p.updatedAt = Date.now();
        const to = x.ideas.find(i => i.id === l.dataset.to);
        if (to && to.parentId === p.id) { to.parentId = null; to.updatedAt = Date.now(); }
      }, { silent: true });
      lines(); play('tap');
    });
  };
  const drag = (e, move, done) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY;
    // one move per drawn frame: a mouse reports far more often than the screen can show
    let last = null, raf = 0;
    const run = () => { raf = 0; if (last) move(last.clientX - x0, last.clientY - y0, last); last = null; };
    const mm = ev => { last = ev; raf ||= requestAnimationFrame(run); };
    const up = ev => { removeEventListener('pointermove', mm); removeEventListener('pointerup', up); cancelAnimationFrame(raf); run(); done(ev); };
    addEventListener('pointermove', mm); addEventListener('pointerup', up);
  };
  const keep = (id, n) => { save(id, { x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight }); fit(); };
  el.querySelectorAll('.mp-node').forEach(n => {
    const id = n.dataset.id;
    n.onpointerdown = e => {
      if (e.button !== 0 || e.target.closest('.mp-dot, .mp-size')) return;
      const L0 = n.offsetLeft, T0 = n.offsetTop; let moved = false;
      drag(e, (dx, dy) => {
        if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
        if (!moved) return;
        n.style.left = Math.max(0, L0 + dx) + 'px'; n.style.top = Math.max(0, T0 + dy) + 'px'; lines();
      }, () => { if (moved) keep(id, n); else openPage(id); });
    };
    n.oncontextmenu = e => { e.preventDefault(); cardMenu(id, { x: e.clientX, y: e.clientY }); };
    n.querySelector('.mp-size').onpointerdown = e => {
      const W0 = n.offsetWidth, H0 = n.offsetHeight;
      drag(e, (dx, dy) => { n.style.width = Math.max(150, W0 + dx) + 'px'; n.style.height = Math.max(60, H0 + dy) + 'px'; lines(); }, () => keep(id, n));
    };
    n.querySelector('.mp-dot').onpointerdown = e => {
      const a = mid(n), r = el.getBoundingClientRect();
      drag(e, (dx, dy, ev) => lines(`<line class="mp-new" x1="${a.x}" y1="${a.y}" x2="${ev.clientX - r.left + el.scrollLeft}" y2="${ev.clientY - r.top + el.scrollTop}"/>`), ev => {
        const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.mp-node')?.dataset.id;
        const ideas = getState().ideas;
        if (t && t !== id && !linksOf(ideas.find(x => x.id === id), ideas).includes(t)) {
          update(x => {
            const p = x.ideas.find(i => i.id === id); if (!p) return;
            p.blocks = [...(p.blocks || []), block(T.PAGE, { url: t })];
            p.updatedAt = Date.now();
          }, { silent: true });
          play('pop');
        }
        lines();
      });
    };
  });
  fit(); lines();
}

/** His gestures, the same on every page of the app: one click opens, two show what can be done
 *  with it (pin, duplicate, share, delete), three delete it - with Undo on the toast. A right
 *  click is the two-click menu as well. */
function pageGestures(b, id) {
  let n = 0, timer = 0;
  b.onclick = e => {
    const k = e.target.closest('[data-kids]');
    if (k) { e.stopPropagation(); opened.has(id) ? opened.delete(id) : opened.add(id); renderGrid(); play('tap'); return; }
    const at = { x: e.clientX, y: e.clientY };
    n++;
    clearTimeout(timer);
    if (n >= 3) { n = 0; const p = getState().ideas.find(x => x.id === id); if (p) removeWithUndo(p); return; }
    timer = setTimeout(() => { const k = n; n = 0; if (k === 2) cardMenu(id, at); else if (id !== openId) openPage(id); }, 260);
  };
  b.oncontextmenu = e => { e.preventDefault(); clearTimeout(timer); n = 0; cardMenu(id, { x: e.clientX, y: e.clientY }); };
}

const showStats = () => getState().prefs.daedalusStats !== false;
const showBall = () => getState().prefs.daedalusGraph !== false;
let brain = null;   // { el, sig, graph } - kept while nothing in it changed, so typing in the search does not restart the ball

/** Above the pages: what the graph amounts to (left) and the graph itself, turning (right).
 *  A click on the ball opens it on the whole window. Either half can be switched off. */
function placeBrain() {
  const slot = root.querySelector('.dg-brain-slot');
  const ideas = getState().ideas;
  if (!slot) return;
  if ((!showStats() && !showBall()) || !ideas.length || layout() === 'map') { brain?.graph?.stop(); brain = null; return slot.remove(); }
  const st = graphStats(ideas);
  const sig = JSON.stringify([showStats(), showBall(), st, getState().prefs.graphShape || 'free', ideas.map(p => [p.title, p.color || '', p.parentId || ''])]);
  if (!brain || brain.sig !== sig || (brain.graph && !brain.graph.alive())) {
    brain?.graph?.stop();
    const el = document.createElement('div');
    el.className = `dg-brain${showStats() && showBall() ? '' : ' one'}`;
    const row = (n, l) => `<div class="dgb-row"><b>${n}</b><span>${l}</span></div>`;
    el.innerHTML = `${showStats() ? `<div class="dgb-stats">
        <div class="eyebrow dgb-top"><span>YOUR MIND</span><button data-full>OPEN GRAPH</button></div>
        <div class="dgb-big"><b>${st.pages}</b><span>${st.pages === 1 ? 'page' : 'pages'}<br>${st.links} ${st.links === 1 ? 'link' : 'links'}</span></div>
        <div class="dgb-rows">${row(st.groups, st.groups === 1 ? 'cluster' : 'clusters')}${row(st.lonely, 'unlinked')}${row(st.inside, 'inside others')}${row(st.words.toLocaleString('en'), 'words')}</div>
        ${st.hub ? `<button class="dgb-hub" data-hub="${st.hub.id}"><span>MOST LINKED</span><b>${esc(st.hub.title)}</b><i>${st.hub.links}</i></button>` : '<div class="dgb-hub none"><span>NO LINKS YET</span><b>Write [[Page name]] on a line</b></div>'}
      </div>` : ''}${showBall() ? '<div class="dgb-ball" title="Open the graph"><canvas></canvas><span>OPEN</span></div>' : ''}`;
    const canvas = el.querySelector('canvas');
    const graph = canvas ? mountGraph(canvas, { mini: true, onClick: () => showGraph() }) : null;
    const full = el.querySelector("[data-full]"); if (full) full.onclick = () => showGraph();
    const hub = el.querySelector("[data-hub]");
    if (hub) hub.onclick = () => openPage(hub.dataset.hub);
    brain = { el, sig, graph };
  }
  slot.replaceWith(brain.el);
}

// ---------- the page's own size: Ctrl + / Ctrl - / Ctrl 0 on an open page ----------
// Only the writing grows (and the column a little with it); the app's size stays as it is, and
// the page keeps its size the next time it is opened (prefs.ideaZoom).
const pageZoom = () => Math.max(0.5, Math.min(2.2, +getState().prefs.ideaZoom || 1));
function applyPageZoom() {
  const col = edRoot?.querySelector('.ip-col');
  if (!col) return;
  const z = pageZoom();
  col.style.setProperty('--iz', z);
  // The side panels (page stats, the graph) grow and shrink WITH the page: bigger on Ctrl +, so their
  // numbers stay readable; smaller on Ctrl -, which hands their room to the column at once.
  // (slower than the words on Ctrl +: a third of the growth - the CSS caps their width as well)
  edRoot.querySelector('.ip-body')?.style.setProperty('--sidez', (z < 1 ? z : 1 + (z - 1) * 0.3).toFixed(2));
  // gaps and paddings are divided back: they take a quarter of the growth, not all of it
  col.style.setProperty('--sp', ((1 + (z - 1) * 0.25) / z).toFixed(3));
  // Smaller words = a wider column, so more of them fit on a line (Ctrl -); bigger = a little wider too.
  // The column takes the whole middle; its cap only matters on a wide window without panels, and
  // grows as the words shrink, so every Ctrl - puts more words on a line from the first press.
  requestAnimationFrame(placeToc);
  // the words take the whole middle at every size - a cap here left 100% with wide empty sides
  col.style.width = "100%";
}
function stepPageZoom(dir) {
  if (!edRoot) return false;
  const z = dir === 0 ? 1 : Math.round((pageZoom() + dir * 0.1) * 10) / 10;
  update(x => { x.prefs.ideaZoom = Math.max(0.5, Math.min(2.2, z)); }, { silent: true });
  applyPageZoom();
  toast(`Page ${Math.round(pageZoom() * 100)}%${pageZoom() === 1 ? '' : '  ·  Ctrl 0 resets'}`);
  return true;
}

// ---------- the bar at the foot of a page: his own choice of tools ----------
const DOCK_DEFAULT = ['h1', 'text', 'image', 'voice', 'dictate'];
const DOCK_MAX = 9;
const DOCK_NAME = { h1: 'Heading', image: 'Image', voice: 'Voice', dictate: 'Dictate', web: 'Web photo', subpage: 'Page', pagelink: 'Link page', bullet: 'List', numbered: 'Numbers', todo: 'To-do' };
const dock = () => { const d = getState().prefs.ideaDock; return Array.isArray(d) && d.length ? d.filter(k => ADD.some(a => a[0] === k)) : DOCK_DEFAULT; };
const dockLabel = k => DOCK_NAME[k] || (ADD.find(a => a[0] === k) || [k, k])[1];
const dockIcon = k => ({ h1: ICON.heading, text: ICON.text, image: ICON.image, voice: ICON.voice, dictate: ICON.dictate, todo: ICON.todo, subpage: ICON.page, pagelink: ICON.link, bullet: ICON.list, video: ICON.video, web: ICON.image }[k] || `<b class="ip-glyph">${esc(dockLabel(k)[0])}</b>`);
let dragKind = null;   // what is being dragged: { k, from } (from = its place on the bar, -1 = out of More)

function renderDock() {
  const bar = edRoot?.querySelector('.ip-bar');
  if (!bar) return;
  // Voice to text arrived after many had set up their bar: it is put next to Voice once (removable).
  const own = getState().prefs.ideaDock;
  if (Array.isArray(own) && own.length && !getState().prefs.dictateDocked) update(x => {
    x.prefs.dictateDocked = true;
    if (!own.includes('dictate') && own.length < DOCK_MAX) { const l = own.slice(), v = l.indexOf('voice'); l.splice(v < 0 ? l.length : v + 1, 0, 'dictate'); x.prefs.ideaDock = l; }
  }, { silent: true });
  bar.innerHTML = dock().map((k, i) => `<button class="ip-add" draggable="true" data-add="${k}" data-i="${i}" title="Add ${esc(dockLabel(k).toLowerCase())} · drag to move, drag off the bar to remove">${dockIcon(k)}<span>${esc(dockLabel(k))}</span></button>`).join('')
    + '<button class="ip-add" data-act="cols" title="Columns where the cursor is"><b class="ip-glyph">▥</b><span>Columns</span></button>'
    + '<button class="ip-add ip-more" data-act="more" title="Every block · drag one onto the bar to keep it here"><span>More</span></button>';
  bar.querySelectorAll('[data-add]').forEach(b => {
    b.onclick = () => addFromBar(b.dataset.add);
    b.ondragstart = e => { dragKind = { k: b.dataset.add, from: +b.dataset.i }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.dataset.add); b.classList.add('lifting'); bar.classList.add('sorting'); };
    b.ondragend = e => {
      const d = dragKind; dragKind = null;
      bar.classList.remove('sorting'); b.classList.remove('lifting'); bar.querySelector('.ip-drop')?.remove();
      // let go anywhere off the bar: the tool leaves it (the last one stays)
      if (d && d.from >= 0 && e.dataTransfer.dropEffect === 'none' && dock().length > 1) { saveDock(dock().filter((_, i) => i !== d.from)); play('whoosh_back'); }
    };
  });
  bar.querySelector('[data-act="more"]').onclick = e => moreMenu(e.currentTarget);
  bar.querySelector('[data-act="cols"]').onmousedown = e => e.preventDefault();   // the cursor stays in its line
  bar.querySelector('[data-act="cols"]').onclick = e => popMenu(e.currentTarget, `<div class="dp-h">COLUMNS WHERE THE CURSOR IS</div><div class="dp-cols">${[1, 2, 3, 4].map(n => `<button data-n="${n}">${n}</button>`).join('')}</div>
    <div class="dp-note">Enter writes the next word in the next column. Enter on an empty line ends the columns.</div>`,
  (m, close) => m.querySelectorAll('[data-n]').forEach(x => { x.onclick = () => { close(); columnsAtCaret(+x.dataset.n); }; }), { above: true });
  const slotAt = x => { const bs = [...bar.querySelectorAll('[data-add]')]; const i = bs.findIndex(b => { const r = b.getBoundingClientRect(); return x < r.left + r.width / 2; }); return i < 0 ? bs.length : i; };
  bar.ondragover = e => {
    if (!dragKind) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    let mark = bar.querySelector('.ip-drop');
    if (!mark) { mark = document.createElement('i'); mark.className = 'ip-drop'; }
    const bs = [...bar.querySelectorAll('[data-add]')], i = slotAt(e.clientX);
    bar.insertBefore(mark, bs[i] || bar.querySelector('.ip-more'));
  };
  bar.ondragleave = e => { if (!bar.contains(e.relatedTarget)) bar.querySelector('.ip-drop')?.remove(); };
  bar.ondrop = e => {
    if (!dragKind) return;
    e.preventDefault();
    const d = dragKind, list = dock().slice();
    let i = slotAt(e.clientX);
    if (d.from >= 0) { list.splice(d.from, 1); if (i > d.from) i--; }
    else if (list.includes(d.k)) { toast('Already on the bar'); return; }
    else if (list.length >= DOCK_MAX) { toast(`The bar holds ${DOCK_MAX}`); return; }
    list.splice(i, 0, d.k);
    dragKind = null;
    document.querySelector('.d-pop')?.remove();
    saveDock(list);
    play('pop');
  };
}
function saveDock(list) { update(x => { x.prefs.ideaDock = list; }, { silent: true }); renderDock(); }

function showGraph() {
  openGraph({ focus: openId, open: id => openPage(id) });
}

function coverImg(p, cls) {
  if (!p.coverUri) return '';
  if (phoneOnly(p.coverUri)) return `<div class="${cls} phone"><span>Cover on your phone</span></div>`;
  return `<div class="${cls}" style="background-image:url('${esc(p.coverUri)}');background-position:center ${coverPos(p.id)}%"${cls === 'ip-cover' ? ' title="Click: change the cover · Drag up or down: choose the part you see"' : ''}></div>`;
}

/** Which part of a cover shows, 0 (its top) to 100 (its foot). A wide strip cuts a tall picture,
 *  and the middle is not always the part worth keeping. Kept in this laptop's prefs, by page -
 *  the phone's page has no such field and would not carry one back. */
const coverPos = id => { const v = getState().prefs.coverPos?.[id]; return typeof v === 'number' ? v : 50; };

/** Drag the open page's cover up or down to move the picture behind the strip. */
function wireReframe(cov) {
  let from = null, moved = false, pos = 0;
  cov.onpointerdown = e => {
    if (e.button !== 0) return;
    from = { y: e.clientY, pos: coverPos(openId) };
    pos = from.pos; moved = false;
    cov.setPointerCapture(e.pointerId);
  };
  cov.onpointermove = e => {
    if (!from) return;
    const dy = e.clientY - from.y;
    if (!moved && Math.abs(dy) < 5) return;
    moved = true;
    cov.classList.add('framing');
    // pulling the picture down shows more of its top
    pos = Math.max(0, Math.min(100, from.pos - dy / cov.offsetHeight * 60));
    cov.style.backgroundPosition = `center ${pos}%`;
  };
  cov.onpointerup = cov.onpointercancel = () => {
    if (!from) return;
    from = null;
    cov.classList.remove('framing');
    if (moved) update(x => { x.prefs.coverPos = { ...(x.prefs.coverPos || {}), [openId]: Math.round(pos) }; }, { silent: true });
  };
  // the click that ends a drag is not a request for the cover menu
  cov.addEventListener('click', e => { if (moved) { e.stopImmediatePropagation(); moved = false; } }, true);
}

// Pages inside a page stay off the overview; the arrow on their parent's card shows them.
const opened = new Set();
const kidsOf = (p, ideas = getState().ideas) => ideas.filter(x => x.parentId === p.id && parentOf(x, ideas));
function card(p, sub = false) {
  const tasks = taskCount(p), done = doneCount(p);
  const cv = showCovers();
  const kids = kidsOf(p);
  const arrow = kids.length ? `<span class="dg-kids ${opened.has(p.id) ? 'on' : ''}" data-kids="${p.id}" title="Pages inside">${kids.length} <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 10l4 4 4-4"/></svg></span>` : '';
  const inner = opened.has(p.id) && layout() !== 'map' ? kids.map(k => card(k, true)).join('') : '';
  return `<button class="dg-card press${sub ? ' sub' : ''}" data-open="${p.id}">${arrow}
      ${cv ? coverImg(p, 'dg-cover') : ''}
      <div class="dg-body">
        <div class="dg-title">${p.pinned ? '<span class="d-pin">●</span>' : ''}${esc(p.title || 'Untitled')}</div>
        ${cv ? `<div class="dg-prev">${esc(previewText(p).slice(0, 160) || 'Empty page')}</div>` : ''}
        <div class="dg-foot"><span>${fmtDate(p.updatedAt, false)}</span>${tasks ? `<span class="dg-badge ${done === tasks ? 'full' : ''}">${done}/${tasks}</span>` : ''}</div>
      </div>
    </button>${inner}`;
}

// ================================================================== the open page
// The phone's IdeaPageActivity: opening a page takes the WHOLE window (a screen over the app, like
// an Activity). The cover runs edge to edge at the top with Back / pin / ⋯ floating on it as
// pills; the title and the blocks follow in one scrolling column; the dock at the bottom holds
// the pinned-page switcher and the five quick buttons - Heading, Text, Image, Voice, More.
const ICON = {
  heading: '<svg viewBox="0 0 24 24"><path d="M6.2 5v14M17.8 5v14M6.2 12h11.6"/></svg>',
  text: '<svg viewBox="0 0 24 24"><path d="M4 6.5h16M4 12h16M4 17.5h9"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="2.6" y="4.8" width="18.8" height="14.4" rx="1.4"/><path d="M2.6 15.4l5.8-5.2 5.2 5.2 2.8-2.6 5 4.4"/><circle cx="16.4" cy="8.9" r="1.4"/></svg>',
  voice: '<svg viewBox="0 0 24 24"><rect x="9" y="2.8" width="6" height="11.4" rx="3"/><path d="M6.2 11a5.8 5.8 0 0 0 11.6 0M12 16.8v4"/></svg>',
  dictate: '<svg viewBox="0 0 24 24"><rect x="5" y="2.8" width="5.6" height="10.4" rx="2.8"/><path d="M2.8 10.4a5 5 0 0 0 10 0M7.8 15.4v3.4M14.6 8.4h6.6M14.6 12.6h6.6M14.6 16.8h4"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M12 6v.05M12 12v.05M12 18v.05" style="stroke-width:2.6"/></svg>',
  todo: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.2 12.2l2.7 2.7 5-5.4"/></svg>',
  page: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.4"/><circle cx="12" cy="12" r="2.2" style="fill:currentColor"/></svg>',
  link: '<svg viewBox="0 0 24 24"><circle cx="8" cy="12" r="5"/><path d="M13 12h8"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5v.05M4.5 12v.05M4.5 17.5v.05" style="stroke-width:2.2"/></svg>',
  video: '<svg viewBox="0 0 24 24"><rect x="2.8" y="5.6" width="13.4" height="12.8" rx="2"/><path d="M16.2 10.4l5-2.8v8.8l-5-2.8"/></svg>',
  pin: '<svg viewBox="0 0 24 24" class="fill"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.4" class="hole"/></svg>'
};

let edRoot = null;     // the open page's screen
let closeScreen = null;

// Pages opened from inside a page (a page inside, a link): Back walks this trail before it leaves.
let trail = [];
const places = new Map();   // page id -> how far down it was left: going back lands there, not at the top
function openPage(id, { back = false, beside = false, closed = null } = {}) {
  // A page opened and left empty goes away on its own, as on the phone (IdeasStore.discardIfEmpty).
  const prev = current();
  if (prev && prev.id !== id && isEmpty(prev)) update(x => { x.ideas = x.ideas.filter(i => i.id !== prev.id); }, { silent: true });
  openId = id;
  play('tap');
  if (edRoot && closeScreen) { if (!back && prev && prev.id !== id && !(prev && isEmpty(prev))) trail.push(prev.id); const sc = edRoot.closest('.screen'); if (prev) places.set(prev.id, sc.scrollTop); renderEditor(); const at = places.get(id) || 0; sc.scrollTop = at; requestAnimationFrame(() => { sc.scrollTop = at; }); return; }
  update(x => { x.prefs.daedalusView = 'page'; }, { silent: true });
  const zoomBefore = window.__pageZoom;   // a book underneath keeps its own zoom keys
  window.__pageZoom = stepPageZoom;
  closeScreen = openScreen((el, close) => {
    edRoot = el;
    el.closest('.screen').classList.add('idea-screen');
    if (beside) el.closest('.screen').classList.add('docked');
    // parked (another tab is up): the page's keys, paste and zoom must not act from behind it
    el.closest('.screen').addEventListener('park', e => {
      edRoot = e.detail ? null : el;
      window.__pageZoom = e.detail ? null : stepPageZoom;
      if (e.detail) document.querySelector('.fmt-pop')?.classList.remove('on');
    });
    renderEditor();
  }, {
    stack: beside,
    onClose: () => {
      const p = current();
      if (p && isEmpty(p)) update(x => { x.ideas = x.ideas.filter(i => i.id !== p.id); }, { silent: true });
      trail = [];
      leavePresence();
      edRoot = null; closeScreen = null; openId = null; window.__pageZoom = null; picked = []; paintPicked();
      pageBall?.graph.stop(); pageBall = null; clearTimeout(sideTimer);
      update(x => { x.prefs.daedalusView = 'grid'; }, { silent: true });
      if (root) renderGrid();
      if (beside) window.__pageZoom = zoomBefore;
      closed?.();
    }
  });
}

// ---------- beside a book (splitpane.js): the SAME editor and the SAME cards as on Daedalus ----------
/** The real page editor, docked in the right half over the reader. closed() runs when it goes. */
export function openPageBeside(id, closed) {
  closeScreen?.();                 // a page parked on Discipline would otherwise be reused
  openPage(id, { beside: true, closed });
  return () => closeScreen?.();
}
/** Every page as Daedalus draws it: cover, name, first lines. */
export const pageCards = () => sorted(getState()).map(p => card(p, true).replace('dg-card press sub', 'dg-card press')).join('');
/** One more line at the end of the page that is open. */
export function addLineToOpenPage(text) {
  if (!edRoot || !current() || !text.trim()) return false;
  edit(p => {
    // a page with columns takes the word into them (the ones at the cursor, else the last): an empty cell first
    const line = text.trim();
    let at = p.blocks.findIndex(b => b.id === caretId && inCols(b));
    if (at < 0) at = p.blocks.map(inCols).lastIndexOf(true);
    if (at >= 0) {
      let a = at, z = at;
      while (inCols(p.blocks[a - 1])) a--;
      while (inCols(p.blocks[z + 1])) z++;
      const empty = p.blocks.slice(a, z + 1).find(b => b.type === T.TEXT && !b.text);
      if (empty) empty.text = line; else p.blocks.splice(z + 1, 0, block(T.TEXT, { text: line, cols: p.blocks[at].cols }));
      return;
    }
    const l = p.blocks[p.blocks.length - 1];
    if (l && l.type === T.TEXT && !l.text) p.blocks.pop();
    p.blocks.push(block(T.TEXT, { text: line }));
  }, { redraw: true });
  return true;
}

function renderEditor() {
  const ed = edRoot;
  const p = current();
  if (!ed) return;
  if (!p) { closeScreen?.(); return; }
  const tasks = taskCount(p);
  const cover = p.coverUri && !phoneOnly(p.coverUri);
  const up = parentOf(p, getState().ideas);
  ed.innerHTML = `
    <div class="ip ${p.coverUri ? 'has-cover' : ''}">
      <div class="ip-top ${cover ? 'on-cover' : ''}">
        <button class="ip-pill" data-act="back">Back</button>
        ${up ? `<button class="ip-pill ip-up" data-act="up" title="The page this one is inside"><i></i><span>${esc(up.title || 'Untitled')}</span></button>` : ''}
        <div class="ip-strip"></div>
        <span class="ip-gap"></span>
        <div class="ip-show" title="What stands beside the page"><button class="${sideStats() ? 'on' : ''}" data-side="ideaSideStats">STATS</button><button class="${sideGraph() ? 'on' : ''}" data-side="ideaSideGraph">GRAPH</button></div>
        <button class="ip-pill ip-ic ${p.pinned ? 'pinned' : ''}" data-act="pin" title="${p.pinned ? 'Unpin' : 'Pin'} this page">${ICON.pin}</button>
        <button class="ip-pill ip-ic" data-act="info" title="Page menu">${ICON.more}</button>
      </div>
      ${p.coverUri ? coverImg(p, 'ip-cover') : '<button class="ip-cover-add" data-act="cover">Add cover · search or upload</button>'}
      <div class="ip-body${sideStats() ? ' has-l' : ''}${sideGraph() ? ' has-r' : ''}">
      ${sideStats() ? '<aside class="ip-side l"></aside>' : ''}
      <div class="ip-col">
        <textarea class="d-title ip-title" rows="1" placeholder="Untitled" maxlength="140">${esc(p.title)}</textarea>
        <div class="eyebrow ip-meta">${fmtDate(p.createdAt)}${tasks ? ` · ${doneCount(p)} of ${tasks} done` : ''}</div>
        <div class="d-blocks"></div>
      </div>
      ${sideGraph() ? '<aside class="ip-side r"><div class="ip-ball-slot"></div></aside>' : ''}
      </div>
      <div class="ip-dock">
        <button class="ip-linkchip" data-graph hidden></button>
        <div class="ip-bar">
        </div>
      </div>
    </div>`;
  const title = ed.querySelector('.ip-title');
  if (p.shared) {
    const chip = document.createElement('button');
    chip.className = 'ip-pill ip-shared'; chip.textContent = myRole(p) === 'view' ? 'Shared · view only' : 'Shared · live';
    chip.onclick = () => openShareSheet(p.id);
    ed.querySelector('.ip-gap')?.before(chip);
    const live = document.createElement('div'); live.className = 'ip-live'; live.hidden = true;
    chip.after(live);
    joinPresence(p.id);
    if (myRole(p) === 'view') { ed.querySelector('.ip').classList.add('ip-readonly'); title.readOnly = true; }
  }
  if (!p.shared) leavePresence();
  const fit = () => { title.style.height = 'auto'; title.style.height = title.scrollHeight + 'px'; };
  requestAnimationFrame(fit);
  title.oninput = () => {
    const was = current()?.title;
    const now = title.value.replace(/\n/g, ' ');
    edit(x => { x.title = now; }); fit();
    renameMentions(was, now);          // [[the old name]] in other pages follows the new one
  };
  title.onkeydown = e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = current().blocks.find(b => TEXTUAL.includes(b.type));
    if (first) focusBlock(first.id, 'start');
    else insertAt(0, block(T.TEXT));
  };
  const act = (k, fn) => ed.querySelectorAll(`[data-act="${k}"]`).forEach(b => { b.onclick = fn; });
  act('back', () => {
    const ideas = getState().ideas;
    let to = null;
    while (trail.length && !to) { const t = trail.pop(); if (ideas.some(x => x.id === t)) to = t; }
    // opened straight into a page inside: Back still goes up to its parent first
    if (!to) to = parentOf(current(), ideas)?.id || null;
    if (to) openPage(to, { back: true }); else closeScreen?.();
  });
  ed.querySelectorAll('[data-side]').forEach(b => b.onclick = () => { update(x => { x.prefs[b.dataset.side] = x.prefs[b.dataset.side] === false; }, { silent: true }); renderEditor(); play('tap'); });
  // A click on the empty page under the writing means "write here", nothing else. A click beside a
  // line or in the gap between two lines puts the caret in THAT line - it used to jump to the last
  // line and leave a new empty one behind.
  const colEl = ed.querySelector('.ip-col');
  colEl.onclick = e => {
    if (e.target !== colEl && e.target !== ed.querySelector('.d-blocks')) return;
    if (Date.now() - pickedAt < 400) return;
    const near = blockAtY(e.clientY), r = near?.getBoundingClientRect();
    if (near && e.clientY <= r.bottom + 4) {
      const be = near.querySelector('.be');
      if (be) caretAtPoint(be, e.clientX, e.clientY);
      return;
    }
    const blocks = current().blocks, last = blocks[blocks.length - 1];
    if (last && last.type === T.TEXT) focusBlock(last.id, 'end'); else insertAt(blocks.length, block(T.TEXT));
  };
  wirePicking(colEl);
  ed.closest('.screen').onscroll = markToc;
  act('up', () => up && openPage(up.id));
  act('pin', () => {
    const pinning = !current().pinned;
    if (pinning && getState().ideas.filter(y => y.pinned).length >= FREE.pinnedIdeas && !requirePro(`Free keeps ${FREE.pinnedIdeas} pinned pages.`)) return;
    edit(x => { x.pinned = !x.pinned; });
    ed.querySelector('[data-act="pin"]').classList.toggle('pinned', !!current().pinned);
    renderStrip();
    play('pop');
  });
  act('cover', coverMenu);
  act('info', pageMenu);
  const cov = ed.querySelector('.ip-cover');
  if (cov) { cov.onclick = coverMenu; if (!cov.classList.contains('phone')) wireReframe(cov); }
  renderDock();
  applyPageZoom();
  renderStrip();
  drawBlocks();
  renderLinks();
  if (!p.blocks.length && !p.title) title.focus();
}

/** The pinned pages, to jump between without going back to the grid. Gone when there is nowhere else to go. */
function renderStrip() {
  const strip = edRoot?.querySelector('.ip-strip');
  if (!strip) return;
  const pinned = getState().ideas.filter(x => x.pinned).sort((a, b) => b.updatedAt - a.updatedAt);
  const go = pinned.some(x => x.id !== openId);
  strip.classList.toggle('on', go);
  strip.innerHTML = !go ? '' : pinned.map(x => {
    const thumb = x.coverUri && !phoneOnly(x.coverUri) ? `style="background-image:url('${esc(x.coverUri)}');background-position:center ${coverPos(x.id)}%"` : '';
    return `<button class="ip-chip ${x.id === openId ? 'on' : ''}" data-jump="${x.id}"><i ${thumb}></i><span>${esc(x.title || 'Untitled')}</span></button>`;
  }).join('');
  strip.querySelectorAll('[data-jump]').forEach(b => pageGestures(b, b.dataset.jump));
  strip.querySelector('.ip-chip.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}

// ---------- beside an open page: its numbers on the left, the graph on the right ----------
const PAGE_COLORS = [null, '#8A8A8A', '#DF5452', '#C77D48', '#CA9849', '#529E72', '#5E87C9', '#9D68D3', '#D15796'];
const inkOf = x => (x?.color ? ` style="color:${esc(x.color)}"` : '');
const sideStats = () => getState().prefs.ideaSideStats !== false;
const sideGraph = () => getState().prefs.ideaSideGraph !== false;
let pageBall = null;   // { el, graph, sig } - the small graph beside the page, kept while the links stay the same

/** Left: what this page amounts to and who points at it. Right: the graph, this page ringed.
 *  With the left panel off, the links wait in a small chip at the bottom left - never in the
 *  writing itself (a line there got clicked by a hand that only wanted to type). */
function renderLinks() {
  const p = current();
  if (!edRoot || !p) return;
  const all = getState().ideas;
  const from = all.filter(x => x.id !== p.id && linksOf(x, all).includes(p.id));
  const to = linksOf(p, all).map(id => all.find(x => x.id === id)).filter(Boolean);
  const n = from.length + to.length;
  const left = edRoot.querySelector('.ip-side.l');
  if (left) {
    const tasks = taskCount(p), st = graphStats(all);
    const row = (v, l) => `<div class="dgb-row"><b>${v}</b><span>${l}</span></div>`;
    const list = (head, pages) => pages.length ? `<div class="eyebrow">${head}</div><div class="ips-list">${pages.map(x => `<button class="ipl" data-go="${x.id}"><i${inkOf(x)}></i><span>${esc(x.title || 'Untitled')}</span></button>`).join('')}</div>` : '';
    left.innerHTML = `
      <div class="eyebrow">THIS PAGE</div>
      <div class="dgb-big"><b>${wordCount(p).toLocaleString('en')}</b><span>${wordCount(p) === 1 ? 'word' : 'words'}</span></div>
      <div class="ips-rows">${row(p.blocks.length, 'blocks')}${tasks ? row(`${doneCount(p)}/${tasks}`, 'done') : ''}${row(to.length, 'links out')}${row(from.length, 'linked from')}</div>
      ${list('LINKED FROM', from)}${list('LINKS TO', to)}
      <div class="eyebrow ips-mind">YOUR MIND</div>
      <div class="ips-rows">${row(st.pages, st.pages === 1 ? 'page' : 'pages')}${row(st.links, st.links === 1 ? 'link' : 'links')}${row(st.groups, st.groups === 1 ? 'cluster' : 'clusters')}${row(st.lonely, 'unlinked')}</div>`;
    left.querySelectorAll('[data-go]').forEach(b => b.onclick = () => openPage(b.dataset.go));
  }
  const chip = edRoot.querySelector('.ip-linkchip');
  if (chip) {
    chip.hidden = !!left || !n;
    chip.textContent = `${n} ${n === 1 ? 'link' : 'links'}`;
    chip.onclick = () => showGraph();
  }
  const slot = edRoot.querySelector('.ip-ball-slot, .ip-side.r > .ip-ball');
  if (slot) {
    const sig = JSON.stringify([openId, getState().prefs.graphShape || 'free', all.map(x => [x.id, x.title, x.color || '', linksOf(x, all)])]);
    if (!pageBall || pageBall.sig !== sig || !pageBall.graph.alive()) {
      pageBall?.graph.stop();
      const el = document.createElement('div');
      el.className = 'ip-ball';
      el.title = 'Open the graph';
      el.innerHTML = '<canvas></canvas><span>OPEN</span>';
      pageBall = { el, sig, graph: mountGraph(el.querySelector('canvas'), { mini: true, focus: openId, onClick: () => showGraph() }) };
    }
    if (slot !== pageBall.el) slot.replaceWith(pageBall.el);
  } else if (pageBall) { pageBall.graph.stop(); pageBall = null; }
}
let sideTimer = 0;
/** The numbers follow the typing, a moment behind it. */
function refreshSide() { clearTimeout(sideTimer); sideTimer = setTimeout(() => { if (edRoot) renderLinks(); }, 500); }

/** More: every block the page can hold (the phone's add-block sheet). */
function moreMenu(anchor) {
  popMenu(anchor, `<div class="dp-h">ADD A BLOCK</div><div class="dp-grid wide">${ADD.map(([k, l]) => `<button data-k="${k}" draggable="true">${esc(l)}</button>`).join('')}</div>
    <div class="dp-note">Drag any of these down onto the bar to keep it there. Drag one off the bar to take it away.</div>
    <div class="dp-h">PAGE</div><button class="dp-row" data-k="tpl">Add a template</button><button class="dp-row" data-k="copy">Copy the page as text</button>`, (m, close) => {
    m.querySelectorAll('[data-k][draggable]').forEach(x => {
      x.ondragstart = e => { dragKind = { k: x.dataset.k, from: -1 }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', x.dataset.k); edRoot?.querySelector('.ip-bar')?.classList.add('sorting'); };
      x.ondragend = () => { dragKind = null; const bar = edRoot?.querySelector('.ip-bar'); bar?.classList.remove('sorting'); bar?.querySelector('.ip-drop')?.remove(); };
    });
    m.querySelectorAll('[data-k]').forEach(x => x.onclick = async () => {
      close();
      const k = x.dataset.k;
      if (k === 'tpl') return templatesSheet(false);
      if (k === 'copy') {
        copyPage(current(), 'Page copied - paste it anywhere', 'Nothing to copy yet');
        return;
      }
      addFromBar(k);
    });
  }, { above: true });
}

// ================================================================== blocks
const ADD = [['text', 'Text'], ['h1', 'H1'], ['h2', 'H2'], ['h3', 'H3'], ['todo', 'To-do'], ['bullet', '• List'], ['numbered', '1. List'],
  ['quote', 'Quote'], ['callout', 'Callout'], ['divider', 'Divider'], ['counter', 'Counter'], ['target', 'Target'], ['date', 'Date'], ['now', 'Now'],
  ['link', 'Link'], ['place', 'Place'], ['subpage', 'Page inside'], ['pagelink', 'Link to a page'], ['image', 'Photo'], ['web', 'Photo from the internet'], ['voice', 'Voice note'], ['dictate', 'Voice to text'], ['video', 'Video']];
const TURN = [['text', 'Text'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['todo', 'To-do'], ['bullet', 'Bulleted list'],
  ['numbered', 'Numbered list'], ['quote', 'Quote'], ['callout', 'Callout']];
const COLORS = [null, '#FF6B6B', '#FFA94D', '#FFD43B', '#69DB7C', '#4DABF7', '#9775FA', '#F783AC', '#ADB5BD'];

function typeOf(k) {
  if (k === 'h1' || k === 'h2' || k === 'h3') return { type: T.HEADING, headingLevel: +k[1] };
  // Now: the phone's appendTimestamp - the day and the exact time as a small heading ("EEE d MMM yyyy, HH:mm").
  if (k === 'now') {
    const d = new Date(), two = n => String(n).padStart(2, '0');
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()], mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
    return { type: T.HEADING, headingLevel: 3, text: `${day} ${d.getDate()} ${mon} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}` };
  }
  return { type: k };
}

// Columns are a stretch of lines, not the whole page: each line carries block.cols
const COL_TYPES = [T.TEXT, T.TODO, T.BULLET, T.NUMBERED];
const inCols = b => b?.cols > 1 && COL_TYPES.includes(b.type);

/** Columns where the cursor is: n side by side from that line on (1 = the stretch goes back to one). */
function columnsAtCaret(n) {
  const p = current();
  let at = p.blocks.findIndex(b => b.id === caretId);
  if (at < 0) at = p.blocks.length - 1;
  const here = p.blocks[at];
  if (inCols(here)) {                      // inside a stretch: all of it changes
    let a = at, z = at;
    while (inCols(p.blocks[a - 1])) a--;
    while (inCols(p.blocks[z + 1])) z++;
    edit(x => { for (let i = a; i <= z; i++) x.blocks[i].cols = n > 1 ? n : 1; });   // 1, not 0: see keptLayout
    pendingFocus = { id: here.id, at: 'end' };
    return drawBlocks();
  }
  if (n < 2) return;
  if (here && here.type === T.TEXT && !here.text) {
    edit(x => { x.blocks[at].cols = n; });
    pendingFocus = { id: here.id, at: 'end' };
    return drawBlocks();
  }
  insertAt(at + 1, block(T.TEXT, { cols: n }));
}

function drawBlocks() {
  const wrap = edRoot?.querySelector('.d-blocks');
  const p = current();
  if (!wrap || !p) return;
  ranging = false;
  wrap.classList.remove('ranging');
  wrap.innerHTML = p.blocks.length ? p.blocks.map((b, i) => blockHtml(b, i, p.blocks)).join('')
    : `<div class="d-hint">Start typing below the title, or pick a block from ADD. Shortcuts: <b>#</b> heading, <b>-</b> list, <b>1.</b> numbered, <b>[]</b> to-do, <b>&gt;</b> quote, <b>/</b> for every block.</div>`;
  wrap.toggleAttribute('data-cols', p.blocks.some(inCols));
  wrap.querySelectorAll('.blk').forEach(wireBlock);
  groupPhotos(wrap);
  if (!p.blocks.length) wrap.querySelector('.d-hint').onclick = () => insertAt(0, block(T.TEXT));
  picked = picked.filter(id => p.blocks.some(b => b.id === id));
  paintPicked();
  renderToc();
  if (pendingFocus) { const f = pendingFocus; pendingFocus = null; focusBlock(f.id, f.at); }
  paintPresence();
}

/**
 * Photos one after another make one set: side by side in a row (each as wide as its shape asks) or
 * as small squares in a grid. Still separate image blocks underneath - the phone keeps reading them
 * as it always did; the look of a set is this laptop's (prefs.galleryLook, keyed by its first photo).
 */
function groupPhotos(wrap) {
  let run = [];
  const flush = () => {
    if (run.length >= 2) {
      const key = run[0].dataset.id, n = run.length;
      const look = getState().prefs.galleryLook?.[key] || (n <= 3 ? 'row' : 'grid');
      const g = document.createElement('div');
      g.className = `bgal ${look}`;
      g.style.setProperty('--cols', n === 4 ? 2 : Math.min(3, n));
      run[0].before(g);
      run.forEach((node, i) => { node.style.setProperty('--i', i); g.appendChild(node); });
      const btn = document.createElement('button');
      btn.className = 'bgal-look press';
      const label = () => { const row = g.classList.contains('row'); btn.innerHTML = row ? '<i class="gl-grid"></i>Squares' : '<i class="gl-row"></i>In a row'; btn.title = row ? 'Show the set as small squares' : 'Show the set side by side'; };
      label();
      btn.onclick = () => {
        // FLIP: every photo glides from where it stood to its new place.
        const tiles = [...g.querySelectorAll('.blk')], before = tiles.map(t => t.getBoundingClientRect());
        const next = g.classList.contains('row') ? 'grid' : 'row';
        g.classList.remove('row', 'grid'); g.classList.add(next);
        tiles.forEach((t, i) => {
          const a = before[i], b = t.getBoundingClientRect();
          t.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})` }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.22,1,.36,1)' });
        });
        update(x => { x.prefs.galleryLook = { ...(x.prefs.galleryLook || {}), [key]: next }; }, { silent: true });
        label();
        play('swish');
      };
      g.appendChild(btn);
      // In a row each photo is as wide as its own shape, so none is cut.
      g.querySelectorAll('img').forEach(img => {
        const fit = () => { if (img.naturalWidth) img.closest('.blk').style.setProperty('--ar', (img.naturalWidth / img.naturalHeight).toFixed(3)); };
        if (img.complete) fit(); else img.addEventListener('load', fit, { once: true });
      });
    }
    run = [];
  };
  for (const node of [...wrap.children]) {
    if (node.classList.contains('blk') && node.dataset.type === T.IMAGE && node.querySelector('img[data-zoom]')) run.push(node); else flush();
  }
  flush();
}

/** A photo opens big; inside a set, the arrows walk the set. */
function zoomPhoto(img) {
  const set = img.closest('.bgal');
  const imgs = set ? [...set.querySelectorAll('img[data-zoom]')] : [img];
  openViewer(imgs.map(x => ({ uri: x.getAttribute('src'), mime: 'image/jpeg' })), imgs.indexOf(img));
}

const colorStyle = b => b.colorHex ? ` style="color:${esc(b.colorHex)}"` : '';
/** Text with every [[Page name]] of an existing page drawn as a link IN the sentence (its brackets stay in the text, folded away). */
function linkPiece(s) {
  if (!s.includes('[[')) return esc(s);
  const all = getState().ideas;
  let out = '', last = 0;
  for (const m of s.matchAll(MENTION)) {
    const to = all.find(x => x.id !== openId && (x.title || '').trim().toLowerCase() === m[1].trim().toLowerCase());
    if (!to) continue;
    out += esc(s.slice(last, m.index)) + `<span class="wl-b">[[</span><span class="wl" data-to="${to.id}">${esc(m[1])}</span><span class="wl-b">]]</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(s.slice(last));
}
/** The line's words, the coloured or bold ones in spans (block.runs). */
function runsHtml(b) {
  const text = b.text || '', runs = (b.runs || []).filter(r => r.e > r.s && r.s < text.length).sort((x, y) => x.s - y.s);
  if (!runs.length) return linkPiece(text);
  // a colour on part of a [[Name]] takes the whole of it: split in two, it would stop being a link
  const marks = [...text.matchAll(MENTION)].map(m => [m.index, m.index + m[0].length]);
  runs.forEach((r, i) => {
    for (const [a, z] of marks) {
      if (r.s > a && r.s < z) r = { ...r, s: a };
      if (r.e > a && r.e < z) r = { ...r, e: z };
    }
    runs[i] = r;
  });
  let out = '', at = 0;
  for (const r of runs) {
    if (r.s < at) continue;
    out += linkPiece(text.slice(at, r.s)) + `<span${r.c ? ` data-c="${esc(r.c)}"` : ''}${r.b ? ' data-b="1"' : ''}${r.i ? ' data-i="1"' : ''} style="${r.c ? `color:${esc(r.c)};` : ''}${r.b ? 'font-weight:700;' : ''}${r.i ? 'font-style:italic;' : ''}">${linkPiece(text.slice(r.s, r.e))}</span>`;
    at = Math.min(text.length, r.e);
  }
  return out + linkPiece(text.slice(at));
}

/** The page called [name]: the one that already has that title, or a new one living inside this page (kept in the parent by a hidden block, so it leaves the overview). */
function pageNamed(name) {
  const all = getState().ideas, low = name.trim().toLowerCase();
  let to = all.find(x => x.id !== openId && (x.title || '').trim().toLowerCase() === low);
  if (!to) {
    if (all.length >= FREE.ideaPages && !requirePro(`Free keeps ${FREE.ideaPages} idea pages.`)) return null;
    to = newPage({ title: name.trim(), parentId: openId, blocks: [block(T.TEXT)] });
    const made = to;
    update(x => { x.ideas.push(made); }, { silent: true });
  }
  if (to.parentId === openId && !(current()?.blocks || []).some(b => b.type === T.PAGE && b.url === to.id)) {
    const id = to.id;
    edit(p => { p.blocks.push(block(T.PAGE, { url: id, text: to.title, inline: true })); });
  }
  return to;
}
/** Words picked in ONE line become a page named by them, and stay in the sentence as its link. */
function pageFromSel() {
  const ends = selEnds();
  if (!ends) return;
  if (ends.a.id !== ends.b.id) { lockLines(false); getSelection().removeAllRanges(); return linesToPage(ends.ids); }
  const { id } = ends.a;
  let s = Math.min(ends.a.off, ends.b.off), e = Math.max(ends.a.off, ends.b.off);
  const b = current()?.blocks.find(x => x.id === id);
  while (e > s && /\s/.test(b?.text?.[e - 1] || '')) e--;
  while (s < e && /\s/.test(b?.text?.[s] || '')) s++;
  const name = (b?.text || '').slice(s, e).replace(/\[\[|\]\]/g, '').trim();
  if (!b || !name) return;
  if (!pageNamed(name)) return;
  edit(p => {
    const x = p.blocks.find(k => k.id === id); if (!x) return;
    x.text = x.text.slice(0, s) + `[[${name}]]` + x.text.slice(e);
    const grow = name.length + 4 - (e - s);
    const was = (x.runs || []).find(r => r.s < e && r.e > s && r.c) || (x.runs || []).find(r => r.s < e && r.e > s);
    x.runs = (x.runs || []).filter(r => r.e <= s || r.s >= e).map(r => r.s >= e ? { ...r, s: r.s + grow, e: r.e + grow } : r);
    if (was) x.runs.push({ ...was, s, e: s + name.length + 4 });   // the page keeps the words' colour
    if (!x.runs.length) delete x.runs;
  });
  getSelection().removeAllRanges();
  pendingFocus = { id, at: s + name.length + 4 };
  drawBlocks(); renderLinks(); play('pop');
  requestAnimationFrame(() => edRoot?.querySelectorAll(`.blk[data-id="${id}"] .wl`).forEach(w => { if (w.textContent === name) w.classList.add('wl-new'); }));
}
/** Whole lines become a page inside this one, named by the first of them; its link stays in their place (the phone's "To page"). */
function linesToPage(ids) {
  const lines = current().blocks.filter(b => ids.includes(b.id) && b.type !== T.PAGE);
  const first = lines.find(b => (b.text || '').trim());
  if (!first) return toast('Pick at least one line with words');
  const name = first.text.replace(/\[\[|\]\]/g, '').trim().slice(0, 60);
  const to = pageNamed(name);
  if (!to) return;
  const moved = new Set(lines.map(b => b.id));
  const rest = JSON.parse(JSON.stringify(lines.filter(b => b !== first)));
  update(st => { const t = st.ideas.find(x => x.id === to.id); t.blocks = [...t.blocks.filter(b => b.type !== T.TEXT || (b.text || '').trim()), ...rest]; t.updatedAt = Date.now(); }, { silent: true });
  edit(p => {
    const at = p.blocks.findIndex(b => b.id === lines[0].id);
    const was = (first.runs || []).find(r => r.c) || first.runs?.[0];
    p.blocks.splice(at, 0, block(T.TEXT, { text: `[[${name}]]`, colorHex: first.colorHex || null, ...(was ? { runs: [{ ...was, s: 0, e: name.length + 4 }] } : {}) }));
    p.blocks = p.blocks.filter(b => !moved.has(b.id));
  });
  picked = [];
  drawBlocks(); renderLinks(); play('pop');
  toast(`Page created: ${name}`);
}
/** A page was renamed: every [[old name]] in the other pages follows it. */
function renameMentions(oldT, newT) {
  const o = (oldT || '').trim().toLowerCase(), n = (newT || '').trim();
  if (!o || !n || o === n.toLowerCase()) return;
  update(st => {
    for (const p of st.ideas) for (const b of p.blocks || []) {
      if (!b.text || !b.text.includes('[[')) continue;
      let out = '', last = 0, shift = 0;
      const marks = [];
      for (const m of b.text.matchAll(MENTION)) {
        if (m[1].trim().toLowerCase() !== o) continue;
        out += b.text.slice(last, m.index) + `[[${n}]]`; last = m.index + m[0].length;
        marks.push([m.index + m[0].length, n.length - m[1].length]);
      }
      if (!marks.length) continue;
      b.runs = (b.runs || []).map(r => { let d = 0; for (const [at, g] of marks) if (r.s >= at) d += g; return d ? { ...r, s: r.s + d, e: r.e + d } : r; });
      b.text = out + b.text.slice(last);
    }
  }, { silent: true });
}
/** The runs as the line shows them now - read back after every keystroke, so they move with the typing. */
function runsOf(be) {
  const runs = [];
  let at = 0;
  for (const n of be.childNodes) {
    const len = n.textContent.length;
    if (n.nodeType === 1 && (n.dataset.c || n.dataset.b || n.dataset.i) && len) runs.push({ s: at, e: at + len, c: n.dataset.c || null, ...(n.dataset.b ? { b: 1 } : {}), ...(n.dataset.i ? { i: 1 } : {}) });
    at += len;
  }
  return runs;
}
// ---------- bold / italic ----------
/** Where character n of a line is in its DOM, for putting a selection back. */
function pointAt(be, n) {
  const walker = document.createTreeWalker(be, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode(), last = null;
  while (node) { if (n <= node.nodeValue.length) return [node, n]; n -= node.nodeValue.length; last = node; node = walker.nextNode(); }
  return last ? [last, last.nodeValue.length] : [be, 0];
}
function selectedSpan(be) {
  const sel = getSelection();
  if (!sel.rangeCount || !be.contains(sel.anchorNode) || !be.contains(sel.focusNode)) return null;
  const r = sel.getRangeAt(0), pre = document.createRange();
  pre.selectNodeContents(be); pre.setEnd(r.startContainer, r.startOffset);
  const s = pre.toString().length, e = s + r.toString().length;
  return e > s ? [s, e] : null;
}
// ---------- selecting words across lines, and dressing them ----------
// Every line is its own editable box, and a browser never draws one selection over two editing
// boxes. So the moment a drag leaves its line, the lines stop being editable (plain text for a
// while) and the selection runs over them like over any page - word by word, letter by letter,
// as in Notion. Typing, Backspace, Ctrl+X and the little bar then act on that stretch of words;
// a click anywhere makes the lines editable again.
let ranging = false;
function lockLines(on) {
  ranging = on;
  edRoot?.querySelectorAll('.d-blocks .be').forEach(be => { be.contentEditable = on ? 'false' : 'plaintext-only'; });
  edRoot?.querySelector('.d-blocks')?.classList.toggle('ranging', on);
}
/** A text position inside a line: { id, off } - or null when the point is not in a line's words. */
function lineSpot(node, off) {
  const be = (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('.d-blocks .be');
  if (!be) return null;
  return { id: be.closest('.blk').dataset.id, off: offsetIn(be, node, off), be };
}
/** Where the pointer is, as a text position in the nearest line (held inside that line). */
function spotAtPoint(x, y) {
  const near = blockAtY(y), be = near?.querySelector('.be');
  if (!be) return null;
  const r = be.getBoundingClientRect();
  if (y < r.top) return { id: near.dataset.id, off: 0, be };
  if (y > r.bottom) return { id: near.dataset.id, off: be.textContent.length, be };
  const pos = document.caretRangeFromPoint(Math.max(r.left + 1, Math.min(r.right - 1, x)), y);
  return (pos && lineSpot(pos.startContainer, pos.startOffset)) || { id: near.dataset.id, off: x < r.left ? 0 : be.textContent.length, be };
}
const orderOf = id => current().blocks.findIndex(b => b.id === id);
/** The selection as two text positions in page order, plus every line it touches; null when nothing is selected. */
function selEnds() {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed || !edRoot) return null;
  const r = sel.getRangeAt(0);
  let a = lineSpot(r.startContainer, r.startOffset), b = lineSpot(r.endContainer, r.endOffset);
  const lines = [...edRoot.querySelectorAll('.d-blocks .be')].filter(be => r.intersectsNode(be));
  if (!lines.length) return null;
  if (!a) a = { id: lines[0].closest('.blk').dataset.id, off: 0, be: lines[0] };
  if (!b) { const l = lines[lines.length - 1]; b = { id: l.closest('.blk').dataset.id, off: l.textContent.length, be: l }; }
  if (a.id === b.id && a.off === b.off) return null;
  return { a, b, ids: lines.map(be => be.closest('.blk').dataset.id) };
}
/** Every line's share of the selection: [{ id, s, e }]. */
function selSpans(ends) {
  return ends.ids.map(id => {
    const b = current().blocks.find(x => x.id === id), len = (b?.text || '').length;
    return { id, s: id === ends.a.id ? ends.a.off : 0, e: id === ends.b.id ? ends.b.off : len };
  }).filter(sp => sp.e > sp.s);
}
function select(a, b) {
  const ba = edRoot?.querySelector(`.blk[data-id="${a.id}"] .be`), bb = edRoot?.querySelector(`.blk[data-id="${b.id}"] .be`);
  if (!ba || !bb) return;
  if (a.id !== b.id) lockLines(true);
  else if (!ranging) ba.focus();
  getSelection().setBaseAndExtent(...pointAt(ba, a.off), ...pointAt(bb, b.off));
}
/** A line's letters, each with its colour / bold / italic, and back to runs. */
function charsOf(b) {
  const text = b.text || '', chars = Array.from({ length: text.length }, () => ({}));
  for (const r of b.runs || []) for (let k = r.s; k < Math.min(r.e, text.length); k++) Object.assign(chars[k], { c: r.c || null, b: !!r.b, i: !!r.i });
  return chars;
}
function runsFrom(chars) {
  const runs = [];
  chars.forEach((c, k) => {
    if (!c.c && !c.b && !c.i) return;
    const last = runs[runs.length - 1];
    if (last && last.e === k && last.c === (c.c || null) && !!last.b === !!c.b && !!last.i === !!c.i) last.e++;
    else runs.push({ s: k, e: k + 1, c: c.c || null, ...(c.b ? { b: 1 } : {}), ...(c.i ? { i: 1 } : {}) });
  });
  return runs;
}
/** Is every selected letter bold ("b") / italic ("i")? */
function markedAll(spans, flag) {
  return spans.length > 0 && spans.every(sp => { const ch = charsOf(current().blocks.find(x => x.id === sp.id) || {}); for (let k = sp.s; k < sp.e; k++) if (!ch[k]?.[flag]) return false; return true; });
}
/** Apply to the selected words: bold / italic toggled, a colour (c), or a size (plain lines turn into
 *  H1-H3 / text; a list, to-do, quote or callout keeps its mark and only its words grow - b.size). */
function formatSel(kind, value) {
  const ends = selEnds();
  if (!ends) return false;
  const spans = selSpans(ends);
  if (kind === 'size') {
    edit(p => p.blocks.forEach(b => {
      if (!ends.ids.includes(b.id) || !TEXTUAL.includes(b.type)) return;
      if (b.type !== T.TEXT && b.type !== T.HEADING) { if (value) b.size = value; else delete b.size; return; }
      delete b.size;
      if (value) { b.type = T.HEADING; b.headingLevel = value; } else if (b.type === T.HEADING) b.type = T.TEXT;
    }));
  } else {
    const to = kind === 'c' ? (value || null) : !markedAll(spans, kind);
    edit(p => spans.forEach(sp => {
      const b = p.blocks.find(x => x.id === sp.id); if (!b) return;
      const ch = charsOf(b);
      for (let k = sp.s; k < sp.e; k++) ch[k][kind] = to;
      const runs = runsFrom(ch);
      if (runs.length) b.runs = runs; else delete b.runs;
    }));
  }
  drawBlocks();
  select(ends.a, ends.b);
  placeFormatBar();
  play('tap');
  return true;
}
/** Take the selected words out (and put `insert` in their place); lines in between go. */
function cutSel(insert = '') {
  const ends = selEnds();
  if (!ends) return false;
  const { a, b } = ends, before = JSON.parse(JSON.stringify(current().blocks));
  const many = a.id !== b.id;
  edit(p => {
    const i = p.blocks.findIndex(x => x.id === a.id), j = p.blocks.findIndex(x => x.id === b.id);
    const A = p.blocks[i], B = p.blocks[j], at = a.off + insert.length;
    const runs = [...sliceRuns(A.runs, 0, a.off), ...shiftRuns(sliceRuns(B.runs, b.off), at)];
    A.text = (A.text || '').slice(0, a.off) + insert + (B.text || '').slice(b.off);
    if (runs.length) A.runs = runs; else delete A.runs;
    if (j > i) p.blocks.splice(i + 1, j - i);
  });
  lockLines(false);
  pendingFocus = { id: a.id, at: a.off + insert.length };
  drawBlocks();
  if (many) toastAction('Deleted · Undo', () => { edit(x => { x.blocks = before; }); drawBlocks(); });
  return true;
}

/** The small bar over selected words: bold, italic, the size of the lines, a colour. */
const SIZES = [[1, 'H1'], [2, 'H2'], [3, 'H3'], [0, 'Text']];
const INKS = [null, '#FF6B6B', '#FFA94D', '#FFD43B', '#69DB7C', '#4DABF7', '#9775FA', '#F783AC'];
function placeFormatBar() {
  let bar = document.querySelector('.fmt-pop');
  const ends = selEnds();
  if (!ends) { bar?.classList.remove('on'); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'fmt-pop';
    bar.innerHTML = '<button data-f="b" title="Bold (Ctrl+B)"><b>B</b></button><button data-f="i" title="Italic (Ctrl+I)"><i>I</i></button><button class="fmt-page" data-page title="Make a page of these words or lines"><svg viewBox="0 0 24 24"><path d="M9 15l6-6M10.5 6.5l1.2-1.2a3.5 3.5 0 0 1 5 5l-1.2 1.2M13.5 17.5l-1.2 1.2a3.5 3.5 0 0 1-5-5l1.2-1.2"/></svg><span>Page</span></button><span class="fmt-gap"></span>'
      + SIZES.map(([n, l]) => `<button data-size="${n}" title="${n ? `Heading ${n}` : 'Normal text'}">${l}</button>`).join('')
      + '<span class="fmt-gap"></span>' + INKS.map(c => `<button class="fmt-ink" data-ink="${c || ''}" title="${c ? 'Colour' : 'No colour'}"><i style="${c ? `background:${c}` : ''}"></i></button>`).join('');
    bar.onmousedown = e => e.preventDefault();   // keep the selection
    bar.onpointerdown = e => e.stopPropagation();
    bar.onclick = e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.f) formatSel(t.dataset.f);
      else if (t.dataset.page !== undefined) pageFromSel();
      else if (t.dataset.size !== undefined) formatSel('size', +t.dataset.size);
      else if (t.dataset.ink !== undefined) formatSel('c', t.dataset.ink);
    };
    document.body.appendChild(bar);
  }
  const spans = selSpans(ends), blocks = current().blocks.filter(b => ends.ids.includes(b.id));
  bar.querySelector('[data-f="b"]').classList.toggle('on', markedAll(spans, 'b'));
  bar.querySelector('[data-f="i"]').classList.toggle('on', markedAll(spans, 'i'));
  bar.querySelectorAll('[data-size]').forEach(x => { const n = +x.dataset.size; x.classList.toggle('on', blocks.every(b => n ? (b.type === T.HEADING ? (b.headingLevel || 1) === n : b.size === n) : b.type !== T.HEADING && !b.size)); });
  const rect = getSelection().getRangeAt(0).getBoundingClientRect();
  const half = bar.offsetWidth / 2 + 8;
  bar.style.left = `${Math.round(Math.max(half, Math.min(innerWidth - half, rect.left + rect.width / 2)))}px`;
  bar.style.top = `${Math.round(Math.max(90, rect.top))}px`;
  bar.classList.add('on');
}
document.addEventListener('selectionchange', () => { if (edRoot) placeFormatBar(); else document.querySelector('.fmt-pop')?.classList.remove('on'); });

// Keys while words over several lines are selected (the lines are plain text then).
document.addEventListener('keydown', e => {
  if (!edRoot || !ranging || document.getElementById('sheet-layer')?.classList.contains('on')) return;
  const k = e.key, mod = e.ctrlKey || e.metaKey, low = k.toLowerCase();
  if (mod && (low === 'c')) return;                                // the browser copies the words as they are
  if (mod && low === 'x') { document.execCommand('copy'); cutSel(); }
  else if (mod && (low === 'b' || low === 'i')) formatSel(low);
  else if (mod && low === 'a') { const bs = [...edRoot.querySelectorAll('.d-blocks .be')]; if (bs.length) { const l = bs[bs.length - 1]; select({ id: bs[0].closest('.blk').dataset.id, off: 0 }, { id: l.closest('.blk').dataset.id, off: l.textContent.length }); } }
  else if (k === 'Backspace' || k === 'Delete') cutSel();
  else if (k === 'Enter') cutSel();
  else if (k.length === 1 && !mod && !e.altKey) cutSel(k);
  else if (e.shiftKey && (k === 'ArrowUp' || k === 'ArrowDown')) {
    const sel = getSelection(), from = lineSpot(sel.anchorNode, sel.anchorOffset), at = lineSpot(sel.focusNode, sel.focusOffset);
    const lines = [...edRoot.querySelectorAll('.d-blocks .be')], next = at && lines[lines.indexOf(at.be) + (k === 'ArrowUp' ? -1 : 1)];
    if (from && next) select(from, { id: next.closest('.blk').dataset.id, off: k === 'ArrowUp' ? 0 : next.textContent.length });
  }
  else if (k === 'Escape' || k.startsWith('Arrow')) {
    const ends = selEnds(); lockLines(false);
    if (ends) { const at = k === 'ArrowLeft' || k === 'ArrowUp' ? ends.a : ends.b; focusBlock(at.id, at.off); }
  } else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
document.addEventListener('paste', e => {
  if (!edRoot || !ranging) return;
  e.preventDefault();
  cutSel((e.clipboardData?.getData('text/plain') || '').replace(/\r?\n/g, ' '));
});

const alignStyle = b => (b.align === 'center' || b.align === 'right' ? `text-align:${b.align};` : '');
const editable = (b, ph = '') => `<div class="be" contenteditable="plaintext-only" spellcheck="true" data-ph="${esc(ph)}" style="${alignStyle(b)}${b.colorHex ? `color:${esc(b.colorHex)}` : ''}">${runsHtml(b)}</div>`;

function blockHtml(b, i, all) {
  // a page that lives inside this one is held by a hidden block; its link is the name written in the text
  if (b.type === T.PAGE && b.inline) return `<div class="blk" hidden data-id="${b.id}" data-type="page"></div>`;
  let inner;
  switch (b.type) {
    case T.HEADING: inner = `<div class="bh h${Math.min(3, Math.max(1, b.headingLevel || 1))}">${editable(b, `Heading ${b.headingLevel || 1}`)}</div>`; break;
    case T.TODO: inner = `<div class="bt ${b.checked ? 'done' : ''}"><button class="bt-box" data-check aria-label="Done"></button>${editable(b, 'To-do')}</div>`; break;
    case T.BULLET: inner = `<div class="bl"><span class="bl-mark">•</span>${editable(b, 'List')}</div>`; break;
    case T.NUMBERED: inner = `<div class="bl"><span class="bl-mark num">${ordinal(all, i)}.</span>${editable(b, 'List')}</div>`; break;
    case T.QUOTE: inner = `<div class="bq">${editable(b, 'Quote')}</div>`; break;
    case T.CALLOUT: inner = `<div class="bc"><span class="bc-mark">!</span>${editable(b, 'Something to keep in view')}</div>`; break;
    case T.DIVIDER: inner = `<div class="bd"><hr></div>`; break;
    case T.COUNTER: inner = `<div class="bn bcount"><div class="bn-head"><span class="bn-kicker">Count</span>${editable(b, 'What you count')}</div>
        <div class="bn-ctl"><button class="bn-step" data-n="-1" aria-label="Less">−</button><b class="bn-num" title="Click to type: 110 sets it, +110 adds, -5 takes away">${b.number | 0}</b><button class="bn-step plus" data-n="1" aria-label="More">+</button></div></div>`; break;
    case T.TARGET: {
      const pct = b.target ? Math.min(100, (b.number / b.target) * 100) : 0;
      inner = `<div class="bn tgt${pct >= 100 ? ' done' : ''}" style="--pct:${pct}"><div class="bn-head"><span class="bn-kicker">Target · <b class="bn-pct">${pct >= 100 ? 'Done' : Math.round(pct) + '%'}</b></span>${editable(b, 'Your goal')}</div>
        <div class="bn-ctl"><button class="bn-step" data-n="-1" aria-label="Less">−</button><b class="bn-num" title="Click to type: 110 sets it, +110 adds, -5 takes away">${b.number | 0}</b><span class="bn-of">of</span><input class="bn-goal" type="number" min="0" value="${b.target || ''}" placeholder="goal" title="The goal - type a number"><button class="bn-step plus" data-n="1" aria-label="More">+</button></div>
        <div class="bn-bar"><i></i></div></div>`; break;
    }
    case T.DATE: {
      // A small calendar leaf (month, day, weekday), the name, the whole date in words and how far away
      // it is. The day is picked from the app's own month grid - the system's date field spoke in the
      // Windows language ("dd.mm.rrrr") and looked like a form.
      const has = !!b.dateMillis, d = has ? new Date(b.dateMillis) : null;
      const rel = has ? dateLabel(b).split(' · ')[1] || '' : '';
      inner = `<div class="bdate${has ? '' : ' empty'}">
        <button class="bdate-leaf press" data-pickdate title="Pick the day">${has ? `<small>${MON3[d.getMonth()]}</small><b>${d.getDate()}</b><em>${DOW3[d.getDay()]}</em>` : '<b>+</b>'}</button>
        <div class="bdate-main">${editable(b, 'Name this day')}<button class="bdate-full" data-pickdate>${has ? `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}` : 'Pick a date'}</button></div>
        ${rel ? `<span class="bdate-rel${/ago/.test(rel) ? ' past' : /today/i.test(rel) ? ' now' : ''}">${esc(rel)}</span>` : ''}</div>`;
      break;
    }
    case T.LINK: {
      const host = hostOf(b.url);
      inner = `<div class="blnk${b.url ? '' : ' empty'}"><span class="blnk-ic">${host ? `<img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64" alt="">` : ICON.link}</span>
        <div class="blnk-main">${editable(b, 'Link name')}<button class="blnk-sub" data-url title="Change the address">${esc(shortUrl(b.url) || 'Add address')}</button></div>
        ${b.url ? `<button class="blnk-go press" data-openurl title="Open ${esc(host)}" aria-label="Open">${ARROW}</button>` : ''}</div>`;
      break;
    }
    case T.PLACE: {
      const where = placeQuery(b);
      inner = `<div class="bplace${where ? '' : ' empty'}"><div class="blnk"><span class="blnk-ic pin">${PIN}</span>
        <div class="blnk-main">${editable(b, 'Place')}<button class="blnk-sub" data-findplace title="Search the map">${esc(b.description || (where ? 'Find it on the map' : 'Search a place'))}</button></div>
        ${where ? `<button class="blnk-go press" data-maps title="Open in Google Maps" aria-label="Open in Google Maps">${ARROW}</button>` : ''}</div>
        ${where ? `<div class="bplace-map${darkInk() ? ' dark' : ''}"><iframe src="${esc(mapEmbed(where))}" loading="lazy" referrerpolicy="no-referrer" tabindex="-1" title="Map"></iframe></div>` : ''}</div>`;
      break;
    }
    case T.IMAGE: inner = !b.mediaUri ? `<div class="bmedia empty">${b.cloudFile ? 'Loading the photo…' : 'No picture'}</div>` : phoneOnly(b.mediaUri)
      ? `<div class="bmedia phone"><span class="dot"></span>Photo on your phone</div>`
      : `<div class="bmedia bimg"><img src="${esc(b.mediaUri)}" alt="" data-zoom></div>`; break;
    case T.VOICE: {
      // A voice note: round play button, its name (and note) with the length, and the recording's own
      // waveform under it - the bars fill as it plays; click or drag on them to jump.
      const dur = /^\d+:\d\d$/.test(b.description || '') ? b.description : '';
      const note = dur ? '' : (b.description || '');
      inner = phoneOnly(b.mediaUri) || !b.mediaUri
        ? `<div class="bmedia phone"><span class="dot"></span>Voice note on your phone${b.text ? ` · ${esc(b.text)}` : ''}</div>`
        : `<div class="bvoice"><button class="bv-play press" aria-label="Play"><i></i></button>
          <div class="bv-body"><div class="bv-top"><span class="bv-title">${esc(b.text || 'Voice note')}</span>${note ? `<span class="bv-note">${esc(note)}</span>` : ''}<span class="bv-dur">${esc(dur)}</span></div>
          <div class="bv-wave">${'<i></i>'.repeat(VOICE_BARS)}</div></div><audio src="${esc(b.mediaUri)}" preload="metadata" crossorigin="anonymous"></audio></div>`;
      break;
    }
    case T.VIDEO: inner = phoneOnly(b.mediaUri) || !b.mediaUri
      ? `<div class="bmedia phone"><span class="dot"></span>Video on your phone${b.text ? ` · ${esc(b.text)}` : ''}</div>`
      : b.videoNote
        // A video note as in the chat: a circle with no player bar (the bar was cut by the circle, and
        // its full-screen button stretched the circle over the screen). Click = play / pause, the ring
        // shows how far it is, the button beside it opens the clip on the whole window.
        ? `<div class="bvnote-wrap"><div class="bvnote${flipOldNote(b.mediaUri) ? ' flip' : ''}"><video src="${esc(b.mediaUri)}" preload="auto" playsinline></video><i class="bvnote-ring"></i><i class="bvnote-play"></i></div><button class="bv-full press" title="Open on the whole window" aria-label="Full window">${FULL}</button></div>`
        : `<div class="bmedia bvideo"><video src="${esc(b.mediaUri)}" controls controlslist="nofullscreen noremoteplayback" disablepictureinpicture preload="metadata"></video><button class="bv-full press" title="Open on the whole window" aria-label="Full window">${FULL}</button></div>`; break;
    case T.PAGE: {
      const to = getState().ideas.find(x => x.id === b.url);
      const inside = to && to.parentId === openId;
      inner = to
        ? `<button class="bpage press" data-go="${to.id}"><i class="bpage-ic${inside ? ' in' : ''}"${inkOf(to)}></i><span>${esc(to.title || 'Untitled')}</span><em>${inside ? 'page inside' : 'link'}</em></button>`
        : `<div class="bpage gone"><i class="bpage-ic"></i><span>${esc(b.text || 'Untitled')}</span><em>deleted</em></div>`;
      break;
    }
    default: inner = `<div class="bp">${editable(b, i === 0 ? 'Write it down before it\'s gone... ( / for blocks )' : '')}</div>`;
  }
  const ind = Math.min(6, b.indent | 0);
  const sz = b.type !== T.HEADING && TEXTUAL.includes(b.type) && [1, 2, 3].includes(b.size) ? ` sized sz${b.size}` : '';
  const col = inCols(b) ? ` data-c="${Math.min(4, b.cols)}"${inCols(all[i - 1]) && all[i - 1].cols === b.cols ? '' : ' data-first'}` : '';
  return `<div class="blk${sz}"${col} data-id="${b.id}" data-type="${esc(b.type)}"${ind ? ` style="margin-left:${ind * 28 - 30}px"` : ''}><button class="blk-menu" title="Click: turn into, colour, delete · Drag: move the line">⋮</button><div class="blk-body">${inner}</div></div>`;
}

const toInput = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const shortUrl = u => (u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 40);
const hostOf = u => { try { return /^https?:/.test(u || '') ? new URL(u).hostname.replace(/^www\./, '') : ''; } catch (_) { return ''; } };
const MON3 = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOW3 = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Full window: four open corners, the usual sign for "make it big".
const FULL = '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>';
const ARROW = '<svg viewBox="0 0 24 24"><path d="M7 17L17 7M9 7h8v8"/></svg>';
const PIN = '<svg viewBox="0 0 24 24"><path d="M12 21s-6.5-6.2-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 14.8 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.3"/></svg>';
// A place is its name plus, once picked from the search, its address; the phone keeps a geo: URI in url.
const placeQuery = b => [(b.text || '').trim(), (b.description || '').trim()].filter(Boolean).join(', ');
const mapEmbed = q => `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=14&output=embed`;
const mapsLink = b => {
  const geo = String(b.url || '').match(/^geo:(-?[\d.]+),(-?[\d.]+)/);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeQuery(b) || (geo ? `${geo[1]},${geo[2]}` : ''))}`;
};
// The map is drawn by Google in its light colours; on a dark page it is turned into a dark one.
const darkInk = () => { const c = getComputedStyle(document.body).backgroundColor.match(/\d+/g); return !c || (+c[0] + +c[1] + +c[2]) / 3 < 128; };

function wireBlock(el) {
  if (el.hidden) return;                    // the hidden block that holds a page written into the text
  const id = el.dataset.id;
  const get = () => current()?.blocks.find(b => b.id === id);
  const setB = (fn, redraw = false) => edit(p => { const b = p.blocks.find(x => x.id === id); if (b) fn(b, p); }, { redraw });
  wireHandle(el.querySelector('.blk-menu'), id);
  const be = el.querySelector('.be');
  if (be) {
    be.oninput = () => {
      const text = be.textContent;
      const b = get();
      // Markdown at the start of a plain line turns it into that block, as on the phone.
      if (b && b.type === T.TEXT) {
        const m = text.match(/^(#{1,3}|[-*•]|1[.)]|\[ ?\]|>|!) /);
        if (m) {
          const k = m[1][0] === '#' ? { type: T.HEADING, headingLevel: m[1].length } : /^[-*•]$/.test(m[1]) ? { type: T.BULLET }
            : /^1/.test(m[1]) ? { type: T.NUMBERED } : m[1][0] === '[' ? { type: T.TODO } : m[1] === '>' ? { type: T.QUOTE } : { type: T.CALLOUT };
          setB(x => { Object.assign(x, k); x.text = text.slice(m[0].length); }, false);
          pendingFocus = { id, at: 'end' };
          return drawBlocks();
        }
        if (text === '/') { be.textContent = ''; setB(x => { x.text = ''; }); return slashMenu(id, be); }
        // [[Name]] alone on a line is a link to that page - made on the spot when there is none.
        const link = text.match(/^\[\[([^\[\]]+)\]\]$/);
        if (link) return linkLine(id, link[1].trim());
      }
      const runs = runsOf(be);
      setB(x => { x.text = text; if (runs.length) x.runs = runs; else delete x.runs; });
      // [[Name]] just closed inside a sentence: that page now exists and the name becomes its link
      if (b && TEXTUAL.includes(b.type)) {
        const sel = getSelection();
        if (sel.rangeCount && be.contains(sel.anchorNode)) {
          const pre = document.createRange(); pre.selectNodeContents(be); pre.setEnd(sel.anchorNode, sel.anchorOffset);
          const caret = pre.toString().length, m = text.slice(0, caret).match(/\[\[([^\[\]]+)\]\]$/);
          if (m && m[1].trim() && pageNamed(m[1])) {
            pendingFocus = { id, at: caret };
            drawBlocks(); renderLinks(); play('pop');
            requestAnimationFrame(() => edRoot?.querySelectorAll(`.blk[data-id="${id}"] .wl`).forEach(w => { if (w.textContent.trim().toLowerCase() === m[1].trim().toLowerCase()) w.classList.add('wl-new'); }));
            return;
          }
        }
      }
      if (b?.type === T.HEADING) tocSoon();
      if (b?.type === T.PLACE) { const hasMaps = !!el.querySelector('[data-maps]'); if (hasMaps !== !!text.trim()) { pendingFocus = { id, at: 'end' }; drawBlocks(); } }
    };
    be.onkeydown = e => onKey(e, id, be);
    // a link written in the sentence opens its page (a click that only places the cursor in other words does not)
    be.addEventListener('click', e => {
      const w = e.target.closest?.('.wl');
      if (w && getSelection().isCollapsed) { play('swish'); openPage(w.dataset.to); }
    });
    // Several lines pasted at once (out of Notion, a document, a web page) come in as real blocks
    // under this line - headings, lists, to-dos, empty lines - not as one long paragraph.
    be.addEventListener('paste', e => {
      // A picture on the clipboard (a screenshot, "Copy image"): an image block under this line.
      const pics = [...(e.clipboardData?.files || [])].filter(f => /^image\/(png|jpeg|webp|gif)$/.test(f.type));
      if (pics.length && window.desktop) {
        e.preventDefault();
        (async () => {
          let at = (current()?.blocks || []).findIndex(x => x.id === id) + 1;
          for (const f of pics) {
            const uri = await window.desktop.saveMedia(new Uint8Array(await f.arrayBuffer()), '.' + (f.type.split('/')[1] === 'jpeg' ? 'jpg' : f.type.split('/')[1]));
            if (uri) insertAt(at++, block(T.IMAGE, { mediaUri: uri }));
          }
          play('pop');
        })();
        return;
      }
      // Whole lines copied here (picked with the mouse or Ctrl+A twice) come back exactly as they were.
      const own = e.clipboardData?.getData(BLOCKS_TYPE);
      if (own) { e.preventDefault(); pasteBlocks(own, id); return; }
      const plain =e.clipboardData?.getData('text/plain') || '', html = e.clipboardData?.getData('text/html') || '';
      const notion = e.clipboardData?.getData(NOTION_TYPE) || '';
      const multi = e.clipboardData?.getData(NOTION_MULTI) || '';
      // one plain line goes in as typed text - unless Notion says it has a colour or a shape
      if (!multi && !html.includes('data-my-page') && !/\n/.test(plain.trim()) && !/"(block_color|h)"|\["h",/.test(notion)) return setTimeout(() => be.oninput(), 0);
      e.preventDefault();
      withNotion(notion, multi).then(n => pasteDoc(plain, html, id, n));
    });
  }
  const check = el.querySelector('[data-check]');
  if (check) check.onclick = () => { setB(x => { x.checked = !x.checked; }); el.querySelector('.bt').classList.toggle('done'); play(get()?.checked ? 'pop' : 'tap'); updateEyebrow(); };
  // Count / Target: the number rolls to its new value and the bar slides - no redraw of the page.
  const paintNumber = dir => {
    const x = get(); if (!x) return;
    const num = el.querySelector('.bn-num');
    num.textContent = x.number | 0;
    num.animate([{ transform: `translateY(${dir * 40}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
    const box = el.querySelector('.tgt');
    if (box) {
      const pct = x.target ? Math.min(100, (x.number / x.target) * 100) : 0;
      const was = box.classList.contains('done');
      box.style.setProperty('--pct', pct);
      box.classList.toggle('done', pct >= 100);
      box.querySelector('.bn-pct').textContent = pct >= 100 ? 'Done' : Math.round(pct) + '%';
      if (pct >= 100 && !was) { box.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.015)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' }); play('shimmer'); }
    }
    updateEyebrow();
  };
  const bump = d => {
    if (d < 0 && !(get()?.number > 0)) return false;
    setB(x => { x.number = Math.max(0, (x.number | 0) + d); });
    paintNumber(d < 0 ? 1 : -1);
    return true;
  };
  // Hold + or − and it keeps going, faster and in bigger steps (1, 5, 10, 50) - a hundred is two seconds.
  el.querySelectorAll('[data-n]').forEach(btn => {
    let timer = 0, held = 0;
    const stop = () => { clearTimeout(timer); timer = 0; };
    btn.onpointerdown = e => {
      if (e.button !== 0) return;
      const d = +btn.dataset.n;
      held = 0;
      bump(d); play('tap');
      const again = () => {
        held++;
        const step = held > 40 ? 50 : held > 22 ? 10 : held > 10 ? 5 : 1;
        if (!bump(d * step)) return stop();
        timer = setTimeout(again, held > 10 ? 70 : 110);
      };
      timer = setTimeout(again, 420);
      btn.setPointerCapture(e.pointerId);
    };
    btn.onpointerup = btn.onpointercancel = btn.onlostpointercapture = stop;
    btn.onclick = e => { if (e.detail === 0) { bump(+btn.dataset.n); play('tap'); } };   // keyboard Enter/Space
  });
  // Click the number and type it: "110" sets it, "+110" adds, "-5" takes away.
  const numEl = el.querySelector('.bn-num');
  if (numEl) numEl.onclick = () => {
    const box = document.createElement('input');
    box.className = 'bn-type'; box.dataset.ownEsc = '1'; box.inputMode = 'numeric'; box.value = ''; box.placeholder = String(get()?.number | 0);
    numEl.replaceWith(box); box.focus();
    let done = false;
    const finish = ok => {
      if (done) return; done = true;
      const v = box.value.trim().replace(/\s+/g, '').replace(/^[−–]/, '-'), m = v.match(/^([+-]?)(\d+)$/);
      box.replaceWith(numEl);
      if (!ok || !m) return;
      const was = get()?.number | 0, n = +m[2], next = Math.max(0, m[1] === '+' ? was + n : m[1] === '-' ? was - n : n);
      setB(x => { x.number = next; });
      paintNumber(next >= was ? -1 : 1);
      play('pop');
    };
    box.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') { e.stopPropagation(); finish(false); } };
    box.onblur = () => finish(true);
  };
  const goal = el.querySelector('.bn-goal');
  if (goal) {
    goal.oninput = () => { setB(x => { x.target = Math.max(0, parseInt(goal.value, 10) || 0); }); paintNumber(0); };
    goal.onkeydown = e => { if (e.key === 'Enter') goal.blur(); };
  }
  el.querySelectorAll('[data-pickdate]').forEach(btn => btn.onclick = async () => {
    const now = Date.now();
    const ms = await pickDay({ selected: get()?.dateMillis || now, allowFuture: true, title: get()?.text || 'Pick a date',
      quick: [['Today', now], ['Tomorrow', now + 864e5], ['In a week', now + 7 * 864e5]] });
    if (ms !== null) { setB(x => { x.dateMillis = ms; }, true); play('pop'); }
  });
  const urlBtn = el.querySelector('[data-url]');
  if (urlBtn) urlBtn.onclick = () => askUrl(get()?.url || '').then(url => { if (url !== null) setB(x => { x.url = url || null; if (!x.text && url) x.text = shortUrl(url); }, true); });
  const open = el.querySelector('[data-openurl]');
  if (open) open.onclick = () => openExternal(get()?.url);
  const fav = el.querySelector('.blnk-ic img');
  if (fav) fav.onerror = () => { fav.parentElement.innerHTML = `<b>${esc((hostOf(get()?.url)[0] || '↗').toUpperCase())}</b>`; };
  const maps = el.querySelector('[data-maps]');
  if (maps) maps.onclick = () => openExternal(mapsLink(get() || {}));
  const find = el.querySelector('[data-findplace]');
  if (find) find.onclick = () => placeSheet(get()?.text || '').then(pl => {
    if (!pl) return;
    setB(x => { x.text = pl.name; x.description = pl.address || ''; x.url = pl.geo || null; }, true);
    play('pop');
  });
  // The map follows the name once typing stops (not on every letter).
  if (el.dataset.type === T.PLACE) el.querySelector('.be')?.addEventListener('blur', () => {
    const q = placeQuery(get() || {}), f = el.querySelector('.bplace-map iframe');
    if (f && q && f.src !== mapEmbed(q)) f.src = mapEmbed(q);
  });
  const voice = el.querySelector('.bvoice');
  if (voice) wireVoiceBlock(voice);
  const photo = el.querySelector('img[data-zoom]');
  if (photo) photo.onclick = () => zoomPhoto(photo);
  const note =el.querySelector('.bvnote');
  if (note) wireVideoNote(note, id);
  const full = el.querySelector('.bv-full');
  if (full) full.onclick = () => {
    el.querySelector('video')?.pause();
    note?.classList.remove('playing');
    const x = get();
    openViewer([{ uri: x?.mediaUri, mime: 'video/webm', round: !!x?.videoNote, flip: !!note?.classList.contains('flip') }]);
  };
  const go =el.querySelector('.bpage[data-go]');
  if (go) go.onclick = () => { if (Date.now() - pickedAt > 400) openPage(go.dataset.go); };
}

function updateEyebrow() {
  const p = current();
  const eb = edRoot?.querySelector('.ip-meta');
  if (!p || !eb) return;
  const n = taskCount(p);
  eb.textContent = `${fmtDate(p.createdAt)}${n ? ` · ${doneCount(p)} of ${n} done` : ''}`;
}

function openExternal(url) {
  if (!url) return;
  const u = /^https?:\/\//.test(url) ? url : `https://${url}`;
  if (window.desktop?.openExternal) window.desktop.openExternal(u); else window.open(u);
}

// ---------- the keys inside a block ----------
function caret(be) {
  const sel = getSelection();
  if (!sel.rangeCount || !be.contains(sel.anchorNode)) return 0;
  const r = sel.getRangeAt(0).cloneRange();
  r.selectNodeContents(be);
  r.setEnd(sel.anchorNode, sel.anchorOffset);
  return r.toString().length;
}

function onKey(e, id, be) {
  const p = current();
  const i = p.blocks.findIndex(b => b.id === id);
  const b = p.blocks[i];
  if (e.ctrlKey && e.shiftKey && 'ler'.includes(e.key.toLowerCase()) && e.key.length === 1) {
    e.preventDefault();
    return setAlign(id, { l: null, e: 'center', r: 'right' }[e.key.toLowerCase()], caret(be));
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && ['b', 'i'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    return formatSel(e.key.toLowerCase());
  }
  const arrow = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
  // Ctrl+A: the line first, a second time every word on the page (as in Notion).
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
    const sp = selectedSpan(be);
    if (!be.textContent || (sp && sp[0] === 0 && sp[1] === be.textContent.length)) { e.preventDefault(); const bs = [...edRoot.querySelectorAll('.d-blocks .be')], l = bs[bs.length - 1]; return select({ id: bs[0].closest('.blk').dataset.id, off: 0 }, { id: l.closest('.blk').dataset.id, off: l.textContent.length }); }
    return;
  }
  // Alt+Up/Down (or Ctrl+Shift+Up/Down): the line moves, the caret stays in it.
  if (arrow && ((e.altKey && !e.ctrlKey) || ((e.ctrlKey || e.metaKey) && e.shiftKey))) {
    e.preventDefault();
    const at = caret(be);
    edit(x => { x.blocks[i].text = be.textContent; });
    if (moveLines([id], arrow)) { pendingFocus = { id, at }; drawBlocks(); }
    return;
  }
  // Shift+Up/Down with the selection already at the line's edge: the selection runs on into the next line.
  if (arrow && e.shiftKey && !e.ctrlKey && !e.altKey) {
    const sel = getSelection(), end = sel.rangeCount ? offsetIn(be, sel.focusNode, sel.focusOffset) : -1;
    const lines = [...edRoot.querySelectorAll('.d-blocks .be')], next = lines[lines.indexOf(be) + arrow];
    const from = sel.rangeCount ? lineSpot(sel.anchorNode, sel.anchorOffset) : null;
    if ((arrow < 0 ? end === 0 : end === be.textContent.length) && next && from) {
      e.preventDefault();
      return select(from, { id: next.closest('.blk').dataset.id, off: arrow < 0 ? 0 : next.textContent.length });
    }
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    const at = caret(be), text = be.textContent;
    edit(x => { x.blocks[i].text = text; x.blocks[i].indent = Math.max(0, Math.min(6, (x.blocks[i].indent | 0) + (e.shiftKey ? -1 : 1))); });
    pendingFocus = { id, at };
    return drawBlocks();
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const text = be.textContent;
    const at = caret(be);
    const LIST = [T.TODO, T.BULLET, T.NUMBERED];
    // Enter on an empty list line ends the list (the line becomes plain text).
    if (LIST.includes(b.type) && !text.trim()) {
      edit(x => { x.blocks[i].type = T.TEXT; x.blocks[i].checked = false; x.blocks[i].indent = 0; });
      pendingFocus = { id, at: 'start' };
      return drawBlocks();
    }
    if (b.type === T.TEXT && text.trim() === '---') {
      edit(x => { Object.assign(x.blocks[i], { type: T.DIVIDER, text: '' }); });
      return insertAt(i + 1, block(T.TEXT));
    }
    // Enter on an empty line in columns ends the columns
    if (inCols(b) && !text.trim()) {
      edit(x => { x.blocks[i].cols = 1; });
      pendingFocus = { id, at: 'start' };
      return drawBlocks();
    }
    const nextType = LIST.includes(b.type) ? b.type : T.TEXT;
    const runs = runsOf(be), tail = sliceRuns(runs, at);
    edit(x => { x.blocks[i].text = text.slice(0, at); const head = sliceRuns(runs, 0, at); if (head.length) x.blocks[i].runs = head; else delete x.blocks[i].runs; });
    return insertAt(i + 1, block(nextType, { text: text.slice(at), indent: b.indent | 0, ...(inCols(b) ? { cols: b.cols } : {}), ...(b.align ? { align: b.align } : {}), ...(tail.length ? { runs: tail } : {}) }), 'start');
  }
  if (e.key === 'Backspace' && caret(be) === 0 && !getSelection().toString()) {
    // Backspace at the start: a styled line first becomes plain text, then joins the line above.
    if (b.type !== T.TEXT) {
      e.preventDefault();
      edit(x => { x.blocks[i].type = T.TEXT; x.blocks[i].checked = false; x.blocks[i].headingLevel = 1; });
      pendingFocus = { id, at: 'start' };
      return drawBlocks();
    }
    const prevI = [...p.blocks.slice(0, i)].map((x, k) => [x, k]).reverse().find(([x]) => TEXTUAL.includes(x.type))?.[1];
    if (prevI === undefined) {
      if (!be.textContent && p.blocks.length > 1) { e.preventDefault(); edit(x => { x.blocks.splice(i, 1); }); drawBlocks(); edRoot.querySelector('.d-title').focus(); }
      return;
    }
    e.preventDefault();
    const prev = p.blocks[prevI];
    const join = (prev.text || '').length;
    const joined = [...(prev.runs || []), ...shiftRuns(runsOf(be), join)];
    edit(x => { x.blocks[prevI].text = (prev.text || '') + be.textContent; if (joined.length) x.blocks[prevI].runs = joined; x.blocks.splice(i, 1); });
    pendingFocus = { id: prev.id, at: join };
    return drawBlocks();
  }
  if ((e.key === 'ArrowUp' && caret(be) === 0) || (e.key === 'ArrowDown' && caret(be) === be.textContent.length)) {
    const dir = e.key === 'ArrowUp' ? -1 : 1;
    const els = [...edRoot.querySelectorAll('.d-blocks .be')];
    const k = els.indexOf(be) + dir;
    if (k >= 0 && k < els.length) { e.preventDefault(); placeCaret(els[k], dir < 0 ? 'end' : 'start'); }
    else if (k < 0) { e.preventDefault(); edRoot.querySelector('.d-title').focus(); }
  }
}

function insertAt(i, b, at = 'end') {
  edit(x => { x.blocks.splice(i, 0, b); });
  pendingFocus = TEXTUAL.includes(b.type) || [T.COUNTER, T.TARGET, T.DATE, T.LINK, T.PLACE].includes(b.type) ? { id: b.id, at } : null;
  drawBlocks();
}

function focusBlock(id, at = 'end') {
  const be = edRoot?.querySelector(`.blk[data-id="${id}"] .be`);
  if (be) placeCaret(be, at);
}

function placeCaret(be, at) {
  be.focus();
  const sel = getSelection();
  const r = document.createRange();
  if (!be.firstChild || at === 'start' || at === 0) r.setStart(be, 0);
  else if (at === 'end') { r.selectNodeContents(be); r.collapse(false); }
  else {
    const walker = document.createTreeWalker(be, NodeFilter.SHOW_TEXT);
    let left = at, node = walker.nextNode(), last = null;
    while (node && left > node.nodeValue.length) { left -= node.nodeValue.length; last = node; node = walker.nextNode(); }
    if (node) r.setStart(node, Math.max(0, left)); else if (last) r.setStart(last, last.nodeValue.length); else r.setStart(be, 0);
  }
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
}

/** A line's words to the left, the middle or the right. */
function setAlign(id, align, at = 'end') {
  edit(p => { const b = p.blocks.find(x => x.id === id); if (b) { if (align) b.align = align; else delete b.align; } });
  pendingFocus = { id, at };
  drawBlocks();
}

// ---------- whole lines: pick, move, copy (Notion's block selection) ----------
// Every line is its own editable box, so the browser's selection stops at the line's end. Dragging
// out of a line, Shift+click, Shift+Up/Down at a line's edge or Ctrl+A twice picks WHOLE lines
// instead: they light up and go together - Delete, Ctrl+C / X / V / D, Tab, Alt+Up/Down to move,
// or drag them by the ⋮ handle.
let picked = [];       // ids of the picked lines, in page order
let pickAnchor = null; // where a Shift extension starts from
let caretId = null;    // the line the caret was last in: the add bar puts new blocks there
let pickedAt = 0;      // when a drag-pick or a handle drag ended (its click is not a "write here")
const BLOCKS_TYPE = 'application/x-makeyourself-blocks';

function paintPicked() {
  edRoot?.querySelectorAll('.d-blocks .blk').forEach(el => el.classList.toggle('picked', picked.includes(el.dataset.id)));
  edRoot?.querySelector('.d-blocks')?.classList.toggle('picking', picked.length > 0);
  let go = document.querySelector('.pick-page');
  if (!picked.length || !edRoot) { go?.remove(); return; }
  if (!go) {
    go = document.createElement('button');
    go.className = 'pick-page';
    go.textContent = 'To page';
    go.onpointerdown = e => e.stopPropagation();
    go.onclick = e => { e.stopPropagation(); const ids = picked.slice(); picked = []; paintPicked(); linesToPage(ids); };
    document.body.appendChild(go);
  }
}
function pick(ids) {
  const p = current();
  picked = p ? p.blocks.map(b => b.id).filter(id => ids.includes(id)) : [];
  paintPicked();
  if (picked.length) {
    if (!pickAnchor || !picked.includes(pickAnchor)) pickAnchor = picked[0];
    getSelection().removeAllRanges();
    if (document.activeElement?.closest?.('.d-blocks')) document.activeElement.blur();
  } else pickAnchor = null;
  paintPicked();
}
function pickRange(a, b) {
  const order = current().blocks.map(x => x.id), i = order.indexOf(a), j = order.indexOf(b);
  if (i >= 0 && j >= 0) pick(order.slice(Math.min(i, j), Math.max(i, j) + 1));
}
/** The line nearest to a height on the screen (the one under it, or the closest above / below). */
function blockAtY(y) {
  let best = null, bd = Infinity;
  for (const el of edRoot?.querySelectorAll('.d-blocks .blk') || []) {
    const r = el.getBoundingClientRect(), d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (d < bd) { bd = d; best = el; }
  }
  return best;
}
/** Characters before (node, off) inside a line. */
function offsetIn(be, node, off) {
  if (!node || !be.contains(node)) return -1;
  const r = document.createRange();
  r.selectNodeContents(be); r.setEnd(node, off);
  return r.toString().length;
}
/** The caret where the pointer is, held inside the line's own box. */
function caretAtPoint(be, x, y) {
  const r = be.getBoundingClientRect();
  const pos = document.caretRangeFromPoint(Math.max(r.left + 1, Math.min(r.right - 1, x)), Math.max(r.top + 2, Math.min(r.bottom - 2, y)));
  if (!pos || !be.contains(pos.startContainer)) return placeCaret(be, x < r.left + r.width / 2 ? 'start' : 'end');
  be.focus();
  getSelection().removeAllRanges(); getSelection().addRange(pos);
}
function scrollNear(y) {
  const sc = edRoot?.closest('.screen'); if (!sc) return;
  const r = sc.getBoundingClientRect();
  if (y < r.top + 70) sc.scrollTop -= 14; else if (y > r.bottom - 110) sc.scrollTop += 14;
}

/** A press beside a line's words - right of them, on its bullet, in the gap under it, in the column's
 *  margin at its height - as in Notion: that line's words (the caret goes to the nearest spot), else null.
 *  A list line's words are only as wide as they are, so such a press used to land on nothing editable. */
function besideLine(e, col) {
  const t = e.target;
  if (t.closest('.be, button, input, textarea, select, video, audio, iframe, a, img, canvas, .bmedia')) return null;
  let row = t.closest('.d-blocks .blk');
  if (!row) {
    if (t !== col && !t.closest('.d-blocks')) return null;
    const all = col.querySelectorAll('.d-blocks .blk');
    if (!all.length) return null;
    if (t === col && (e.clientY < all[0].getBoundingClientRect().top || e.clientY > all[all.length - 1].getBoundingClientRect().bottom + 4)) return null;
    row = blockAtY(e.clientY);
  }
  return (row && TEXTUAL.includes(row.dataset.type) && row.querySelector('.be')) || null;
}

/** Press in a line and drag: the words are selected, across lines too. Press and HOLD still for a
 *  moment: the line lifts out of the page and follows the pointer up or down. */
function wirePicking(col) {
  col.addEventListener('focusin', e => { const row = e.target.closest?.('.d-blocks .blk'); if (row) caretId = row.dataset.id; });
  // beside the words: no native focus / selection start on the empty row - the caret is placed below
  col.addEventListener('mousedown', e => { if (e.button === 0 && !e.shiftKey && besideLine(e, col)) e.preventDefault(); });
  col.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.blk-menu, .ip-toc, .fmt-pop')) return;
    const own = e.target.closest('.d-blocks .blk');
    const inside = e.target === col || e.target.closest('.d-blocks');
    if (picked.length) pick([]);
    if (!inside) { if (ranging) lockLines(false); return; }
    // Shift+click: from where the caret (or the selection) starts to here
    if (e.shiftKey) {
      const sel = getSelection(), from = sel.rangeCount ? lineSpot(sel.anchorNode, sel.anchorOffset) : null, to = spotAtPoint(e.clientX, e.clientY);
      if (from && to) { e.preventDefault(); select(from, to); return; }
    }
    if (ranging) lockLines(false);   // the words are editable again before this click places the caret
    // a page block is a button, but holding it still lifts it like any line
    if (e.target.closest('button, input, video, audio, iframe, a') && !e.target.closest('.bpage[data-go]')) return;
    const x0 = e.clientX, y0 = e.clientY;
    // a page block has no words to select: pressing it only ever holds-and-lifts
    const onPage = !!e.target.closest('.bpage[data-go]');
    if (onPage) e.preventDefault();
    const anchor = onPage ? null : spotAtPoint(x0, y0), beside = onPage ? null : besideLine(e, col);
    if (beside) caretAtPoint(beside, x0, y0);
    let across = false, lifted = false;
    const hold = own ? setTimeout(() => {
      lifted = true;
      getSelection().removeAllRanges();
      document.activeElement?.blur?.();
      dragLines([own.dataset.id], y0, own);
    }, 420) : 0;
    const move = ev => {
      if (lifted) return;
      if (!(ev.buttons & 1)) return up();
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 4) clearTimeout(hold);
      const over = blockAtY(ev.clientY);
      if (!across) {
        // from beside the words the browser selects nothing by itself: this line's words are ours too
        if ((own && over === own && !beside) || Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6 || !anchor) return;
        across = true;
      }
      const to = spotAtPoint(ev.clientX, ev.clientY);
      if (to) { ev.preventDefault(); select(anchor, to); }
      scrollNear(ev.clientY);
    };
    const up = () => {
      clearTimeout(hold);
      removeEventListener('pointermove', move, true);
      removeEventListener('pointerup', up, true);
      if (across) pickedAt = Date.now();
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
  });
}

/** Carry lines with the pointer, as the phone does: they lift (a shadow, a little bigger) and
 *  follow it, and the other lines slide out of the way into the gap they will fall into. */
function dragLines(ids, y0, grabbed) {
  const wrap = edRoot.querySelector('.d-blocks');
  const all = [...wrap.querySelectorAll('.blk')];
  const els = all.filter(el => ids.includes(el.dataset.id));
  if (!els.length) return;
  const others = all.filter(el => !ids.includes(el.dataset.id));
  // positions before anything moves, in page coordinates (scroll-proof)
  const sc = edRoot.closest('.screen'), top0 = sc.scrollTop;
  const mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 + top0; };
  const mids = others.map(mid);
  const first = els[0].getBoundingClientRect(), lastEl = els[els.length - 1];
  const after = all[all.indexOf(lastEl) + 1];
  // the room the lifted lines take, gap to the next line included
  const H = (after ? after.getBoundingClientRect().top : lastEl.getBoundingClientRect().bottom) - first.top;
  const k0 = others.findIndex(el => all.indexOf(el) > all.indexOf(els[0]));
  const from = k0 < 0 ? others.length : k0;
  const c0 = first.top + H / 2 + top0;
  document.body.classList.add('blk-dragging');
  getSelection().removeAllRanges();
  els.forEach(el => { el.classList.add('lifted'); el.style.transition = 'none'; el.style.zIndex = '5'; });
  others.forEach(el => { el.style.transition = 'transform .18s cubic-bezier(.2,.8,.2,1)'; });
  wrap.querySelectorAll('.d-dropline').forEach(x => x.remove());
  play('tap');
  let y = y0, ins = from;
  const place = () => {
    const dy = y - y0 + (sc.scrollTop - top0);
    els.forEach(el => { el.style.transform = `translateY(${dy}px) scale(1.03)`; });
    const c = c0 + dy;
    ins = mids.filter(m => m < c).length;
    others.forEach((el, j) => {
      const s = j >= ins && j < from ? H : j >= from && j < ins ? -H : 0;
      el.style.transform = s ? `translateY(${s}px)` : '';
    });
  };
  place();
  const move = ev => { y = ev.clientY; ev.preventDefault(); scrollNear(y); place(); };
  const up = () => {
    removeEventListener('pointermove', move, true);
    removeEventListener('pointerup', up, true);
    const before = others[ins]?.dataset.id || null;
    document.body.classList.remove('blk-dragging');
    all.forEach(el => { el.classList.remove('lifted'); el.style.transform = ''; el.style.transition = ''; el.style.zIndex = ''; });
    pickedAt = Date.now();
    placeLines(ids, before);
    if (grabbed && ids.length === 1) pick([]);
  };
  addEventListener('pointermove', move, true);
  addEventListener('pointerup', up, true);
}

/** The ⋮ beside a line: a click opens its menu, a drag carries it (or every picked line) to a new place. */
function wireHandle(btn, id) {
  btn.onpointerdown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    const y0 = e.clientY;
    const move = ev => {
      if (Math.abs(ev.clientY - y0) < 5) return;
      off();
      const ids = picked.includes(id) ? picked.slice() : [id];
      dragLines(ids, y0, null);
    };
    const up = () => { off(); blockMenu(id, btn); };
    const off = () => { removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
  };
  btn.onclick = e => { if (e.detail === 0) blockMenu(id, btn); };   // keyboard Enter / Space
}

/** Put these lines (in their order) before the line `before`, or at the end of the page. */
function placeLines(ids, before) {
  const was = current().blocks.map(b => b.id).join();
  edit(p => {
    const moving = p.blocks.filter(b => ids.includes(b.id));
    const rest = p.blocks.filter(b => !ids.includes(b.id));
    const j = before ? rest.findIndex(b => b.id === before) : -1;
    rest.splice(j < 0 ? rest.length : j, 0, ...moving);
    p.blocks = rest;
  });
  if (current().blocks.map(b => b.id).join() === was) return;
  play('swish');
  drawBlocks();
  edRoot.querySelector(`.blk[data-id="${ids[0]}"]`)?.scrollIntoView({ block: 'nearest' });
}
/** One step up (-1) or down (1) for these lines; false when they are already at the edge. */
function moveLines(ids, dir) {
  const blocks = current().blocks;
  const idx = blocks.map((b, k) => ids.includes(b.id) ? k : -1).filter(k => k >= 0);
  if (!idx.length) return false;
  if (dir < 0) { if (idx[0] === 0) return false; placeLines(ids, blocks[idx[0] - 1].id); }
  else { const k = idx[idx.length - 1]; if (k === blocks.length - 1) return false; placeLines(ids, blocks[k + 2]?.id || null); }
  return true;
}
function pickedBlocks() { return current().blocks.filter(b => picked.includes(b.id)); }
function copyPicked(data) {
  const blocks = pickedBlocks();
  const titleOf = id => getState().ideas.find(x => x.id === id)?.title || '';
  data.setData('text/plain', renderMarkdown({ title: '', blocks }, titleOf));
  data.setData('text/html', clipHtml('', blocks, current().id, getState().ideas));
  data.setData(BLOCKS_TYPE, JSON.stringify(blocks));
}
function removePicked() {
  const p = current(), gone = pickedBlocks();
  if (!gone.length) return;
  const before = JSON.parse(JSON.stringify(p.blocks));
  edit(x => { x.blocks = x.blocks.filter(b => !picked.includes(b.id)); });
  picked = [];
  drawBlocks();
  play('whoosh_back');
  toastAction(`${gone.length} ${gone.length === 1 ? 'line' : 'lines'} deleted · Undo`, () => { edit(x => { x.blocks = before; }); drawBlocks(); });
}
/** Lines copied from this page (or another) laid in after `afterId` as new lines. */
function pasteBlocks(json, afterId) {
  let list;
  try { list = JSON.parse(json); } catch (_) { return; }
  if (!Array.isArray(list) || !list.length) return;
  const fresh = list.map(b => ({ ...b, id: crypto.randomUUID() }));
  edit(p => {
    const at = afterId ? p.blocks.findIndex(b => b.id === afterId) : p.blocks.length - 1;
    const b = p.blocks[at];
    if (b && b.type === T.TEXT && !(b.text || '').trim()) p.blocks.splice(at, 1, ...fresh); else p.blocks.splice(at + 1, 0, ...fresh);
  });
  picked = fresh.map(b => b.id);
  drawBlocks();
  play('pop');
}

document.addEventListener('keydown', e => {
  if (!edRoot || !picked.length || document.getElementById('sheet-layer')?.classList.contains('on')) return;
  if (e.target.closest?.('input, textarea, [contenteditable]')) return;
  const p = current(), k = e.key, mod = e.ctrlKey || e.metaKey, ids = p.blocks.map(b => b.id);
  const arrow = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
  if (k === 'Escape') pick([]);
  else if (k === 'Backspace' || k === 'Delete') removePicked();
  else if (mod && k.toLowerCase() === 'a') pick(ids);
  else if (mod && (k.toLowerCase() === 'c' || k.toLowerCase() === 'x')) { document.execCommand('copy'); if (k.toLowerCase() === 'x') removePicked(); else toast(`${picked.length} ${picked.length === 1 ? 'line' : 'lines'} copied`); }
  else if (mod && k.toLowerCase() === 'd') {
    const copies = pickedBlocks().map(b => ({ ...JSON.parse(JSON.stringify(b)), id: crypto.randomUUID() }));
    const last = picked[picked.length - 1];
    edit(x => { x.blocks.splice(x.blocks.findIndex(b => b.id === last) + 1, 0, ...copies); });
    picked = copies.map(b => b.id);
    drawBlocks();
  }
  else if (arrow && (e.altKey || (mod && e.shiftKey))) moveLines(picked, arrow);
  else if (arrow && e.shiftKey) {
    // the far end moves, the anchor stays
    const far = picked[0] === pickAnchor ? picked[picked.length - 1] : picked[0];
    const n = ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(far) + arrow))];
    pickRange(pickAnchor || picked[0], n);
  }
  else if (arrow) { const n = ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(arrow < 0 ? picked[0] : picked[picked.length - 1]) + arrow))]; pickAnchor = n; pick([n]); edRoot.querySelector(`.blk[data-id="${n}"]`)?.scrollIntoView({ block: 'nearest' }); }
  else if (k === 'Enter') { const id = picked[0]; pick([]); focusBlock(id, 'end'); }
  else if (k === 'Tab') { edit(x => x.blocks.forEach(b => { if (picked.includes(b.id)) b.indent = Math.max(0, Math.min(6, (b.indent | 0) + (e.shiftKey ? -1 : 1))); })); drawBlocks(); }
  else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
document.addEventListener('copy', e => { if (edRoot && picked.length && !getSelection().toString()) { e.preventDefault(); copyPicked(e.clipboardData); } });
document.addEventListener('paste', e => {
  if (!edRoot || !picked.length || e.target.closest?.('input, textarea, [contenteditable]')) return;
  const own = e.clipboardData?.getData(BLOCKS_TYPE);
  const html = e.clipboardData?.getData('text/html') || '';
  if (own) { e.preventDefault(); pasteBlocks(own, picked[picked.length - 1]); }
  else if (html.includes('data-my-page')) { e.preventDefault(); pasteDoc(e.clipboardData.getData('text/plain'), html, picked[picked.length - 1]); }
});

// ---------- the headings, as lines on the right (Notion's table of contents) ----------
// One short line per heading, longer for a bigger one. Resting the pointer on them shows the
// headings' words; a click scrolls the page to that heading. The line of the part being read is lit.
let tocTimer = 0;
const tocSoon = () => { clearTimeout(tocTimer); tocTimer = setTimeout(renderToc, 300); };
function renderToc() {
  const p = current(), ip = edRoot?.querySelector('.ip');
  if (!ip || !p) return;
  let toc = ip.querySelector('.ip-toc');
  const hs = p.blocks.filter(b => b.type === T.HEADING && (b.text || '').trim());
  if (!hs.length) { toc?.remove(); placeToc(); return; }
  if (!toc) {
    toc = document.createElement('nav');
    toc.className = 'ip-toc';
    toc.onclick = e => { const to = e.target.closest('[data-to]')?.dataset.to; if (to) jumpTo(to); };
    ip.appendChild(toc);
  }
  const lv = b => Math.min(3, Math.max(1, b.headingLevel || 1));
  toc.innerHTML = `<div class="toc-lines">${hs.map(h => `<i class="l${lv(h)}" data-to="${h.id}"></i>`).join('')}</div>
    <div class="toc-list">${hs.map(h => `<button class="l${lv(h)}" data-to="${h.id}">${esc(h.text)}</button>`).join('')}</div>`;
  placeToc();
  markToc();
}
/** The lines sit in the column's own right margin - never over the graph panel - and grow with the page zoom. */
function placeToc() {
  const toc = edRoot?.querySelector('.ip-toc'), col = edRoot?.querySelector('.ip-col');
  col?.classList.toggle('has-toc', !!toc);
  if (!toc || !col) return;
  toc.style.setProperty('--iz', pageZoom());
  toc.style.right = `${Math.round(innerWidth - col.getBoundingClientRect().right + 2)}px`;   // the rail hangs on the graph's left edge
}
addEventListener('resize', () => placeToc());
function jumpTo(id) {
  const el = edRoot?.querySelector(`.blk[data-id="${id}"]`), sc = edRoot?.closest('.screen');
  if (!el || !sc) return;
  sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 90, behavior: 'smooth' });
  el.classList.remove('toc-hit'); void el.offsetWidth; el.classList.add('toc-hit');
  play('tap');
}
/** The lit line is the last heading above the top third of the page in view. Over the last screenful
 *  of scrolling that reading line slides down towards the bottom, so the headings near the end - which
 *  can never climb that high - still light one after another instead of never. */
function markToc() {
  const toc = edRoot?.querySelector('.ip-toc'), sc = edRoot?.closest('.screen');
  if (!toc || !sc) return;
  const r = sc.getBoundingClientRect(), left = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
  const end = sc.scrollHeight > sc.clientHeight + 1 ? Math.max(0, 1 - left / r.height) : 0;
  const line = r.top + r.height / 3 + Math.max(0, r.height * 2 / 3 - 150) * end;
  const ids = [...toc.querySelectorAll('.toc-lines [data-to]')].map(i => i.dataset.to);
  let on = ids[0];
  for (const id of ids) { const el = edRoot.querySelector(`.blk[data-id="${id}"]`); if (el && el.getBoundingClientRect().top <= line) on = id; }
  toc.querySelectorAll('[data-to]').forEach(x => x.classList.toggle('on', x.dataset.to === on));
}

// ---------- adding ----------
function addFromBar(k) {
  const p = current();
  // Where the caret last was: the new block goes right under that line, or fills it if it is empty.
  const at = p.blocks.findIndex(b => b.id === caretId);
  if (at >= 0) {
    const here = p.blocks[at];
    const fill = here.type === T.TEXT && !here.text;
    return addKind(k, fill ? at : at + 1, fill);
  }
  // Filling an empty last line rather than adding one under it, as the phone's insert does.
  const last = p.blocks[p.blocks.length - 1];
  const reuse = last && last.type === T.TEXT && !last.text && TEXTUAL.includes(typeOf(k).type);
  return addKind(k, reuse ? p.blocks.length - 1 : p.blocks.length, reuse);
}

async function addKind(k, index, replace = false) {
  const put = b => {
    if (replace) { edit(x => { x.blocks.splice(index, 1, b); }); pendingFocus = { id: b.id, at: 'end' }; drawBlocks(); }
    else insertAt(index, b);
    play('pop');
  };
  if (k === 'image') {
    // Several at once (Ctrl / Shift in the file window): they stand side by side as one set.
    if (!window.desktop) return toast('Photos work in the installed app');
    const picked = window.desktop.pickMediaMulti ? await window.desktop.pickMediaMulti() : [];
    if (!picked.length) return;
    const add = picked.map(m => block((m.mime || '').startsWith('video/') ? T.VIDEO : T.IMAGE, { mediaUri: m.uri }));
    edit(x => { x.blocks.splice(index, replace ? 1 : 0, ...add); });
    drawBlocks();
    play('pop');
    return;
  }
  if (k === 'place') {
    const pl = await placeSheet('');
    if (pl) put(block(T.PLACE, { text: pl.name, description: pl.address || '', url: pl.geo || null }));
    return;
  }
  if (k === 'dictate') return dictateInto(index, replace);
  if (k === 'web') return webImageSheet(uri => put(block(T.IMAGE, { mediaUri: uri })));
  if (k === 'video') {
    if (!window.desktop) return toast('Video works in the installed app');
    const m = await window.desktop.pickMedia();
    if (m) put(block(m.video ? T.VIDEO : T.IMAGE, { mediaUri: m.uri }));
    return;
  }
  if (k === 'voice') return recordVoice(b => put(b));
  if (k === 'link') {
    const url = await askUrl('');
    if (url) put(block(T.LINK, { url, text: shortUrl(url) }));
    return;
  }
  if (k === 'subpage') {
    if (getState().ideas.length >= FREE.ideaPages && !requirePro(`Free keeps ${FREE.ideaPages} idea pages.`)) return;
    const name = await promptSheet('Page inside this page', { placeholder: 'Its name' });
    if (name === null) return;
    const child = newPage({ title: name.trim(), parentId: openId });
    update(x => { x.ideas.push(child); }, { silent: true });
    put(block(T.PAGE, { url: child.id, text: child.title }));
    return openPage(child.id);
  }
  if (k === 'pagelink') {
    const others = getState().ideas.filter(x => x.id !== openId).sort((a, b) => b.updatedAt - a.updatedAt);
    if (!others.length) return toast('There is no other page to link yet');
    const n = await listSheet('Link to which page?', others.map(x => x.title || 'Untitled'));
    if (n >= 0) { put(block(T.PAGE, { url: others[n].id, text: others[n].title })); renderLinks(); }
    return;
  }
  if (k === 'target') return put(block(T.TARGET, { target: 10 }));
  put(block(typeOf(k).type, typeOf(k)));
}

/** A line that says only [[Name]] becomes the link itself. A name nobody has yet starts that page. */
function linkLine(id, name) {
  let to = getState().ideas.find(x => x.id !== openId && (x.title || '').trim().toLowerCase() === name.toLowerCase());
  if (!to) {
    if (getState().ideas.length >= FREE.ideaPages && !requirePro(`Free keeps ${FREE.ideaPages} idea pages.`)) return;
    to = newPage({ title: name, blocks: [block(T.TEXT)] });
    const made = to;
    update(x => { x.ideas.push(made); }, { silent: true });
  }
  const target = to, after = block(T.TEXT);
  edit(p => { const k = p.blocks.findIndex(b => b.id === id); if (k >= 0) p.blocks.splice(k, 1, block(T.PAGE, { url: target.id, text: target.title }), after); });
  pendingFocus = { id: after.id, at: 'start' };
  drawBlocks();
  renderLinks();
  play('pop');
}

function askUrl(value) {
  return openSheet((el, close) => {
    el.innerHTML = `<h2>Link</h2><input class="field" id="lu" placeholder="https://…" value="${esc(value)}" autofocus>
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
    const ok = () => { const v = el.querySelector('#lu').value.trim(); close(v ? (v.includes('://') ? v : `https://${v}`) : ''); };
    el.querySelector('[data-v="0"]').onclick = () => close(null);
    el.querySelector('[data-v="1"]').onclick = ok;
    el.querySelector('#lu').onkeydown = e => { if (e.key === 'Enter') ok(); };
  }, { width: 520 }).then(v => (v === undefined ? null : v));
}

// ---------- menus ----------
function blockMenu(id, anchor) {
  const p = current();
  const i = p.blocks.findIndex(b => b.id === id);
  const b = p.blocks[i];
  const textual = TEXTUAL.includes(b.type) || [T.COUNTER, T.TARGET, T.DATE, T.LINK, T.PLACE].includes(b.type);
  popMenu(anchor, `
    ${TEXTUAL.includes(b.type) ? `<div class="dp-h">TURN INTO</div><div class="dp-grid">${TURN.map(([k, l]) => `<button data-turn="${k}">${l}</button>`).join('')}</div>` : ''}
    ${textual ? `<div class="dp-h">COLOUR</div><div class="dp-colors">${COLORS.map(c => `<button data-color="${c || ''}" class="${(b.colorHex || null) === c ? 'on' : ''}" style="${c ? `background:${c}` : ''}" title="${c || 'Default'}">${c ? '' : 'A'}</button>`).join('')}<label class="dp-any" title="Any colour"><input type="color" value="${b.colorHex || '#ffffff'}"></label></div>` : ''}
    ${textual ? `<div class="dp-h">ALIGN · Ctrl Shift L / E / R</div><div class="dp-grid wide">${[['', 'Left'], ['center', 'Centre'], ['right', 'Right']].map(([k, l]) => `<button data-al="${k}" class="${(b.align || '') === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
    ${b.type === T.HEADING ? `<div class="dp-h">HEADING SIZE</div><div class="dp-grid wide">${[1, 2, 3].map(n => `<button data-hl="${n}" class="${(b.headingLevel || 1) === n ? 'on' : ''}">Heading ${n}</button>`).join('')}</div>` : ''}
    ${b.type === T.COUNTER || b.type === T.TARGET ? `<div class="dp-h">${b.type === T.COUNTER ? 'COUNTER' : 'TARGET'}</div><button class="dp-row" data-do="value">Set value</button>${b.type === T.TARGET ? '<button class="dp-row" data-do="target">Set target</button>' : ''}<button class="dp-row" data-do="zero">Reset to zero</button>` : ''}
    ${b.type === T.DATE ? `<div class="dp-h">DATE</div><button class="dp-row" data-do="date">Change date</button>${b.dateMillis ? '<button class="dp-row" data-do="nodate">Clear date</button>' : ''}` : ''}
    ${b.type === T.LINK ? '<button class="dp-row" data-do="link">Edit link</button>' : ''}
    ${b.type === T.PLACE ? '<button class="dp-row" data-do="place">Edit place</button>' : ''}
    ${b.type === T.VOICE ? '<button class="dp-row" data-do="voice">Rename or describe</button>' : ''}
    <div class="dp-h">BLOCK</div>
    ${(b.text || '').trim() ? `<button class="dp-row" data-do="topage">${picked.length > 1 && picked.includes(id) ? 'Make a page of the picked lines' : 'Make a page of this line'}</button>` : ''}
    ${(b.text || '').trim() ? '<button class="dp-row" data-do="copy">Copy text</button>' : ''}
    <button class="dp-row" data-do="up" ${i === 0 ? 'disabled' : ''}>Move up</button>
    <button class="dp-row" data-do="down" ${i === p.blocks.length - 1 ? 'disabled' : ''}>Move down</button>
    <button class="dp-row" data-do="below">Add a line below</button>
    <button class="dp-row" data-do="dup">Duplicate</button>
    <button class="dp-row danger" data-do="del">Delete</button>`, (m, close) => {
    m.querySelectorAll('[data-turn]').forEach(x => x.onclick = () => { close(); edit(pp => { Object.assign(pp.blocks[i], typeOf(x.dataset.turn)); if (pp.blocks[i].type !== T.TODO) pp.blocks[i].checked = false; }); pendingFocus = { id, at: 'end' }; drawBlocks(); });
    m.querySelectorAll('[data-color]').forEach(x => x.onclick = () => { close(); edit(pp => { const bb = pp.blocks[i]; bb.colorHex = x.dataset.color || null; if (bb.runs) { bb.runs = bb.runs.filter(r => r.b).map(r => ({ ...r, c: null })); if (!bb.runs.length) delete bb.runs; } }, { redraw: true }); });
    const any = m.querySelector('.dp-any input');
    if (any) any.onchange = () => { close(); edit(pp => { pp.blocks[i].colorHex = any.value.toUpperCase(); }, { redraw: true }); };
    m.querySelectorAll('[data-al]').forEach(x => x.onclick = () => { close(); setAlign(id, x.dataset.al || null); });
    m.querySelectorAll('[data-hl]').forEach(x => x.onclick = () => { close(); edit(pp => { pp.blocks[i].headingLevel = +x.dataset.hl; }, { redraw: true }); });
    m.querySelectorAll('[data-do]').forEach(x => x.onclick = async () => {
      close();
      const d = x.dataset.do;
      const setBlock = (fn) => edit(pp => { const bb = pp.blocks.find(q => q.id === id); if (bb) fn(bb); }, { redraw: true });
      if (d === 'value' || d === 'target') {
        const v = await promptSheet(d === 'value' ? 'Value' : 'Target', { value: String((d === 'value' ? b.number : b.target) || ''), placeholder: d === 'value' ? 'Count' : 'Finish line, e.g. 100', type: 'number' });
        const n = parseInt(v, 10);
        if (v !== null && !isNaN(n)) setBlock(bb => { bb[d === 'value' ? 'number' : 'target'] = Math.max(0, n); });
      }
      if (d === 'zero') setBlock(bb => { bb.number = 0; });
      if (d === 'nodate') setBlock(bb => { bb.dateMillis = null; });
      if (d === 'date') edRoot.querySelector(`.blk[data-id="${id}"] [data-pickdate]`)?.click();
      if (d === 'link') { const url = await askUrl(b.url || ''); if (url !== null) setBlock(bb => { bb.url = url || null; if (!bb.text && url) bb.text = shortUrl(url); }); }
      if (d === 'place') { const pl = await placeSheet(b.text || ''); if (pl) setBlock(bb => { bb.text = pl.name; bb.description = pl.address || ''; bb.url = pl.geo || null; }); }
      if (d === 'voice') {
        const v = await openSheet((sh, done) => {
          sh.innerHTML = `<h2>What is this note?</h2><input class="field" id="vn" value="${esc(b.text || 'Voice note')}" placeholder="Voice note" autofocus>
            <textarea class="field" id="vd" rows="3" placeholder="Description" style="margin-top:10px">${esc(/^\d+:\d\d$/.test(b.description || '') ? '' : b.description || '')}</textarea>
            <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
          sh.querySelector('[data-v="0"]').onclick = () => done(null);
          const save = () => done({ t: sh.querySelector('#vn').value.trim(), d: sh.querySelector('#vd').value.trim() });
          sh.querySelector('[data-v="1"]').onclick = save;
          sh.querySelectorAll('#vn, #vd').forEach(f => f.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save(); } }));
        }, { width: 520 });
        if (v) setBlock(bb => { bb.text = v.t || 'Voice note'; if (v.d || !/^\d+:\d\d$/.test(bb.description || '')) bb.description = v.d; });
      }
      if (d === 'topage') linesToPage(picked.length > 1 && picked.includes(id) ? picked : [id]);
      if (d === 'copy') { toast(writeClip(b.text || '', clipHtml('', [b], current().id, getState().ideas)) ? 'Block copied' : 'Could not copy'); }
      if (d === 'up' || d === 'down') { const j = d === 'up' ? i - 1 : i + 1; edit(pp => { const [bb] = pp.blocks.splice(i, 1); pp.blocks.splice(j, 0, bb); }, { redraw: true }); }
      if (d === 'below') insertAt(i + 1, block(T.TEXT));
      if (d === 'dup') edit(pp => { pp.blocks.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(pp.blocks[i])), id: crypto.randomUUID() }); }, { redraw: true });
      if (d === 'del') { edit(pp => { pp.blocks.splice(i, 1); }, { redraw: true }); play('whoosh_back'); }
    });
  });
}

/** "/" on an empty line: every block the page can hold, and the line becomes the one picked. */
function slashMenu(id, be) {
  popMenu(be, `<div class="dp-h">BLOCKS</div><div class="dp-grid wide">${ADD.map(([k, l]) => `<button data-k="${k}">${esc(l)}</button>`).join('')}</div>`, (m, close) => {
    m.querySelectorAll('[data-k]').forEach(x => x.onclick = () => {
      close();
      const i = current().blocks.findIndex(b => b.id === id);
      addKind(x.dataset.k, i, true);
    });
  });
}

function coverMenu(e) {
  const p = current();
  popMenu(e?.currentTarget || edRoot.querySelector('.ip-cover, .ip-cover-add'), `
    <button class="dp-row" data-c="file">From this computer</button>
    <button class="dp-row" data-c="web">From the internet</button>
    ${p.coverUri ? '<button class="dp-row danger" data-c="del">Remove cover</button>' : ''}`, (m, close) => {
    m.querySelectorAll('[data-c]').forEach(x => x.onclick = async () => {
      close();
      if (x.dataset.c === 'file') {
        if (!window.desktop) return toast('Photos work in the installed app');
        const uri = await window.desktop.pickImage();
        if (uri) { edit(pp => { pp.coverUri = uri; }); renderEditor(); }
      }
      if (x.dataset.c === 'web') webImageSheet(uri => { edit(pp => { pp.coverUri = uri; }); renderEditor(); });
      if (x.dataset.c === 'del') { edit(pp => { pp.coverUri = null; }); renderEditor(); }
    });
  });
}

function pageMenu(e) {
  const p = current();
  const ticked = p.blocks.some(b => b.type === T.TODO && b.checked);
  popMenu(e.currentTarget, `
    <div class="dp-info"><div><b>${wordCount(p)}</b> words</div><div><b>${p.blocks.length}</b> blocks</div>${taskCount(p) ? `<div><b>${doneCount(p)}/${taskCount(p)}</b> done</div>` : ''}
      <div class="muted small">Created ${fmtDate(p.createdAt)}<br>Edited ${fmtDate(p.updatedAt)}</div></div>
    <div class="dp-h">COLOUR ON THE GRAPH</div><div class="dp-colors">${PAGE_COLORS.map(c => `<button data-pc="${c || ''}" class="${(p.color || null) === c ? 'on' : ''}" style="${c ? `background:${c}` : ''}" title="${c || 'White'}">${c ? '' : 'A'}</button>`).join('')}</div>
    <div class="dp-h">COLUMNS WHERE THE CURSOR IS</div><div class="dp-cols">${[1, 2, 3, 4].map(n => `<button data-n="${n}">${n}</button>`).join('')}</div>
    <button class="dp-row" data-p="pin">${p.pinned ? 'Unpin' : 'Pin to top'}</button>
    <button class="dp-row" data-p="cover">${p.coverUri ? 'Change cover' : 'Add cover'}</button>
    ${p.coverUri ? '<button class="dp-row" data-p="nocover">Remove cover</button>' : ''}
    <button class="dp-row" data-p="share">${p.shared ? 'Shared · manage' : 'Share with a friend'}</button>
    <button class="dp-row" data-p="dup">Duplicate page</button>
    <button class="dp-row" data-p="tpl">${p.blocks.some(b => (b.text || '').trim()) ? 'Add a template section' : 'Start from a template'}</button>
    ${ticked ? '<button class="dp-row" data-p="reset">Reset all to-dos</button>' : ''}
    <button class="dp-row" data-p="copy">Copy as text</button>
    <button class="dp-row" data-p="notion">Copy for Notion</button>
    <button class="dp-row" data-p="paste">Paste from Notion</button>
    <button class="dp-row" data-p="import" title="In Notion: ⋯ > Export > HTML. Pick the .zip it gives you - this is the way the colours come too.">Import from Notion with colours (export .zip)</button>
    <button class="dp-row" data-p="graph">Open the graph</button>
    <button class="dp-row danger" data-p="del">Delete page</button>`, (m, close) => {
    const on = (k, fn) => { const b = m.querySelector(`[data-p="${k}"]`); if (b) b.onclick = () => { close(); fn(); }; };
    m.querySelectorAll('[data-pc]').forEach(x => x.onclick = () => { close(); edit(pp => { if (x.dataset.pc) pp.color = x.dataset.pc; else delete pp.color; }); drawBlocks(); renderLinks(); });
    m.querySelectorAll('[data-n]').forEach(x => { x.onclick = () => { close(); columnsAtCaret(+x.dataset.n); }; });
    on('pin', () => edRoot.querySelector('[data-act="pin"]')?.click());
    on('cover', () => coverMenu());
    on('nocover', () => { edit(pp => { pp.coverUri = null; }); renderEditor(); });
    on('share', () => openShareSheet(p.id));
    on('dup', () => {
      const copy = duplicatePage(p);
      if (copy) { toast('Page duplicated'); openPage(copy.id); }
    });
    on('tpl', () => templatesSheet(false));
    on('reset', () => { edit(pp => { pp.blocks.forEach(b => { if (b.type === T.TODO) b.checked = false; }); }, { redraw: true }); updateEyebrow(); toast('All to-dos reset'); });
    on('copy', () => copyPage(current(), 'Page copied - paste it anywhere', 'Nothing to copy yet'));
    on('notion', () => copyText(renderMarkdown(current(), pid => getState().ideas.find(x => x.id === pid)?.title), 'Copied - paste it into Notion', 'Nothing to copy yet'));
    on('graph', () => showGraph());
    on('import', importNotionFile);
    on('paste', pasteNotion);
    on('del', async () => {
      if (!(await confirmSheet('Delete this page?', 'This cannot be undone.'))) return;
      update(x => { x.ideas = x.ideas.filter(y => y.id !== p.id); tombstone(x, 'ideas', p.id); }, { silent: true });
      closeScreen?.();
    });
  });
}

function copyPage(p, ok, empty) {
  const text = toPlainText(p);
  if (!text) return toast(empty);
  toast(writeClip(text, clipHtml(p.title || '', p.blocks || [], p.id, getState().ideas)) ? ok : 'Could not copy');
}

async function copyText(text, ok, empty) {
  if (!text) return toast(empty);
  try { await navigator.clipboard.writeText(text); toast(ok); } catch (_) { toast('Could not copy'); }
}

const NOTION_MULTI = 'text/_notion-multi-text-production';
/** Notion's blocks with their colours: from the clipboard if it has them, else from Notion's own local copy. */
async function withNotion(notion, multi) {
  if (notion || !multi) return notion;
  try { return (await window.desktop?.notionBlocks?.(multi)) || ''; } catch (_) { return ''; }
}

/** What the clipboard holds, as blocks. Markdown first (it is what Notion writes); HTML when the
 *  text carries no Markdown but the HTML has headings or lists the plain words would lose. */
function readDoc(plain, html, takeTitle, notion = '') {
  const own = readClip(html);
  if (own) return { ...own, title: takeTitle ? own.title : '' };
  if (notion) { const d = parseNotion(notion); if (d) return d; }
  if (!looksMarkdown(plain) && htmlHasShape(html)) { const d = parseHtml(html); if (d.blocks.length) return d; }
  return parseMarkdown(plain, { takeTitle });
}

/** Lay pasted text into the page as blocks: under the line `afterId`, or at the end of the page. */
function pasteDoc(plain, html, afterId = null, notion = '') {
  const p = current();
  const doc = readDoc(plain, html, !(p.title || '').trim() && !afterId, notion);
  if (!doc.blocks.length && !doc.title) { toast("Couldn't read that as a page"); return 0; }
  // Notion's pages inside the page become real sub-pages of this one
  if (doc.pages?.length) {
    const ids = new Map(doc.pages.map(x => [x.key, crypto.randomUUID()]));
    const link = list => list.map(b => (b.type === T.PAGE && ids.has(b.url) ? { ...b, url: ids.get(b.url) } : b));
    const made = doc.pages.map(x => newPage({ id: ids.get(x.key), title: x.title, coverUri: x.coverUri || null, parentId: ids.get(x.parentKey) || p.id, blocks: link(x.blocks) }));
    doc.blocks = link(doc.blocks);
    update(x => { x.ideas.push(...made); }, { silent: true });
  }
  edit(pp => {
    if (doc.title) pp.title = doc.title;
    const empty = b => b && b.type === T.TEXT && !(b.text || '').trim() && !b.mediaUri && !b.url;
    const at = afterId ? pp.blocks.findIndex(b => b.id === afterId) : pp.blocks.length - 1;
    // an empty line gives its place to what comes in
    if (empty(pp.blocks[at])) pp.blocks.splice(at, 1, ...doc.blocks); else pp.blocks.splice(at + 1, 0, ...doc.blocks);
  });
  const last = doc.blocks[doc.blocks.length - 1];
  renderEditor();
  if (last && TEXTUAL.includes(last.type)) focusBlock(last.id, 'end');
  if (doc.skipped?.length) toast(`Open in Notion once, then paste again: ${doc.skipped.join(', ')}`);
  return doc.blocks.length;
}

/** Paste from Notion: what was copied there becomes the same blocks here - headings in their own
 *  sizes, lists with their depth, to-dos, quotes, callouts, dividers and the empty lines between. */
async function pasteNotion() {
  // A REAL paste (the app pastes into itself): only the paste event may read Notion's own
  // blocks - the ones with the colours. The clipboard API below sees text and HTML only.
  if (window.desktop?.paste) {
    const got = await new Promise(done => {
      const t = setTimeout(() => { document.removeEventListener('paste', on, true); done(null); }, 500);
      const on = e => {
        clearTimeout(t); document.removeEventListener('paste', on, true);
        e.preventDefault(); e.stopPropagation();
        done({ multi: e.clipboardData.getData(NOTION_MULTI), text: e.clipboardData.getData('text/plain'), html: e.clipboardData.getData('text/html'), notion: e.clipboardData.getData(NOTION_TYPE) });
      };
      document.addEventListener('paste', on, true);
      edRoot.querySelector('.ip-title').focus();
      window.desktop.paste();
    });
    if (got && (got.text.trim() || got.html.trim() || got.notion)) return pasteGot(got.text, got.html, await withNotion(got.notion, got.multi));
  }
  let text = '', html = '';
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
      if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
    }
  } catch (_) { try { text = await navigator.clipboard.readText(); } catch (_2) { /* nothing readable */ } }
  pasteGot(text, html, '');
}
/** A page exported from Notion as HTML. The clipboard never carries Notion's colours (it holds
 *  Markdown, bare HTML and block ids only - checked on a real copy); the export file does. */
function importNotionFile() {
  const pick = document.createElement('input');
  pick.type = 'file'; pick.accept = '.zip,.html,.htm,text/html,application/zip';
  pick.onchange = async () => {
    const file = pick.files?.[0];
    if (!file) return;
    let html = '';
    try { html = /\.zip$/i.test(file.name) ? await htmlFromZip(new Uint8Array(await file.arrayBuffer())) : await file.text(); } catch (_) { html = ''; }
    if (!html) return toast('No page found in that file - pick the .zip or .html Notion exported');
    const title = new DOMParser().parseFromString(html, 'text/html').querySelector('.page-title, title')?.textContent.trim() || '';
    const doc = parseHtml(html.replace(/<header[\s\S]*?<\/header>/i, ''));
    if (!doc.blocks.length) return toast("Couldn't read that file as a page");
    edit(pp => {
      if (!(pp.title || '').trim() && title) pp.title = title;
      const last = pp.blocks[pp.blocks.length - 1];
      if (last && last.type === T.TEXT && !(last.text || '').trim()) pp.blocks.pop();
      pp.blocks.push(...doc.blocks);
    });
    renderEditor();
    const coloured = doc.blocks.filter(b => b.colorHex).length;
    toast(`Imported ${doc.blocks.length} blocks${coloured ? ` · ${coloured} in colour` : ''}`);
  };
  pick.click();
}

/** The page inside a Notion export .zip (which may hold another .zip): the .html nearest the top. */
async function htmlFromZip(bytes, depth = 0) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return '';
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const files = [];
  for (let k = 0; k < count && v.getUint32(at, true) === 0x02014b50; k++) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true), extra = v.getUint16(at + 30, true), comment = v.getUint16(at + 32, true), local = v.getUint32(at + 42, true);
    files.push({ name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen)), method, size, local });
    at += 46 + nameLen + extra + comment;
  }
  const read = async f => {
    const start = f.local + 30 + v.getUint16(f.local + 26, true) + v.getUint16(f.local + 28, true);
    const data = bytes.subarray(start, start + f.size);
    if (f.method === 0) return data;
    return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  };
  const pages = files.filter(f => /\.html?$/i.test(f.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length || b.size - a.size);
  if (pages.length) return new TextDecoder().decode(await read(pages[0]));
  if (depth < 2) for (const f of files.filter(x => /\.zip$/i.test(x.name))) { const inner = await htmlFromZip(await read(f), depth + 1); if (inner) return inner; }
  return '';
}

function pasteGot(text, html, notion) {
  if (!text.trim() && !html.trim() && !notion) return toast('Nothing on the clipboard');
  const t = text.trim();
  if (!notion && /^https?:\/\/\S+$/.test(t)) { edit(pp => { pp.blocks.push(block(T.LINK, { url: t, text: t })); }, { redraw: true }); return toast('Link added'); }
  const n = pasteDoc(text, html, null, notion);
  if (n) toast(`Pasted ${n} ${n === 1 ? 'block' : 'blocks'}${notion ? ' · with Notion\'s colours' : ''}`);
}

function duplicatePage(p) {
  if (getState().ideas.length >= FREE.ideaPages && !requirePro(`Free keeps ${FREE.ideaPages} idea pages.`)) return null;
  const copy = newPage({ ...JSON.parse(JSON.stringify(p)), id: crypto.randomUUID(), title: `${p.title || 'Untitled'} (copy)`, pinned: false, inboxDay: null, createdAt: Date.now(), updatedAt: Date.now() });
  copy.blocks = copy.blocks.map(b => ({ ...b, id: crypto.randomUUID() }));
  update(x => { x.ideas.push(copy); }, { silent: true });
  return copy;
}

/** Right-click a page on the overview: pin, duplicate, copy as text, delete - without opening it. */
function cardMenu(id, at) {
  const p = getState().ideas.find(x => x.id === id);
  if (!p) return;
  popMenu(at, `<div class="dp-h">${esc((p.title || 'Untitled').toUpperCase().slice(0, 40))}</div>
    <button class="dp-row" data-c="pin">${p.pinned ? 'Unpin' : 'Pin to top'}</button>
    <button class="dp-row" data-c="dup">Duplicate</button>
    <button class="dp-row" data-c="share">Share as text</button>
    <button class="dp-row danger" data-c="del">Delete</button>`, (m, close) => {
    const on = (k, fn) => { m.querySelector(`[data-c="${k}"]`).onclick = () => { close(); fn(); }; };
    on('pin', () => {
      if (!p.pinned && getState().ideas.filter(y => y.pinned).length >= FREE.pinnedIdeas && !requirePro(`Free pins ${FREE.pinnedIdeas} pages. Unpin one, or go Pro.`)) return;
      update(x => { const q = x.ideas.find(y => y.id === id); if (q) { q.pinned = !q.pinned; q.updatedAt = Date.now(); } }, { silent: true });
      toast(p.pinned ? 'Pinned to top' : 'Unpinned');
      renderGrid();
    });
    on('dup', () => { if (duplicatePage(p)) { toast('Page duplicated'); renderGrid(); } });
    on('share', () => copyPage(p, 'Page copied - paste it anywhere', 'That page is empty'));
    on('del', () => confirmDeleteFromGrid(p));
  });
}

/** The phone's delete from the grid: ask (with "Delete straight away next time"), then Undo on the toast. */
async function confirmDeleteFromGrid(p) {
  const skip = !!getState().prefs.ideasDeleteWithoutAsking;
  if (!skip) {
    const ok = await openSheet((el, close) => {
      el.innerHTML = `<h2>Delete page?</h2><p style="margin:0 0 4px">${esc((p.title || 'Untitled').slice(0, 120))}</p>
        <p class="muted" style="margin:0">This cannot be undone once the toast goes.</p>
        <label class="row press" style="cursor:pointer;margin-top:14px" data-skip><span class="switch"></span><span>Delete straight away next time</span></label>
        <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Delete</button></div>`;
      let sk = false;
      el.querySelector('[data-skip]').onclick = () => { sk = !sk; el.querySelector('[data-skip] .switch').classList.toggle('on', sk); };
      el.querySelector('[data-v="0"]').onclick = () => close(null);
      el.querySelector('[data-v="1"]').onclick = () => close({ sk });
    }, { width: 460 });
    if (!ok) return;
    if (ok.sk) update(x => { x.prefs.ideasDeleteWithoutAsking = true; }, { silent: true });
  }
  removeWithUndo(p, !!getState().prefs.ideasDeleteWithoutAsking);
}

/** The page goes at once; the toast brings it back. (Three clicks on a page come straight here.) */
function removeWithUndo(p, skipping = false) {
  const copy = JSON.parse(JSON.stringify(p));
  const redraw = () => { if (root) renderGrid(); if (edRoot) { renderStrip(); drawBlocks(); renderLinks(); } };
  const wasOpen = openId === p.id;
  update(x => { x.ideas = x.ideas.filter(y => y.id !== p.id); tombstone(x, 'ideas', p.id); }, { silent: true });
  if (wasOpen) closeScreen?.(); else redraw();
  play('whoosh_back');
  toastAction(`Deleted "${(copy.title || 'Untitled').slice(0, 40)}" · Undo`, () => {
    update(x => {
      x.ideas.push(copy);
      untombstone(x, 'ideas', copy.id);
      if (skipping) x.prefs.ideasDeleteWithoutAsking = false;
    }, { silent: true });
    redraw();
    toast(skipping ? 'Restored · asking again before deleting' : 'Restored');
  });
}

// ---------- templates (the phone's IdeaTemplates) ----------
function buildTemplate(tpl) {
  const texts = STR.arrays[tpl.array] || [];
  let cur = 3; // name, blurb, page title, then one per block that takes words
  const next = () => texts[cur++] || '';
  const out = [];
  for (const [fn, arg] of tpl.calls) {
    if (fn === 'h') out.push(block(T.HEADING, { text: next(), headingLevel: parseInt(arg, 10) || 2 }));
    else if (fn === 't') out.push(block(T.TEXT, { text: next() }));
    else if (fn === 'blank') out.push(block(T.TEXT));
    else if (fn === 'todo') out.push(block(T.TODO, { text: next() }));
    else if (fn === 'todo0') out.push(block(T.TODO));
    else if (fn === 'quote0') out.push(block(T.QUOTE));
    else if (fn === 'callout') out.push(block(T.CALLOUT, { text: next() }));
    else if (fn === 'callout0') out.push(block(T.CALLOUT));
    else if (fn === 'divider') out.push(block(T.DIVIDER));
    else if (fn === 'counter') out.push(block(T.COUNTER, { text: next() }));
    else if (fn === 'target') out.push(block(T.TARGET, { text: next(), target: parseInt(arg, 10) || 0 }));
    else if (fn === 'date') out.push(block(T.DATE, { text: next() }));
  }
  return { title: texts[2] || '', blocks: out };
}

function templatesSheet(asNewPage) {
  const all = STR.templates || [];
  const groups = [...new Set(all.map(t => t.group))];
  openSheet((el, close) => {
    el.innerHTML = `<h2>${asNewPage ? 'Start from a template' : 'Add a template'}</h2>
      <div class="tpl-groups">${groups.map(g => `<div class="tpl-group"><div class="eyebrow">${esc(STR.strings[g] || g)}</div><div class="tpl-list">${all.filter(t => t.group === g).map(t => {
        const texts = STR.arrays[t.array] || [];
        return `<button class="tpl press" data-tpl="${t.id}"><b>${esc(texts[0] || t.id)}</b><span>${esc(texts[1] || '')}</span></button>`;
      }).join('')}</div></div>`).join('')}</div>
      <div class="actions"><button class="btn ghost" data-v="0">Close</button></div>`;
    el.querySelector('[data-v="0"]').onclick = () => close();
    el.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => {
      const tpl = all.find(t => t.id === b.dataset.tpl);
      const built = buildTemplate(tpl);
      close();
      if (asNewPage || !current()) {
        if (getState().ideas.length >= FREE.ideaPages && !requirePro(`Free keeps ${FREE.ideaPages} idea pages.`)) return;
        const p = newPage({ title: built.title, blocks: built.blocks });
        update(x => { x.ideas.push(p); }, { silent: true });
        return openPage(p.id);
      }
      edit(x => {
        if (!x.title.trim()) x.title = built.title;
        if (x.blocks.length === 1 && x.blocks[0].type === T.TEXT && !x.blocks[0].text.trim()) x.blocks = [];
        x.blocks.push(...built.blocks);
      });
      renderEditor();
      play('pop');
    });
  }, { width: 860 });
}

// ---------- pictures from the internet ----------
let webMin = 3840;   // 4K and up unless he asks for Full HD in the sheet
function webImageSheet(onPicked) {
  if (!window.desktop?.webImageSearch) return toast('Works in the installed app');
  let timer = 0, seq = 0;
  openSheet((el, close) => {
    el.innerHTML = `<h2>A picture from the internet</h2>
      <input class="field" id="wq" placeholder="Search: mountains, bali, ocean…" autofocus>
      <div class="set-sub" style="margin:6px 0 12px">Openly licensed photos from Openverse (Flickr, Wikimedia, museums), wide ones first. Say what is IN the picture - the size is chosen below. The one you pick is saved here at full size.</div>
      <div class="chips wi-min"><button class="chip" data-min="3840">4K and up</button><button class="chip" data-min="1920">Full HD and up</button></div>
      <div class="wi-grid"><div class="muted">Type a word to see pictures.</div></div>
      <div class="actions"><button class="btn ghost" data-v="0">Close</button></div>`;
    const grid = el.querySelector('.wi-grid');
    const run = async q => {
      const my = ++seq;
      if (!q.trim()) { grid.innerHTML = '<div class="muted">Type a word to see pictures.</div>'; return; }
      grid.innerHTML = '<div class="muted">Searching…</div>';
      const r = await window.desktop.webImageSearch(q, webMin);
      if (my !== seq) return;
      if (r.error) { grid.innerHTML = `<div class="muted">${esc(r.error)}</div>`; return; }
      if (!r.images.length) { grid.innerHTML = `<div class="muted">${webMin > 1920 ? 'Nothing that large for those words. Try other words, or Full HD and up.' : 'Nothing found. Try another word.'}</div>`; return; }
      grid.innerHTML = r.images.map((im, k) => `<button class="wi loading" data-k="${k}" title="${esc(im.title)}${im.credit ? ' - ' + esc(im.credit) : ''}"><img alt="">${im.size ? `<b>${esc(im.size)}</b>` : ''}<span>${esc(im.credit)}</span><i class="wi-state"></i></button>`).join('');
      // Previews come through the app (a few at a time), in the order they stand in the grid.
      grid.querySelectorAll('[data-k]').forEach(async b => {
        const im = r.images[+b.dataset.k];
        const src = await window.desktop.webImageThumb?.([im.thumb, im.thumb2]);
        if (my !== seq || !b.isConnected) return;
        const img = b.querySelector('img');
        if (!src) { b.classList.replace('loading', 'nothumb'); return; }
        img.onload = () => b.classList.remove('loading');
        img.src = src;
      });
      grid.querySelectorAll('[data-k]').forEach(b => b.onclick = async () => {
        const im = r.images[+b.dataset.k];
        if (grid.querySelector('.wi.saving')) return;
        b.classList.add('saving');
        b.querySelector('.wi-state').textContent = 'Downloading…';
        const uri = await window.desktop.webImageSave(im.full) || await window.desktop.webImageSave(im.thumb);
        if (!uri) { b.classList.remove('saving'); b.querySelector('.wi-state').textContent = ''; return toast('That picture could not be downloaded - try another'); }
        close();
        onPicked(uri);
      });
    };
    const mins = el.querySelectorAll('[data-min]');
    const paintMin = () => mins.forEach(b => b.classList.toggle('on', +b.dataset.min === webMin));
    mins.forEach(b => b.onclick = () => { webMin = +b.dataset.min; paintMin(); clearTimeout(timer); run(el.querySelector('#wq').value); });
    paintMin();
    el.querySelector('#wq').oninput = e => { clearTimeout(timer); timer = setTimeout(() => run(e.target.value), 700); };
    el.querySelector('#wq').onkeydown = e => { if (e.key === 'Enter') { clearTimeout(timer); run(e.target.value); } };
    el.querySelector('[data-v="0"]').onclick = () => close();
  }, { width: 900 });
}

// ---------- voice to text ----------
// Two voices on a page, as on the phone: Voice keeps the recording, Dictate writes the words.
// PRO (signed in) = the cloud transcriber the chat and the side panel use (dictate.js); FREE = Windows
// voice typing into a new line - it costs nothing and needs no account.
async function dictateInto(index, replace) {
  const line = block(T.TEXT);
  const putLine = text => {
    line.text = text || '';
    edit(x => { x.blocks.splice(index, replace ? 1 : 0, line); });
    pendingFocus = { id: line.id, at: 'end' };
    drawBlocks();
  };
  const windowsTyping = why => {
    putLine('');
    if (why) toast(why, { ms: 3200 });
    setTimeout(() => systemDictation(edRoot?.querySelector(`.blk[data-id="${line.id}"] .be`)), 120);
  };
  if (!(cloudDictationPossible() && await canRecordAac())) return windowsTyping(isPro() ? 'Sign in for cloud dictation - Windows voice typing for now' : '');
  let h;
  try { h = await recordAac(); } catch (_) { return toast('No microphone access'); }
  const started = Date.now();
  const text = await openSheet((el, close) => {
    el.innerHTML = `<h2>Voice to text</h2><div class="vr dict"><canvas></canvas><div class="vr-time">0:00</div><div class="vr-say">Speak - the words appear on the page.</div></div>
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Write it down</button></div>`;
    const wave = new Wave(el.querySelector('canvas'));
    try { wave.follow(analyserForStream(h.stream)); } catch (_) { wave.start(); }
    const time = el.querySelector('.vr-time');
    const tick = setInterval(() => { const s = Math.round((Date.now() - started) / 1000); time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 250);
    const stop = () => { clearInterval(tick); wave.stop(); };
    el.querySelector('[data-v="0"]').onclick = () => { stop(); h.cancel?.(); close(null); };
    el.querySelector('[data-v="1"]').onclick = async () => {
      stop();
      el.querySelector('.vr').classList.add('busy');
      el.querySelector('.vr-say').textContent = 'Writing it down…';
      el.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        const { files } = await h.stop();
        close({ text: await transcribe(files) });
      } catch (e) { close({ error: e?.details?.reason || e?.reason || 'failed' }); }
    };
  }, { width: 480 });
  if (!text) { h.cancel?.(); return; }
  if (text.error) {
    const why = { not_pro: 'Cloud dictation needs Pro active on your phone', signed_out: 'Sign in to use cloud dictation', quota: 'Today\'s dictation minutes are used up' }[text.error];
    return windowsTyping(`${why || 'Dictation did not work'} - using Windows voice typing.`);
  }
  if (!text.text) return toast('Nothing was heard');
  putLine(text.text);
  play('shimmer');
}

// ---------- a place from the map ----------
/** Search a place by name or address. Resolves { name, address, geo } or null. */
function placeSheet(start = '') {
  let timer = 0, seq = 0;
  return openSheet((el, close) => {
    el.innerHTML = `<h2>Find a place</h2>
      <input class="field" id="pq" placeholder="A café, a gym, a street, a city…" value="${esc(start)}" autofocus>
      <div class="pl-list"><div class="muted pl-hint">Type a name or an address.</div></div>
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Use what I typed</button></div>`;
    const list = el.querySelector('.pl-list'), input = el.querySelector('#pq');
    let found = [];
    const run = async q => {
      const my = ++seq;
      if (q.trim().length < 2) { list.innerHTML = '<div class="muted pl-hint">Type a name or an address.</div>'; found = []; return; }
      list.classList.add('busy');
      const r = window.desktop?.placeSearch ? await window.desktop.placeSearch(q) : { error: 'Works in the installed app' };
      if (my !== seq) return;
      list.classList.remove('busy');
      found = r.places || [];
      if (r.error || !found.length) { list.innerHTML = `<div class="muted pl-hint">${esc(r.error || 'Nothing on the map with that name. Try adding the city.')}</div>`; return; }
      list.innerHTML = found.map((p, k) => `<button class="pl-row" data-k="${k}" style="--i:${k}"><span class="blnk-ic pin">${PIN}</span><span class="pl-txt"><b>${esc(p.name)}</b><small>${esc([p.kind, p.address].filter(Boolean).join(' · '))}</small></span></button>`).join('');
      list.querySelectorAll('[data-k]').forEach(b => b.onclick = () => close(found[+b.dataset.k]));
    };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(() => run(input.value), 350); };
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); if (found[0]) close(found[0]); else { clearTimeout(timer); run(input.value); } } };
    el.querySelector('[data-v="0"]').onclick = () => close(null);
    el.querySelector('[data-v="1"]').onclick = () => { const v = input.value.trim(); close(v ? { name: v, address: '', geo: null } : null); };
    if (start.trim()) run(start);
  }, { width: 560 }).then(v => v || null);
}

// ---------- video notes on a page ----------
// Laptop notes recorded before 1.0.81 hold the camera's own (unmirrored) picture; their file name
// starts with the moment it was saved, so they can be told apart without the message (aurelius.js).
const NOTE_BAKED_SINCE = 1792227000000;
function flipOldNote(uri) {
  const at = +(String(uri || '').match(/^media:\/\/(\d{13})-/) || [])[1];
  return at > 0 && at < NOTE_BAKED_SINCE && !String(getState().sync?.media?.[uri] || 'l_').startsWith('p_');
}
function wireVideoNote(box, id) {
  const v = box.querySelector('video'), ring = box.querySelector('.bvnote-ring');
  const still = () => { if (isFinite(v.duration) && v.duration > 0) v.currentTime = posterAt(id, v.duration * 1000) / 1000; };
  v.addEventListener('loadedmetadata', still, { once: true });
  // The ring follows the picture frame by frame (timeupdate comes only ~4 times a second).
  let raf = 0;
  const tick = () => { ring.style.setProperty('--p', v.duration ? v.currentTime / v.duration : 0); if (!v.paused) raf = requestAnimationFrame(tick); };
  v.onplay = () => { box.classList.add('playing'); cancelAnimationFrame(raf); tick(); };
  v.onpause = () => { box.classList.remove('playing'); cancelAnimationFrame(raf); };
  v.onended = () => { box.classList.remove('playing'); v._played = false; ring.style.setProperty('--p', 0); still(); };
  box.onclick = e => {
    e.stopPropagation();
    if (v.paused) { if (!v._played) { v._played = true; v.currentTime = 0; } v.play().catch(() => {}); } else v.pause();
  };
}

// ---------- voice notes on a page ----------
function recordVoice(onDone) {
  openSheet(async (el, close) => {
    el.innerHTML = `<h2>Voice note</h2><div class="vr"><canvas></canvas><div class="vr-time">0:00</div></div>
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
    let stream, rec, chunks = [], started = Date.now(), timer, wave, keep = false;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (_) { close(); return toast('No microphone access'); }
    wave = new Wave(el.querySelector('canvas'));
    try { wave.follow(analyserForStream(stream)); } catch (_) { wave.start(); }
    rec = new MediaRecorder(stream, MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? { mimeType: 'audio/webm;codecs=opus' } : undefined);
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      wave.stop();
      clearInterval(timer);
      const ms = Date.now() - started;
      if (!keep || ms < 700) return;
      const blob = new Blob(chunks, { type: 'audio/webm' });
      const uri = await window.desktop.saveMedia(new Uint8Array(await blob.arrayBuffer()), '.webm');
      const s = Math.round(ms / 1000);
      onDone(block(T.VOICE, { mediaUri: uri, text: 'Voice note', description: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }));
    };
    rec.start(250);
    const time = el.querySelector('.vr-time');
    timer = setInterval(() => { const s = Math.round((Date.now() - started) / 1000); time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 250);
    el.querySelector('[data-v="0"]').onclick = () => { keep = false; rec.stop(); close(); };
    el.querySelector('[data-v="1"]').onclick = () => { keep = true; rec.stop(); close(); };
  }, { width: 460 }).then(() => { /* closed by Esc or the scrim: nothing is kept */ });
}

const VOICE_BARS = 56;
const peaksCache = new Map();
/** The loudness of a recording in VOICE_BARS steps (0..1), read once from the file itself. */
async function voicePeaks(uri) {
  if (peaksCache.has(uri)) return peaksCache.get(uri);
  const job = (async () => {
    const buf = await (await fetch(uri)).arrayBuffer();
    const ctx = new OfflineAudioContext(1, 1, 44100);
    const data = (await ctx.decodeAudioData(buf)).getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / VOICE_BARS)), out = [];
    for (let i = 0; i < VOICE_BARS; i++) { let m = 0; for (let j = i * step, e = Math.min(data.length, j + step); j < e; j += 8) m = Math.max(m, Math.abs(data[j])); out.push(m); }
    const top = Math.max(...out, 0.01);
    return out.map(v => Math.max(0.08, Math.pow(v / top, 0.7)));
  })().catch(() => null);
  peaksCache.set(uri, job);
  return job;
}
function wireVoiceBlock(a) {
  const audio = a.querySelector('audio'), wave = a.querySelector('.bv-wave'), bars = [...wave.children];
  const dur = a.querySelector('.bv-dur');
  const fmt = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const total = dur.textContent;
  voicePeaks(audio.getAttribute('src')).then(p => {
    const shape = p || bars.map((_, i) => 0.3 + 0.5 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.37)));
    bars.forEach((b, i) => { b.style.setProperty('--h', shape[i].toFixed(3)); b.style.setProperty('--i', i); });
    wave.classList.add('ready');
  });
  audio.addEventListener('loadedmetadata', () => { if (!dur.textContent && isFinite(audio.duration)) dur.textContent = fmt(audio.duration); }, { once: true });
  let raf = 0;
  const paint = () => {
    const k = audio.duration && isFinite(audio.duration) ? audio.currentTime / audio.duration : 0;
    const n = Math.round(k * bars.length);
    bars.forEach((b, i) => b.classList.toggle('on', i < n));
    if (!audio.paused) dur.textContent = fmt(audio.currentTime);
  };
  // While it plays the bars dance with the voice, as the chat's meter did: each bar follows its own
  // slice of the sound, and a wave runs back and forth across them with the loudness.
  let an = null, freq = null, time = null;
  const dance = t => {
    if (!an) { try { an = analyserFor(audio); freq = new Uint8Array(an.frequencyBinCount); time = new Uint8Array(an.fftSize); } catch (_) { an = false; } }
    if (!an) return;
    an.getByteFrequencyData(freq); an.getByteTimeDomainData(time);
    let sum = 0; for (let j = 0; j < time.length; j += 4) { const v = (time[j] - 128) / 128; sum += v * v; }
    const level = Math.min(1, Math.sqrt(sum / (time.length / 4)) * 3.2);
    const bins = Math.floor(freq.length * 0.45);
    bars.forEach((b, i) => {
      const f0 = freq[Math.floor(Math.abs(Math.sin(i * 0.9)) * bins)] / 255;
      const run = 0.5 + 0.5 * Math.sin(t / 140 - i * 0.42) * Math.cos(t / 610 + i * 0.13);
      b.style.transform = `scaleY(${(0.35 + level * 1.15 * run + f0 * 0.55).toFixed(3)})`;
    });
  };
  const rest = () => bars.forEach(b => { b.style.transform = ''; });
  const loop = t => { paint(); dance(t); raf = requestAnimationFrame(loop); };
  const toggle = () => {
    if (!audio.paused) return audio.pause();
    document.querySelectorAll('audio').forEach(x => { if (x !== audio) x.pause(); });
    audio.play();
  };
  a.querySelector('.bv-play').onclick = toggle;
  a.querySelector('.bv-top').onclick = toggle;
  audio.onplay = () => { a.classList.add('playing'); raf = requestAnimationFrame(loop); };
  audio.onpause = () => { a.classList.remove('playing'); cancelAnimationFrame(raf); rest(); paint(); };
  audio.onended = () => { a.classList.remove('playing'); cancelAnimationFrame(raf); rest(); audio.currentTime = 0; paint(); dur.textContent = total || fmt(audio.duration); };
  wave.onpointerdown = e => {
    wave.setPointerCapture(e.pointerId);
    const seek = ev => { const r = wave.getBoundingClientRect(); const k = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); if (audio.duration && isFinite(audio.duration)) audio.currentTime = k * audio.duration; paint(); dur.textContent = fmt(audio.currentTime); };
    seek(e); wave.onpointermove = seek; wave.onpointerup = () => { wave.onpointermove = null; };
  };
}

// ================================================================== shared pages: live
/** A friend's change arrived in the open page: show it now, even while the caret is in another line. */
function liveRefresh(id) {
  const p = current();
  if (!edRoot || !p || p.id !== id) { if (root) renderGrid(); return; }
  const t = edRoot.querySelector('.d-title');
  if (t && document.activeElement !== t && t.value !== p.title) t.value = p.title;
  const wrap = edRoot.querySelector('.d-blocks');
  if (!wrap) return;
  const fe = document.activeElement?.closest?.('.d-blocks .blk');
  if (!fe) { renderEditor(); return; }
  const fid = fe.dataset.id, be = fe.querySelector('.be');
  const sel = getSelection();
  let at = 0;
  if (be && sel.rangeCount && be.contains(sel.anchorNode)) { const r = document.createRange(); r.selectNodeContents(be); r.setEnd(sel.anchorNode, sel.anchorOffset); at = r.toString().length; }
  const ids = [...wrap.querySelectorAll('.blk')].map(e => e.dataset.id).join();
  if (ids === p.blocks.map(b => b.id).join()) {
    // same lines: replace only the ones that changed, never the one being typed in
    p.blocks.forEach((b, i) => {
      if (b.id === fid) return;
      const old = wrap.querySelector(`.blk[data-id="${b.id}"]`);
      const tpl = document.createElement('template'); tpl.innerHTML = blockHtml(b, i, p.blocks).trim();
      const nu = tpl.content.firstElementChild;
      if (old && nu && old.outerHTML !== nu.outerHTML) { old.replaceWith(nu); wireBlock(nu); }
    });
    paintPresence();
    return;
  }
  drawBlocks();                       // lines were added or removed: redraw, caret back where it was
  if (be) focusBlock(fid, at);
}
onSharedApplied(liveRefresh);

// ---- who is here: faces on the top bar, and a pulsing face on the line each person is in ----
const faceColor = uid => { let h = 0; for (const c of uid) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 70% 62%)`; };
const faceHtml = p => `<i class="pface${p.typing ? ' typing' : ''}" style="--pc:${faceColor(p.uid)}" title="${esc(p.name)}">${p.av ? `<img src="${esc(p.av)}" alt="">` : esc((p.name || '?')[0].toUpperCase())}</i>`;
function paintPresence() {
  if (!edRoot) return;
  edRoot.querySelectorAll('.pres').forEach(n => n.remove());
  const here = openId && current()?.shared ? peopleHere() : [];
  const strip = edRoot.querySelector('.ip-live');
  if (strip) { strip.innerHTML = here.map(faceHtml).join(''); strip.hidden = !here.length; strip.title = here.map(p => p.name).join(', ') + ' live'; }
  for (const p of here) {
    const b = p.blockId && edRoot.querySelector(`.blk[data-id="${p.blockId}"]`);
    if (b) b.insertAdjacentHTML('beforeend', `<span class="pres${p.typing ? ' typing' : ''}">${faceHtml(p)}<em>${esc(p.name)}${p.typing ? ' · writing' : ''}</em></span>`);
  }
}
onPresence(paintPresence);
document.addEventListener('selectionchange', () => {
  if (!edRoot || !openId || !current()?.shared) return;
  const b = document.activeElement?.closest?.('.d-blocks .blk');
  if (b && edRoot.contains(b)) presenceCaret(b.dataset.id);
});

// ================================================================== entry points
function newIdea() {
  if (getState().ideas.length >= FREE.ideaPages && !requirePro(`Free keeps ${FREE.ideaPages} idea pages.`)) return;
  const p = newPage();
  update(x => { x.ideas.push(p); }, { silent: true });
  query = '';
  openPage(p.id);
  setTimeout(() => edRoot?.querySelector('.d-title')?.focus(), 60);
}

function render(el) {
  root = el;
  const s = getState();
  if (openId && !s.ideas.some(p => p.id === openId)) closeScreen?.();
  root.dataset.dview = 'grid';
  renderGrid();
  // A page open over the app: refresh it with what arrived (sync), never under the caret - nor
  // under selected words, picked lines or a line being carried (a redraw drops all three).
  const sel = getSelection(), selecting = sel.rangeCount && !sel.isCollapsed && edRoot?.contains(sel.anchorNode);
  if (edRoot && !edRoot.contains(document.activeElement) && !ranging && !selecting && !picked.length && !document.body.classList.contains('blk-dragging')) renderEditor();
}

export default {
  id: 'daedalus',
  tab: 'Daedalus',
  title: 'Daedalus',
  tagline: 'He built the wings. Build yours.',
  newIdea,
  render
};
