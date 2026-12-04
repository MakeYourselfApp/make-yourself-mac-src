// The black-and-white charts of the habit STATS and Goals pages - the phone's ui/chart/NeonCharts.kt as SVG:
// a glowing wave, a weekday web, an orbit and a liquid gauge. No bars, no grid.
import { esc } from './ui.js';

let uid = 0;
const glow = (d, w) => [[5, .055], [3, .12], [1.9, .22]].map(([m, a]) => `<path d="${d}" fill="none" stroke="#fff" stroke-opacity="${a}" stroke-width="${w * m}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')
  + `<path d="${d}" fill="none" stroke="#fff" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** Fills [host] with a wave. values: numbers or null. A click or a drag reads any point. */
export function wave(host, values, labels, fmt, { top = null, height = 170, animate = true } = {}) {
  let picked = -1;
  const paint = first => {
    const W = Math.max(260, host.clientWidth || 440), H = height, side = 14, up = 34, bottom = H - 22, n = values.length;
    const max = Math.max(top ?? Math.max(0, ...values.filter(v => v !== null)), 1e-3);
    const x = i => n <= 1 ? W / 2 : side + (W - 2 * side) * i / (n - 1);
    const pts = values.map((v, i) => v === null ? null : [i, x(i), bottom - (bottom - up) * Math.min(1, Math.max(0, v / max))]).filter(Boolean);
    if (!pts.length) { host.innerHTML = `<div class="muted" style="height:${H}px;display:grid;place-items:center">–</div>`; return; }
    let d = `M${pts[0][1]},${pts[0][2]}`;
    for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], m = (a[1] + b[1]) / 2; d += ` C${m},${a[2]} ${m},${b[2]} ${b[1]},${b[2]}`; }
    const sel = pts.find(p => p[0] === picked) || pts[pts.length - 1];
    const text = String(fmt(values[sel[0]])), bw = text.length * 3.8 + 10;
    const cx = Math.min(W - bw, Math.max(bw, sel[1])), cy = Math.max(11, sel[2] - 22), every = Math.max(1, Math.floor((n + 5) / 6));
    const marks = labels.map((l, i) => {
      if (i !== sel[0] && ((n - 1 - i) % every !== 0 || Math.abs(x(i) - sel[1]) < 30)) return '';
      const half = String(l).length * 2.9;
      return `<text x="${Math.min(W - half, Math.max(half, x(i)))}" y="${H - 5}" text-anchor="middle" font-size="10" fill="${i === sel[0] ? '#fff' : '#7a7a7a'}">${esc(String(l))}</text>`;
    }).join('');
    const id = 'nw' + (++uid);
    host.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block;cursor:pointer;touch-action:pan-y">
      <defs><linearGradient id="${id}" x1="0" y1="${up}" x2="0" y2="${bottom}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".27"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
      <g class="${first && animate ? 'neon-wipe' : ''}"><path d="${d} L${pts[pts.length - 1][1]},${bottom} L${pts[0][1]},${bottom} Z" fill="url(#${id})"/>${glow(d, 2.2)}</g>
      <line x1="${sel[1]}" y1="${sel[2]}" x2="${sel[1]}" y2="${bottom}" stroke="#fff" stroke-opacity=".35"/>
      <circle cx="${sel[1]}" cy="${sel[2]}" r="9" fill="#fff" fill-opacity=".2"/><circle cx="${sel[1]}" cy="${sel[2]}" r="4.5" fill="#fff"/>
      <rect x="${cx - bw}" y="${cy - 10}" width="${bw * 2}" height="20" rx="10" fill="#fff"/><text x="${cx}" y="${cy + 4.2}" text-anchor="middle" font-size="12" font-weight="700" fill="#000">${esc(text)}</text>
      ${marks}</svg>`;
    const svg = host.firstElementChild;
    const read = e => {
      const r = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) * W / r.width - side) / (W - 2 * side) * (n - 1))));
      if (i !== picked && values[i] !== null) { picked = i; paint(false); }
    };
    svg.onpointerdown = e => { e.stopPropagation(); read(e); };
    svg.onpointermove = e => { if (e.buttons) read(e); };
    svg.onclick = e => e.stopPropagation();
  };
  paint(true);
  if (!host.clientWidth) requestAnimationFrame(() => paint(true));
}

/** Seven axes as a web, 0..100 on each; -1 = no data. */
export function web(values, labels) {
  const W = 440, H = 270, cx = W / 2, cy = H / 2, r = Math.min(W / 2 - 48, H / 2 - 38), n = values.length;
  const pt = (i, f) => { const a = -Math.PI / 2 + 2 * Math.PI * i / n; return [cx + r * f * Math.cos(a), cy + r * f * Math.sin(a)]; };
  const poly = f => values.map((_, i) => `${i ? 'L' : 'M'}${pt(i, f(i)).join(',')}`).join(' ') + ' Z';
  const f = i => Math.max(.03, Math.max(0, values[i]) / 100), shape = poly(f), best = values.indexOf(Math.max(...values));
  return `<svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%;max-width:${W}px;margin:0 auto">
    ${[.33, .66, 1].map(k => `<path d="${poly(() => k)}" fill="none" stroke="${k === 1 ? '#333' : '#1c1c1c'}"/>`).join('')}
    ${values.map((_, i) => `<line x1="${cx}" y1="${cy}" x2="${pt(i, 1)[0]}" y2="${pt(i, 1)[1]}" stroke="#1c1c1c"/>`).join('')}
    <g class="neon-grow"><path d="${shape}" fill="#fff" fill-opacity=".18"/>${glow(shape, 1.8)}
    ${values.map((v, i) => `<circle cx="${pt(i, f(i))[0]}" cy="${pt(i, f(i))[1]}" r="${i === best && v > 0 ? 5 : 3}" fill="#fff"/>`).join('')}</g>
    ${values.map((v, i) => { const [x, y] = pt(i, 1 + 26 / r); return `<text x="${x}" y="${y - 2}" text-anchor="middle" font-size="10" fill="#8a8a8a">${esc(labels[i] || '')}</text><text x="${x}" y="${y + 11}" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">${v < 0 ? '–' : v + '%'}</text>`; }).join('')}</svg>`;
}

/** One ring filled by [share], the number in the middle. */
export function orbit(share, big, size = 92) {
  const r = size / 2 - 12, c = size / 2, s = Math.max(0, Math.min(.999, share)), a = (-90 + 360 * s) * Math.PI / 180;
  const arc = `M${c},${c - r} A${r},${r} 0 ${s > .5 ? 1 : 0} 1 ${c + r * Math.cos(a)},${c + r * Math.sin(a)}`;
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="#1d1d1d" stroke-width="6"/>
    ${s > .002 ? glow(arc, 4.5) + `<circle cx="${c + r * Math.cos(a)}" cy="${c + r * Math.sin(a)}" r="5.5" fill="#fff"/>` : ''}
    <text x="${c}" y="${c + 6}" text-anchor="middle" font-size="18" font-weight="700" fill="#fff">${esc(big)}</text></svg>`;
}

/** A capsule filled with liquid up to [share]; the surface keeps rolling. */
export function liquid(share) {
  const s = Math.max(0, Math.min(1, share)), p = Math.round(s * 100);
  return `<div class="liquid"><i class="l1" style="width:${p}%"></i><i class="l2" style="width:${p}%"></i><span>${p}%</span><span class="ink" style="clip-path:inset(0 ${100 - p}% 0 0)">${p}%</span></div>`;
}
