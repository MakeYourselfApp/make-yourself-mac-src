// Daedalus graph: every page as a point, every link between two pages as a line - the whole of
// what he has written, seen at once, as a ball that turns in space. A link is a page block (a page
// inside a page, or a link to one) or [[Page name]] written in a line (ideas-model.js linksOf).
//
// The points start in one small heap and push each other apart until the linked ones sit together
// and the lonely ones drift to the rim; the ball keeps turning slowly, and a spark runs down each
// line. Rest the pointer on a page and only it and what it touches stay lit.
//
//   mountGraph(canvas, { mini, focus, open, onHover })  - the ball on any canvas; returns { stop, alive }
//   openGraph({ focus, open })                          - the ball on the whole window
//   graphStats(ideas)                                   - the numbers the overview shows beside it
import { getState, update } from '../../store.js';
import { isPro, requirePro } from '../../pro.js';
import { openScreen } from '../../screen.js';
import { esc } from '../../ui.js';
import { motionOn } from '../../motion.js';
import { linksOf, parentOf, wordCount, phoneOnly } from './ideas-model.js';

// a page's cover, loaded once, drawn inside its ball
const coverImgs = new Map();
function coverOf(uri) {
  if (!uri || phoneOnly(uri)) return null;
  let im = coverImgs.get(uri);
  if (!im) { im = new Image(); im.decoding = 'async'; im.src = uri; coverImgs.set(uri, im); }
  return im.complete && im.naturalWidth ? im : null;
}

const REPEL = 9000, SPRING = 0.03, REST = 92, PULL = 0.012, DRAG = 0.8, CAM = 620;
const MANY = 200;   // above this the graph drops its ornaments (sparks, glow, shine) and samples the forces

// The small ball stands still while anything scrolls: redrawing it then made Daedalus stutter.
let scrolledAt = 0;
addEventListener('scroll', () => { scrolledAt = performance.now(); }, { capture: true, passive: true });

