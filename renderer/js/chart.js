// The Success Chart: a smooth white line over a fading fill, dots on every day, last period
// as a quiet grey line behind it - drawn as SVG so it stays sharp at any window size.
import { esc } from './ui.js';

let gradId = 0;

/** Monotone cubic path (no overshoot above 100% between two 100% days). */
function smoothPath(pts) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : '';
  const n = pts.length;
  const dx = [], dy = [], m = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    dy[i] = pts[i + 1][1] - pts[i][1];
    m[i] = dy[i] / dx[i];
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  t[n - 1] = m[n - 2];
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${pts[i][0] + h},${pts[i][1] + t[i] * h} ${pts[i + 1][0] - h},${pts[i + 1][1] - t[i + 1] * h} ${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return d;
}

/**
 * Draws the chart at the box's real pixel size (so the 13px labels stay 13px) and redraws it
 * when the window is resized. The draw-in animation plays only on the first paint.
 */
export function fitChart(box, opts) {
  const paint = () => {
    const w = Math.max(320, box.clientWidth - 20);
    const h = Math.max(150, box.clientHeight - 16);
    box.innerHTML = successChart({ ...opts, width: w, height: h });
  };
  paint();
  if (box._ro) box._ro.disconnect();
  let last = box.clientWidth + 'x' + box.clientHeight;
  box._ro = new ResizeObserver(() => {
    const now = box.clientWidth + 'x' + box.clientHeight;
    if (now === last || !box.isConnected) return;
    last = now;
    box.closest('.draw')?.classList.remove('draw');
    paint();
  });
  box._ro.observe(box);
}

/**
 * values: [{ label, pct, future }] ; previous: [pct] ; legend: [now, before]
 * Returns an SVG string sized by viewBox, so CSS decides the real size.
 */
export function successChart({ values, previous = [], legend = ['THIS WEEK', 'LAST WEEK'], width = 760, height = 360, dots = true }) {
  const id = `g${++gradId}`;
  const L = 58, R = 18, T = 38, B = 52;
  const w = width - L - R, h = height - T - B;
  const n = Math.max(values.length, previous.length, 2);
  const x = i => L + (n === 1 ? w / 2 : (i * w) / (n - 1));
  const y = p => T + h - (Math.min(Math.max(p, 0), 100) / 100) * h;   // 101% stands on the 100% line, like the phone: the black dot is level with a white 100% dot

  const grid = [];
  for (let p = 0; p <= 100; p += h < 190 ? 20 : 10) {
    grid.push(`<text x="${L - 10}" y="${y(p) + 4}" class="ax" text-anchor="end">${p}%</text>`);
  }
  const past = values.filter(v => !v.future);
  const pts = past.map((v, i) => [x(i), y(v.pct)]);
  const prevPts = previous.map((p, i) => [x(i), y(p)]);
  const line = smoothPath(pts);
  const area = pts.length > 1 ? `${line} L${pts[pts.length - 1][0]},${T + h} L${pts[0][0]},${T + h} Z` : '';

  const every = Math.ceil(values.length / Math.max(2, Math.min(12, Math.floor(w / 34))));
  const labels = values.map((v, i) => ((i % every === 0 && values.length - 1 - i >= every * 0.7) || i === values.length - 1)
    ? `<text class="ax ${v.today ? 'now' : ''}" transform="translate(${x(i) + 4},${T + h + 16}) rotate(-45)" text-anchor="end">${esc(v.label)}</text>` : '').join('');

  // A 101% day is the phone's OverachieveDotView: the logo dot - a white ring around a black
  // centre - sitting ON the line like every other day (it used to sit on the 100% rim, under the line).
  const dotEls = dots && pts.length <= 40 ? pts.map(([px, py], i) => past[i].pct >= 100.99
    ? `<g class="dot over" style="--i:${i}"><circle cx="${px}" cy="${py}" r="8"/><circle cx="${px}" cy="${py}" r="5.8" class="hole"/></g>`
    : `<circle cx="${px}" cy="${py}" r="${i === pts.length - 1 ? 6 : 5}" class="dot" style="--i:${i}"/>`).join('') : '';

  return `<svg class="success-chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="var(--chart-fill-top)" style="stop-color:var(--chart-fill-top)"/>
      <stop offset="1" stop-color="var(--chart-fill-bottom)" style="stop-color:var(--chart-fill-bottom)"/>
    </linearGradient></defs>
    <g class="legend" transform="translate(${L + 16},${T - 20})">
      <rect x="0" y="-4" width="12" height="3" rx="1.5" class="lg-now"/><text x="18" y="0" class="ax">${esc(legend[0])}</text>
      ${previous.length ? `<rect x="${legend[0].length * 7.4 + 34}" y="-4" width="12" height="3" rx="1.5" class="lg-prev"/><text x="${legend[0].length * 7.4 + 52}" y="0" class="ax">${esc(legend[1])}</text>` : ''}
    </g>
    ${grid.join('')}
    <line x1="${L}" y1="${T + h}" x2="${L + w}" y2="${T + h}" class="axis"/>
    <line x1="${L}" y1="${T}" x2="${L}" y2="${T + h}" class="axis"/>
    ${area ? `<path d="${area}" fill="url(#${id})" class="area"/>` : ''}
    ${prevPts.length > 1 ? `<path d="${smoothPath(prevPts)}" class="prev"/>` : ''}
    ${line ? `<path d="${line}" class="line" pathLength="1"/>` : ''}
    ${dotEls}
    ${pts.map(([px, py], i) => past[i].today ? `<circle cx="${px}" cy="${py}" r="11" class="today-ring"/>` : '').join('')}
    ${labels}
    ${pts.map(([px], i) => `<rect x="${px - w / n / 2}" y="${T}" width="${w / n}" height="${h}" class="hit"><title>${esc(past[i].label)} · ${Math.round(past[i].pct)}%</title></rect>`).join('')}
  </svg>`;
}