let shine = null;
function SHINE() {
  if (shine) return shine;
  shine = document.createElement('canvas'); shine.width = shine.height = 128;
  const c = shine.getContext('2d'), g = c.createRadialGradient(64 - 22, 64 - 26, 6, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(0,0,0,.25)');
  c.fillStyle = g; c.beginPath(); c.arc(64, 64, 64, 0, 6.2832); c.fill();
  return shine;
}

function build(ideas) {
  const n0 = Math.max(1, ideas.length);
  const nodes = ideas.map((p, i) => {
    // a small ball of points: nobody starts on top of another
    const y = 1 - (i + 0.5) / n0 * 2, r = Math.sqrt(1 - y * y), a = i * 2.399963, R = 14 + Math.cbrt(n0) * 4;
    return { id: p.id, parent: p.parentId, cover: p.coverUri || null, color: p.color || null, title: (p.title || 'Untitled').trim() || 'Untitled', words: wordCount(p), x: Math.cos(a) * r * R, y: y * R, z: Math.sin(a) * r * R, vx: 0, vy: 0, vz: 0, deg: 0, phase: i * 1.7, near: new Set() };
  });
  const at = new Map(nodes.map(n => [n.id, n]));
  const seen = new Set(), edges = [];
  for (const p of ideas) for (const to of linksOf(p, ideas)) {
    const key = p.id < to ? `${p.id}|${to}` : `${to}|${p.id}`;
    if (seen.has(key) || !at.has(to)) continue;
    seen.add(key);
    const a = at.get(p.id), b = at.get(to);
    edges.push({ a, b, inside: b.parent === p.id, phase: edges.length * 0.37 });
    a.deg++; b.deg++; a.near.add(b); b.near.add(a);
  }
  // a page inside a page is a smaller ball that wears its parent's colour unless it has its own
  for (const p of ideas) {
    const par = parentOf(p, ideas), n = at.get(p.id);
    if (!par || !n) continue;
    n.sub = true;
    // every level down is a clearly smaller ball
    n.depth = 0; for (let x = p; x && n.depth < 5; x = parentOf(x, ideas)) if (parentOf(x, ideas)) n.depth++;
    if (!n.color) n.color = par.color || null;
  }
  for (const n of nodes) n.r = n.sub ? 14 * Math.pow(0.55, n.depth) : 11 + Math.sqrt(n.deg) * 2.5;   // every main page is about twice a page inside
  shapeTargets(nodes);
  return { nodes, edges };
}

// ---------- Shapes (Pro): every page is pulled to its place in a figure ----------
export const SHAPES = [['free', 'Free'], ['blob', 'Blob'], ['sphere', 'Sphere'], ['ring', 'Ring'], ['helix', 'Helix'], ['galaxy', 'Galaxy']];
const shapeNow = () => { const k = isPro() && getState().prefs.graphShape; return SHAPES.some(x => x[0] === k) ? k : 'free'; };   // an old 'cube' falls back to free
function shapeTargets(nodes, shape = shapeNow()) {
  const n = nodes.length, R = 60 + Math.sqrt(n) * 16;
  nodes.forEach((p, i) => {
    const u = (i + 0.5) / n, a = i * 2.399963;
    let x = 0, y = 0, z = 0;
    if (shape === 'sphere' || shape === 'blob') {
      const yy = 1 - 2 * u, r = Math.sqrt(1 - yy * yy);
      // the blob: a sphere whose skin swells and dents, like the hero shape on the site
      const k = shape === 'blob' ? 1 + 0.28 * Math.sin(a * 3 + yy * 4) * Math.cos(yy * 5 - a) : 1;
      x = Math.cos(a) * r * R * k; y = yy * R * k; z = Math.sin(a) * r * R * k;
    } else if (shape === 'ring') {
      const t = u * 6.2832; x = Math.cos(t) * R * 1.3; z = Math.sin(t) * R * 1.3; y = Math.sin(t * 3) * 10;
    } else if (shape === 'helix') {
      const t = u * 6.2832 * 3; x = Math.cos(t) * R * 0.7; z = Math.sin(t) * R * 0.7; y = (u - 0.5) * R * 2.6;
    } else if (shape === 'galaxy') {
      const arm = i % 3, t = Math.sqrt(u) * 9; const rr = Math.sqrt(u) * R * 1.6;
      x = Math.cos(t + arm * 2.094) * rr; z = Math.sin(t + arm * 2.094) * rr; y = Math.sin(i * 1.7) * 8;
    }
    p.tx = shape === 'free' ? null : x; p.ty = y; p.tz = z;
  });
}

/** What the overview tells about the graph. */
export function graphStats(ideas) {
  const g = build(ideas);
  // islands: groups of pages joined to each other, counted among the linked ones
  const seen = new Set();
  let groups = 0;
  for (const n of g.nodes) {
    if (!n.deg || seen.has(n)) continue;
    groups++;
    const todo = [n];
    while (todo.length) { const c = todo.pop(); if (seen.has(c)) continue; seen.add(c); c.near.forEach(x => todo.push(x)); }
  }
  const hub = [...g.nodes].sort((a, b) => b.deg - a.deg)[0];
  return {
    pages: g.nodes.length, links: g.edges.length, groups,
    lonely: g.nodes.filter(n => !n.deg).length,
    inside: ideas.filter(p => parentOf(p, ideas)).length,
    words: g.nodes.reduce((s, n) => s + n.words, 0),
    hub: hub && hub.deg ? { title: hub.title, links: hub.deg, id: hub.id } : null
  };
}

function step(g, heat, t, tall = 1) {
  const { nodes, edges } = g;
  // many pages: each one is pushed by an even sample of the others, about MANY of them, at their strength
  const skip = Math.max(1, Math.ceil(nodes.length / MANY));
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j += skip) {
      const b = nodes[j];
      if (a.tx != null) continue;   // in a shape the figure holds them apart
      let dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 1) { dx = Math.cos(i + j); dy = Math.sin(i + j); dz = Math.cos(i * 3 + j); d2 = 1; }
      if (d2 > 360000) continue;
      const f = REPEL * skip / d2 / Math.sqrt(d2);
      a.vx += dx * f; a.vy += dy * f; a.vz += dz * f; b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
    }
  }
  for (const e of edges) {
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, dz = e.b.z - e.a.z, d = Math.hypot(dx, dy, dz) || 1;
    const f = (d - (e.inside ? REST * 0.28 : REST)) * SPRING / d;   // a page inside sits close to its parent
    e.a.vx += dx * f; e.a.vy += dy * f; e.a.vz += dz * f; e.b.vx -= dx * f; e.b.vy -= dy * f; e.b.vz -= dz * f;
  }
  const k = Math.max(heat, 0.1);
  for (const n of nodes) {
    // tall = how much taller than wide the canvas is: the ball is let out along that side, so it fills the panel
    n.vx -= n.x * PULL * tall; n.vy -= n.y * PULL / tall; n.vz -= n.z * PULL * tall;
    // breathing: a slow push that never lets the picture go dead
    n.vx += Math.cos(t * 0.0007 + n.phase) * 0.012; n.vy += Math.sin(t * 0.0009 + n.phase * 1.3) * 0.012; n.vz += Math.sin(t * 0.0006 + n.phase * 0.7) * 0.012;
    if (n.tx != null) { n.vx += (n.tx - n.x) * 0.05; n.vy += (n.ty - n.y) * 0.05; n.vz += (n.tz - n.z) * 0.05; }
    n.vx *= DRAG; n.vy *= DRAG; n.vz *= DRAG;
    n.x += n.vx * k; n.y += n.vy * k; n.z += n.vz * k;
  }
}

export function mountGraph(canvas, { mini = false, focus = null, open, onHover, onClick } = {}) {
  const g = build(getState().ideas);
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1, alive = true, raf = 0, seenAt = performance.now(), visible = true;
  let ink = '#fff', font = 'sans-serif';
  const size = () => {
    const r = canvas.getBoundingClientRect();
    // the app is zoomed (prefs.zoom): the rect is in the same units the pointer reports
    dpr = Math.min(window.devicePixelRatio || 1, mini ? 1 : 2); W = r.width; H = r.height;
    canvas.width = Math.max(1, Math.round(W * dpr)); canvas.height = Math.max(1, Math.round(H * dpr));
    const css = getComputedStyle(canvas); ink = css.color; font = css.fontFamily;
  };
  const ro = new ResizeObserver(size); ro.observe(canvas);
  const io = new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; }); io.observe(canvas);

  let yaw = 0.4, pitch = -0.28, scale = 1, userScale = 1, heat = 1, hover = null, mouse = null, drag = null, moved = false, spin = 1;
  const born = performance.now(), lite = g.nodes.length > (mini ? 60 : MANY);
  if (!motionOn()) { for (let i = 0; i < (lite ? 120 : 400); i++) step(g, 1, 0); heat = 0; }

  /** Turn the ball and look at it from the front: each point's place on the canvas this frame. */
  const project = () => {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    for (const n of g.nodes) {
      const x1 = n.x * cy + n.z * sy, z1 = -n.x * sy + n.z * cy;
      const y1 = n.y * cp - z1 * sp, z2 = n.y * sp + z1 * cp;
      const s = CAM / (CAM + z2);
      n.sx = W / 2 + x1 * s * scale; n.sy = H / 2 + y1 * s * scale; n.s = s * scale; n.d = z2;
    }
  };
  const pick = e => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = Infinity;
    for (const n of g.nodes) { const d = Math.hypot(n.sx - x, n.sy - y) - n.r * n.s; if (d < 12 && d < bd) { bd = d; best = n; } }
    return best;
  };

  canvas.onpointermove = e => {
    if (drag) {
      if (!moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      moved = true;
      yaw = drag.yaw + (e.clientX - drag.x) * 0.006;
      pitch = Math.max(-1.3, Math.min(1.3, drag.pitch + (e.clientY - drag.y) * 0.006));
      return;
    }
    { const b = canvas.getBoundingClientRect(); mouse = { x: e.clientX - b.left, y: e.clientY - b.top }; }
    const n = pick(e);
    if (n !== hover) { hover = n; onHover?.(n); canvas.style.cursor = n || mini ? 'pointer' : 'grab'; }
  };
  canvas.onpointerleave = () => { mouse = null; if (!drag && hover) { hover = null; onHover?.(null); } };
  if (!mini) {
    canvas.onpointerdown = e => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      moved = false;
      drag = { x: e.clientX, y: e.clientY, yaw, pitch, node: pick(e) };
    };
    canvas.onpointerup = canvas.onpointercancel = () => {
      const d = drag, was = moved;
      drag = null; moved = false;
      if (d?.node && !was) open?.(d.node.id);
    };
    canvas.addEventListener('wheel', e => {
      e.preventDefault(); e.stopPropagation();
      userScale = Math.max(0.35, Math.min(4, userScale * Math.exp(-e.deltaY * 0.0016)));
    }, { passive: false });
  } else {
    canvas.onclick = () => onClick?.();
  }

  let drawnAt = 0;
  const draw = now => {
    if (!alive) return;
    raf = requestAnimationFrame(draw);
    // the small ball above the pages draws 30 times a second: at full rate it made Discipline stutter
    if (mini && now - drawnAt < 32) return;
    // ...nor in its first half second (the page is still sliding in), nor while a scroll runs
    if (mini && (now - born < 500 || now - scrolledAt < 200)) return;
    const frames = mini && drawnAt ? Math.min(4, (now - drawnAt) / 16.7) : 1; drawnAt = now;
    // taken off the page for good (another tab, a new overview): stop by itself
    if (canvas.isConnected) seenAt = now; else if (now - seenAt > 1500) return stop();
    if (!W || !visible || !canvas.isConnected) return;
    const age = now - born, anim = motionOn();
    const tall = Math.max(0.6, Math.min(2.4, H / W));
    if (heat > 0 || drag) step(g, heat, now, Math.pow(tall, 1.4));   // settled = no more forces to work out
    heat = Math.max(0, heat * 0.988 - 0.0004);
    // it turns by itself; a pointer resting on a page holds it still
    spin += ((hover || drag ? 0 : 1) - spin) * 0.06;
    if (anim && !drag) yaw += 0.0022 * spin * frames;
    let far = 40;
    let wide = 30, high = 30;
    for (const n of g.nodes) { far = Math.max(far, Math.hypot(n.x, n.y, n.z)); wide = Math.max(wide, Math.hypot(n.x, n.z)); high = Math.max(high, Math.abs(n.y) + Math.hypot(n.x, n.z) * 0.28); }
    const pad = mini ? 22 : 96;
    const want = Math.min((W / 2 - pad) / wide, (H / 2 - pad - (mini ? 8 : 20)) / high) * 0.96 * userScale;
    scale += (Math.max(0.05, want) - scale) * 0.08;
    project();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = ink; ctx.fillStyle = ink;
    const lit = hover;
    const depth = d => Math.max(0.22, Math.min(1, 0.62 - d / (far * 2.6)));   // near = bright, far = dim

    g.edges.forEach((e, i) => {
      // each line grows out of its first page, one after another
      const grow = anim && !lite ? Math.max(0, Math.min(1, (age - 420 - i * 28) / 620)) : 1;
      if (!grow) return;
      const on = lit && (e.a === lit || e.b === lit);
      const ease = 1 - Math.pow(1 - grow, 3);
      const x2 = e.a.sx + (e.b.sx - e.a.sx) * ease, y2 = e.a.sy + (e.b.sy - e.a.sy) * ease;
      const dp = depth((e.a.d + e.b.d) / 2);
      ctx.globalAlpha = on ? 0.9 : lit ? 0.05 : (e.inside ? 0.5 : 0.34) * dp;
      ctx.lineWidth = on ? 1.5 : e.inside ? 1.3 : 1;
      ctx.beginPath(); ctx.moveTo(e.a.sx, e.a.sy); ctx.lineTo(x2, y2); ctx.stroke();
      if (grow === 1 && anim && (lite ? on : !lit || on)) {     // the spark
        const s = ((now * (e.inside ? 0.0006 : 0.00022) + e.phase) % 1.3);   // short line, quicker spark
        if (s < 1) {
          ctx.globalAlpha = (on ? 0.95 : 0.6 * dp) * Math.sin(s * Math.PI);
          ctx.beginPath(); ctx.arc(e.a.sx + (e.b.sx - e.a.sx) * s, e.a.sy + (e.b.sy - e.a.sy) * s, on ? 2.4 : 1.6, 0, 6.2832); ctx.fill();
        }
      }
    });

    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const labels = [], namesOn = getState().prefs.graphNames !== false;   // Names off: only the ball under the pointer gets its name
    const order = g.nodes.map((n, i) => [n, i]).sort((a, b) => b[0].d - a[0].d);   // far ones first
    for (const [n, i] of order) {
      const pop = anim && !lite ? Math.max(0, Math.min(1, (age - i * 14) / 420)) : 1;
      if (!pop) continue;
      const on = !lit || n === lit || lit.near.has(n), me = n === lit, dp = depth(n.d);
      const r = Math.max(1.6, Math.min((mini ? 12 : 46) * (n.sub ? Math.pow(0.55, n.depth) : 1), n.r * scale * (mini ? 1.3 : 2.1)) * (1 - Math.pow(1 - pop, 3)) * (me ? 1.35 : 1));
      ctx.fillStyle = n.color || ink;
      const al = on ? (n.deg || me ? 1 : 0.55) * (me ? 1 : dp + 0.15) : 0.08;
      // the look he picked: a soft glow under each ball and light from above-left
      if (!mini && on && !lite) { ctx.globalAlpha = al * 0.16; ctx.beginPath(); ctx.arc(n.sx, n.sy, r * 1.5, 0, 6.2832); ctx.fill(); }
      ctx.globalAlpha = al;
      ctx.beginPath(); ctx.arc(n.sx, n.sy, r, 0, 6.2832); ctx.fill();
      if (r > (lite ? 7 : 3)) {
        ctx.drawImage(SHINE(), n.sx - r, n.sy - r, r * 2, r * 2);   // one picture of the light, not a gradient per ball per frame
        if (n.sub) { ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.arc(n.sx, n.sy, r, 0, 6.2832); ctx.fill(); }   // a page inside: a shade darker
      }
      const im = !mini && r > 8 && on ? coverOf(n.cover) : null;
      if (im) {
        const sc = Math.max(2 * r / im.naturalWidth, 2 * r / im.naturalHeight), w = im.naturalWidth * sc, h = im.naturalHeight * sc;
        ctx.save(); ctx.beginPath(); ctx.arc(n.sx, n.sy, r, 0, 6.2832); ctx.clip(); ctx.globalAlpha = al; ctx.drawImage(im, n.sx - w / 2, n.sy - h / 2, w, h); ctx.restore();
      }
      ctx.fillStyle = ink;
      if (n.id === focus) { ctx.globalAlpha = on ? 0.6 : 0.1; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(n.sx, n.sy, r + 5, 0, 6.2832); ctx.stroke(); }
      // names: the lit ones always; the others when they are at the front and there is room
      const mine = mini && focus && (n.id === focus || [...n.near].some(x => x.id === focus));
      const la = lit ? (on ? 1 : 0) : mini ? (mine && W > 240 ? 0.85 : 0) : (mouse && namesOn ? Math.max(0, Math.min(1, (170 - Math.hypot(n.sx - mouse.x, n.sy - mouse.y)) / 80)) : 0);   // names only near the cursor
      if (la > 0.04 && pop === 1) labels.push({ n, r, la, me, pr: (me ? 1e6 : 0) + la * 1000 - (mouse ? Math.hypot(n.sx - mouse.x, n.sy - mouse.y) : 0) });
    }
    // Names never sit on top of each other: the most important first (the lit page, then the nearest
    // to the pointer); one that would overlap a name already drawn is left out.
    labels.sort((a, b) => b.pr - a.pr);
    const taken = [];
    for (const { n, r, la, me } of labels) {
      ctx.font = `${me ? 700 : 500} ${me ? (mini ? 14 : 26) : (mini ? 12.5 : 19)}px ${font}`;
      const t = n.title.length > 34 ? n.title.slice(0, 32) + '…' : n.title;
      const w = ctx.measureText(t).width + 8, h = (me ? (mini ? 14 : 26) : (mini ? 12.5 : 19)) + 4, x0 = n.sx - w / 2, y0 = n.sy + r + 5;
      if (taken.some(q => x0 < q[2] && x0 + w > q[0] && y0 < q[3] && y0 + h > q[1])) continue;
      taken.push([x0, y0, x0 + w, y0 + h]);
      ctx.globalAlpha = Math.min(1, la);
      ctx.fillText(t, n.sx, n.sy + r + 7);
    }
    ctx.globalAlpha = 1;
  };
  function stop() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); }
  raf = requestAnimationFrame(draw);
  return { stop, alive: () => alive, reshape: () => { shapeTargets(g.nodes); heat = 1; }, counts: { pages: g.nodes.length, links: g.edges.length } };
}