/**
 * The phone's CapsuleBarChartView: rounded capsules, value over each, a dashed average line.
 * bars: [{ label, value, text, hi }] ; avg: number | null (same unit as value).
 */
export function capsuleBars({ bars, avg = null, avgLabel = 'AVG', height = 170, empty = 'Nothing yet.' }) {
  const max = Math.max(1e-9, ...bars.map(b => b.value), avg || 0);
  if (!bars.some(b => b.value > 0)) return `<div class="caps empty-caps" style="height:${height}px"><span class="muted small">${esc(empty)}</span></div>`;
  const avgLine = avg ? `<div class="caps-plot"><div class="caps-avg" style="bottom:${(avg / max) * 100}%"><span>${esc(avgLabel)}</span></div></div>` : '';
  return `<div class="caps" style="height:${height}px">${avgLine}${bars.map((b, i) => `<div class="cap-col ${b.hi ? 'hi' : ''}">
      <span class="cap-val">${esc(b.text ?? '')}</span>
      <div class="cap"><i style="--h:${b.value > 0 ? Math.max(8, (b.value / max) * 100) : 0}%;--i:${i}"></i></div>
      <span class="cap-lbl">${esc(b.label)}</span></div>`).join('')}</div>`;
}

/**
 * A line with the period before it drawn behind in grey (the phone's ProProgressChartView).
 * now/before: numbers ; labels: x labels for now ; top: y maximum (null = fit).
 */
export function trendChart({ now, before = [], labels = [], legend = ['NOW', 'BEFORE'], width = 760, height = 280, top = null, fmt = v => Math.round(v) }) {
  const id = `t${++gradId}`;
  const L = 44, R = 18, T = 34, B = 34;
  const w = width - L - R, h = height - T - B;
  const n = Math.max(now.length, before.length, 2);
  const max = top ?? Math.max(1, ...now, ...before) * 1.1;
  const x = i => L + (i * w) / (n - 1);
  const y = v => T + h - (Math.min(Math.max(v, 0), max) / max) * h;
  const pts = now.map((v, i) => [x(i), y(v)]);
  const prev = before.map((v, i) => [x(i), y(v)]);
  const line = smoothPath(pts);
  const area = pts.length > 1 ? `${line} L${pts[pts.length - 1][0]},${T + h} L${pts[0][0]},${T + h} Z` : '';
  const ticks = [0, max / 2, max].map(v => `<text x="${L - 8}" y="${y(v) + 4}" class="ax" text-anchor="end">${fmt(v)}</text>`).join('');
  const every = Math.max(1, Math.ceil(labels.length / 7));
  const xl = labels.map((l, i) => (i % every === 0 || i === labels.length - 1) ? `<text x="${x(i)}" y="${T + h + 20}" class="ax" text-anchor="middle">${esc(l)}</text>` : '').join('');
  const last = pts[pts.length - 1];
  return `<svg class="success-chart trend" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--chart-fill-top)"/><stop offset="1" style="stop-color:var(--chart-fill-bottom)"/></linearGradient></defs>
    <g transform="translate(${L + 4},${T - 18})"><rect x="0" y="-4" width="12" height="3" rx="1.5" class="lg-now"/><text x="18" y="0" class="ax">${esc(legend[0])}</text>
      <rect x="${legend[0].length * 7.4 + 34}" y="-4" width="12" height="3" rx="1.5" class="lg-prev"/><text x="${legend[0].length * 7.4 + 52}" y="0" class="ax">${esc(legend[1])}</text></g>
    ${ticks}
    <line x1="${L}" y1="${T + h}" x2="${L + w}" y2="${T + h}" class="axis"/>
    ${area ? `<path d="${area}" fill="url(#${id})" class="area"/>` : ''}
    ${prev.length > 1 ? `<path d="${smoothPath(prev)}" class="prev"/>` : ''}
    ${line ? `<path d="${line}" class="line" pathLength="1"/>` : ''}
    ${last ? `<circle cx="${last[0]}" cy="${last[1]}" r="5" class="dot"/>` : ''}
    ${xl}
  </svg>`;
}

/** Fits any SVG-returning chart to its box and redraws on resize. */
export function fitAny(box, draw, minH = 220) {
  const paint = () => { box.innerHTML = draw(Math.max(300, box.clientWidth), Math.max(minH, box.clientHeight)); };
  paint();
  if (box._ro) box._ro.disconnect();
  let last = box.clientWidth;
  box._ro = new ResizeObserver(() => { if (box.clientWidth === last || !box.isConnected) return; last = box.clientWidth; paint(); });
  box._ro.observe(box);
}

/**
 * The Default look's Success Chart (the phone's SuccessRadarChartView): the range as a closed
 * figure, one corner per day. Each day has its own axis from the centre; its completion is how
 * far out its corner sits. The dashed polygon is 100% - holding the standard means your figure
 * lies on it, and a missed day shows as a dent exactly where the week broke.
 * values: [{ label, pct, future }]. The value is the corner's distance (linear in %), never the
 * area, and the fill is only a faint wash.
 */
export function radarChart({ values, size = 420, caption = '', web = false }) {
  const n = Math.max(3, values.length);
  const c = size / 2, R = size / 2 - (web ? 24 : n <= 14 ? 56 : 38);
  const ang = i => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const at = (i, r) => [c + Math.cos(ang(i)) * r, c + Math.sin(ang(i)) * r];
  const poly = f => values.map((v, i) => at(i, f(v)).map(k => k.toFixed(1)).join(',')).join(' ');
  // With the average written in the middle, 0% is a small ring round it, not the centre point -
  // a week of zeros used to pile its corners on top of the number.
  const R0 = caption ? (n <= 14 ? 48 : 40) : 0;
  // A 101% day sticks OUT past the 100% rim (the phone's overshoot), with a bigger dot and a glow.
  const OVER = n <= 14 ? 14 : 10;
  const beat = v => !v.future && v.pct > 100.5;
  const r = v => beat(v) ? R + OVER : R0 + (v.future ? 0 : Math.min(100, Math.max(0, v.pct)) / 100) * (R - R0);
  const every = n <= 14 ? 1 : n <= 31 ? 5 : Math.ceil(n / 12);
  const labels = values.map((v, i) => {
    if (i % every && i !== n - 1) return '';
    const [x, y] = at(i, R + (web ? (i === 1 || i === 4 ? 40 : 14) : n <= 14 ? 44 : 26));
    return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" class="ax ${v.future ? 'fut' : ''} ${v.today ? 'now' : ''}" text-anchor="middle">${esc(v.label)}</text>`;
  }).join('');
  const axes = n <= 40 ? values.map((_, i) => { const [x, y] = at(i, R), [x0, y0] = at(i, R0); return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="rd-axis"/>`; }).join('') : '';
  const past = values.map((v, i) => [v, i]).filter(([v]) => !v.future);
  // Each corner's fill runs black to white with its day, as on the phone (rampColor).
  const dots = n <= 40 ? past.map(([v, i]) => {
    const [x, y] = at(i, r(v)), cx = x.toFixed(1), cy = y.toFixed(1), b = beat(v), dr = b ? 6.5 : 4.5;
    const fill = `color-mix(in srgb, var(--ink) ${Math.round(Math.min(100, Math.max(0, v.pct)))}%, var(--bg))`;
    return `${b ? `<circle cx="${cx}" cy="${cy}" r="${dr * 1.9}" class="rd-bloom" style="--i:${i}"/>` : ''}<circle cx="${cx}" cy="${cy}" r="${dr}" class="rd-dot ${b ? 'beat' : ''}" style="--i:${i};fill:${fill}"/>${v.today ? `<circle cx="${cx}" cy="${cy}" r="${dr + 5}" class="today-ring"/>` : ''}<circle cx="${cx}" cy="${cy}" r="14" class="hit"><title>${esc(v.label)} · ${Math.round(v.pct)}%</title></circle>`;
  }).join('') : '';
  return `<svg class="radar" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
    ${axes}
    ${(web ? [0.2, 0.4, 0.6, 0.8] : [0.5]).map(f => `<polygon points="${poly(() => R0 + (R - R0) * f)}" class="rd-half"/>`).join('')}
    <polygon points="${poly(() => R)}" class="rd-guide"/>
    <polygon points="${poly(r)}" class="rd-shape"/>
    ${dots}
    ${labels}
    ${caption ? (() => { const p = values.filter(v => !v.future); const avg = p.length ? Math.round(p.reduce((a, v) => a + Math.min(101, v.pct), 0) / p.length) : 0; return `<text x="${c}" y="${c + 2}" class="rd-mid" text-anchor="middle">${avg}%</text><text x="${c}" y="${c + 20}" class="rd-cap" text-anchor="middle">${esc(caption)}</text>`; })() : ''}
  </svg>`;
}