export function openGraph({ focus = null, open } = {}) {
  let graph = null;
  openScreen(el => {
    el.closest('.screen').classList.add('graph-screen');
    el.innerHTML = `
      <div class="gr">
        <canvas class="gr-canvas"></canvas>
        <div class="gr-head"><h1 class="pp-title" data-close-title>Graph</h1><span class="pp-count"></span>
          <div class="chips gr-shapes"><button class="chip ${getState().prefs.graphNames !== false ? 'on' : ''}" data-names title="Off: a name shows only for the ball under the pointer">Names</button>${SHAPES.map(([k, l]) => `<button class="chip ${shapeNow() === k ? 'on' : ''}" data-shape="${k}">${l}${k === 'free' || isPro() ? '' : ' · PRO'}</button>`).join('')}</div></div>
        <div class="gr-info"></div>
        <div class="gr-hint"></div>
      </div>`;
    const info = el.querySelector('.gr-info');
    graph = mountGraph(el.querySelector('.gr-canvas'), {
      focus, open,
      onHover: n => {
        info.innerHTML = n ? `<b>${esc(n.title)}</b><span>${n.deg} ${n.deg === 1 ? 'link' : 'links'} · ${n.words} ${n.words === 1 ? 'word' : 'words'}</span>` : '';
        info.classList.toggle('on', !!n);
      }
    });
    el.querySelector('[data-names]').onclick = e => {
      const on = getState().prefs.graphNames === false;
      update(x => { x.prefs.graphNames = on; }, { silent: true });
      e.currentTarget.classList.toggle('on', on);
    };
    el.querySelectorAll('[data-shape]').forEach(b => b.onclick = () => {
      if (b.dataset.shape !== 'free' && !requirePro('Graph shapes are part of Pro.')) return;
      update(x => { x.prefs.graphShape = b.dataset.shape; }, { silent: true });
      el.querySelectorAll('[data-shape]').forEach(o => o.classList.toggle('on', o === b));
      graph.reshape();
    });
    const { pages, links } = graph.counts;
    el.querySelector('.pp-count').textContent = `${pages} ${pages === 1 ? 'page' : 'pages'} · ${links} ${links === 1 ? 'link' : 'links'}`;
    el.querySelector('.gr-hint').innerHTML = links ? 'Click a page to open it · drag to turn it · scroll to zoom'
      : 'No links yet. Write <b>[[Page name]]</b> alone on a line, or add <b>Link to a page</b> / <b>Page inside</b> from More.';
  }, { onClose: () => graph?.stop() });
}
