// The Getting Started tour's animated scenes - a port of the phone's GettingStartedStageView
// (ui/onboarding/GettingStartedStageView.kt), drawn on a <canvas>. One scene per page, 1.75 s on
// the phone's emphasised curve, ink from the colour style, and every scene settles into a readable
// final frame. The words inside the scenes say CLICK where the phone says TAP.
import { dateLocale } from './i18n.js';
const bezier = (p1x, p1y, p2x, p2y) => t => {
  // PathInterpolator(0.16, 1, 0.3, 1) - solve x(u) = t, return y(u).
  let u = t;
  for (let i = 0; i < 8; i++) {
    const x = 3 * (1 - u) ** 2 * u * p1x + 3 * (1 - u) * u * u * p2x + u ** 3 - t;
    const dx = 3 * (1 - u) ** 2 * p1x + 6 * (1 - u) * u * (p2x - p1x) + 3 * u * u * (1 - p2x);
    if (Math.abs(dx) < 1e-6) break;
    u = Math.min(1, Math.max(0, u - x / dx));
  }
  return 3 * (1 - u) ** 2 * u * p1y + 3 * (1 - u) * u * u * p2y + u ** 3;
};
const ease = bezier(0.16, 1, 0.3, 1);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class TourStage {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.scene = 'SCORE';
    this.progress = 0;
    this.ink = [255, 255, 255];
    this.raf = 0;
  }
  setInk(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex.trim());
    if (m) this.ink = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  }
  play(scene, animate = true) {
    this.scene = scene;
    cancelAnimationFrame(this.raf);
    if (!animate) { this.progress = 1; return this.draw(); }
    const t0 = performance.now();
    const step = now => {
      const k = Math.min(1, (now - t0) / 1750);
      this.progress = ease(k);
      this.draw();
      if (k < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  stop() { cancelAnimationFrame(this.raf); }

  // ---------- the Android-ish drawing kit ----------
  c(a) { const [r, g, b] = this.ink; return `rgba(${r},${g},${b},${clamp(a, 0, 255) / 255})`; }
  bg(a = 255) { const [r, g, b] = this.ink; return (r + g + b) / 3 >= 128 ? `rgba(0,0,0,${a / 255})` : `rgba(255,255,255,${a / 255})`; }
  dp(v) { return v * this.k; }
  sp(v) { return v * this.k; }
  stage(from, to) { return clamp((this.progress - from) / (to - from), 0, 1); }
  stroke(color, width, dash = null) { const x = this.ctx; x.strokeStyle = color; x.lineWidth = width; x.lineCap = 'round'; x.lineJoin = 'round'; x.setLineDash(dash || []); }
  arc(cx, cy, r, startDeg, sweepDeg, color, width, glow = 0) {
    const x = this.ctx;
    this.stroke(color, width);
    x.save(); if (glow) { x.shadowColor = color; x.shadowBlur = glow; }
    x.beginPath(); x.arc(cx, cy, r, startDeg * Math.PI / 180, (startDeg + sweepDeg) * Math.PI / 180); x.stroke(); x.restore();
  }
  circle(cx, cy, r, fill, strokeW = 0) {
    const x = this.ctx; if (r <= 0) return;
    x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2);
    if (strokeW) { this.stroke(fill, strokeW); x.stroke(); } else { x.fillStyle = fill; x.fill(); }
  }
  rr(l, t, r, b, rad, fill, strokeW = 0, dash = null) {
    const x = this.ctx; if (r - l <= 0 || b - t <= 0) return;
    x.beginPath(); x.roundRect(l, t, r - l, b - t, Math.min(rad, (r - l) / 2, (b - t) / 2));
    if (strokeW) { this.stroke(fill, strokeW, dash); x.stroke(); } else { x.fillStyle = fill; x.fill(); }
  }
  line(x1, y1, x2, y2, color, width, dash = null) { const x = this.ctx; this.stroke(color, width, dash); x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke(); }
  text(s, x, y, color, size, { align = 'center', bold = false, spacing = 0 } = {}) {
    const c = this.ctx;
    c.font = `${bold ? 700 : 400} ${size}px 'Make Yourself Sans', 'Segoe UI', sans-serif`;
    c.textAlign = align; c.fillStyle = color; c.letterSpacing = `${spacing * size}px`;
    c.fillText(s, x, y);
    c.letterSpacing = '0px';
  }
  label(s, x, y, alpha, size, align = 'center', bold = false) { this.text(s, x, y, this.c(alpha), this.sp(size), { align, bold, spacing: 0.14 }); }
  caption(s, y, alpha) { this.text(s, this.w / 2, y, this.c(alpha), this.sp(10), { spacing: 0.14 }); }
  touch(cx, cy, strength, press = 0) {
    if (strength <= 0) return;
    const r = this.dp(15) * (1 - 0.18 * press);
    this.circle(cx, cy, r, this.c(70 * strength));
    this.circle(cx, cy, r, this.c(190 * strength), this.dp(1.6));
  }
  ripple(cx, cy, local) {
    if (local <= 0 || local >= 1) return;
    this.circle(cx, cy, this.dp(15) + this.dp(22) * local, this.c(150 * (1 - local)), this.dp(1.4));
  }
  row(left, right, y, alpha) {
    this.circle(left + this.dp(13), y, this.dp(13), this.c(alpha / 2), this.dp(1.6));
    this.rr(left + this.dp(37), y - this.dp(4), right, y + this.dp(4), this.dp(4), this.c(alpha));
  }
  card(l, t, r, b, alpha, rad = this.dp(14)) {
    this.rr(l, t, r, b, rad, this.c(alpha * 0.10));
    this.rr(l, t, r, b, rad, this.c(alpha * 0.55), this.dp(1.2));
  }
  tick(cx, cy, strength) {
    const x = this.ctx;
    this.circle(cx, cy, this.dp(13) * strength, this.c(235 * strength));
    this.stroke(this.bg(255 * strength), this.dp(2.4));
    x.beginPath(); x.moveTo(cx - this.dp(5.5), cy); x.lineTo(cx - this.dp(1.5), cy + this.dp(4)); x.lineTo(cx + this.dp(6), cy - this.dp(4.5)); x.stroke();
  }

  draw() {
    const cv = this.cv, dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const x = this.ctx;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, W, H);
    this.w = W; this.h = H;
    // The phone's scenes are laid out for ~360dp; scale that to the stage.
    this.k = Math.min(W / 360, H / 300) * 1.15;
    const fn = this['draw' + this.scene.charAt(0) + this.scene.slice(1).toLowerCase()];
    if (fn) fn.call(this);
  }

  // ================================================================== scenes
  drawScore() {
    const { w, h } = this, cx = w / 2, cy = h / 2, radius = Math.min(w, h) * 0.32, stroke = this.dp(12);
    this.arc(cx, cy, radius, 0, 360, this.c(22), stroke);
    const swept = 363.6 * this.progress;
    if (swept > 0.5) {
      this.arc(cx, cy, radius, -90, swept, this.c(70), stroke, this.dp(10));
      this.arc(cx, cy, radius, -90, swept, this.c(255), stroke);
      const a = (-90 + swept) * Math.PI / 180;
      this.circle(cx + radius * Math.cos(a), cy + radius * Math.sin(a), stroke * 0.42, this.c(255));
    }
    this.text(`${Math.round(101 * this.progress)}%`, cx, cy + this.sp(44) * 0.34, this.c(255), this.sp(44), { bold: true });
    this.label('TODAY', cx, cy - radius * 0.42, 120, 10);
  }

  drawTasks() {
    const { w, h } = this, rowH = this.dp(46), left = w * 0.10, right = w * 0.72, top = h / 2 - rowH * 1.5;
    for (let i = 0; i < 3; i++) {
      const y = top + rowH * i + rowH / 2, local = this.stage(0.12 + i * 0.2, 0.42 + i * 0.2), cx = left + this.dp(13);
      this.circle(cx, y, this.dp(13), this.c(70), this.dp(1.6));
      if (local > 0) this.tick(cx, y, local);
      const barLeft = cx + this.dp(24), barW = (right - barLeft) * (0.72 + 0.28 * ((i + 1) % 2));
      this.rr(barLeft, y - this.dp(4), barLeft + barW, y + this.dp(4), this.dp(4), this.c(local > 0.6 ? 60 : 130));
      if (local > 0.6) this.line(barLeft, y, barLeft + barW * this.stage(0.42 + i * 0.2, 0.6 + i * 0.2), y, this.c(90), this.dp(1.4));
    }
    const rr = this.dp(30), rx = w * 0.855, ry = h / 2, k = this.stage(0.15, 0.95);
    this.arc(rx, ry, rr, 0, 360, this.c(22), this.dp(7));
    this.arc(rx, ry, rr, -90, 360 * k, this.c(240), this.dp(7));
    this.text(`${Math.round(100 * k)}%`, rx, ry + this.sp(15) * 0.35, this.c(235), this.sp(15), { bold: true });
  }

  drawPages() {
    const { w, h } = this, tw = w * 0.86, tl = (w - tw) / 2, th = this.dp(42), tt = h * 0.30, inset = this.dp(3);
    this.rr(tl, tt, tl + tw, tt + th, th / 2, this.c(38), this.dp(1));
    const seg = (tw - inset * 2) / 5, walk = clamp(this.progress * 4, 0, 4), thumbL = tl + inset + seg * walk;
    this.rr(thumbL, tt + inset, thumbL + seg, tt + th - inset, (th - inset * 2) / 2, this.c(255));
    ['Aurelius', 'Daedalus', 'Socrates', 'Midas', 'Spartan'].forEach((n, i) => {
      const on = Math.abs(walk - i) < 0.5;
      this.text(n, tl + inset + seg * i + seg / 2, tt + th / 2 + this.sp(8.5) * 0.36, on ? this.bg() : this.c(150), this.sp(8.5));
    });
    const cardTop = tt + th + this.dp(26), cardH = h - cardTop - this.dp(10);
    if (cardH > this.dp(20)) {
      const gap = this.dp(8), cw = (tw - gap * 4) / 5;
      for (let i = 0; i < 5; i++) {
        const cl = tl + (cw + gap) * i, lit = Math.abs(walk - i) < 0.5;
        this.rr(cl, cardTop, cl + cw, cardTop + cardH, this.dp(8), this.c(lit ? 26 : 12));
        this.rr(cl, cardTop, cl + cw, cardTop + cardH, this.dp(8), this.c(lit ? 90 : 30), this.dp(1));
        let ly = cardTop + this.dp(12), n = 0;
        while (ly < cardTop + cardH - this.dp(8) && n < 5) {
          const lw = cw - this.dp(16) - (n % 2 === 0 ? 0 : this.dp(10));
          this.rr(cl + this.dp(8), ly, cl + this.dp(8) + lw, ly + this.dp(3), this.dp(2), this.c(lit ? 120 : 45));
          ly += this.dp(11); n++;
        }
      }
    }
  }

  drawFocus() {
    const { w, h } = this, cx = w / 2, ry = h * 0.36, radius = Math.min(w, h) * 0.21;
    this.arc(cx, ry, radius, 0, 360, this.c(22), this.dp(9));
    const rem = 1 - this.stage(0.1, 1);
    this.arc(cx, ry, radius, -90, 360 * rem, this.c(245), this.dp(9));
    const s = Math.round(25 * 60 * rem);
    this.text(`${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, cx, ry + this.sp(24) * 0.35, this.c(250), this.sp(24), { bold: true });
    this.label('FOCUS', cx, ry - radius * 0.45, 120, 9.5);
    const size = this.dp(34), gap = this.dp(14), rowW = 5 * size + 4 * gap, sx = cx - rowW / 2, iy = h * 0.78;
    for (let i = 0; i < 5; i++) {
      const x = sx + (size + gap) * i, local = this.stage(0.25 + i * 0.12, 0.5 + i * 0.12);
      this.rr(x, iy - size / 2, x + size, iy + size / 2, this.dp(9), this.c(Math.max(10, 70 * (1 - local * 0.8))));
      if (local > 0) { const ins = size * 0.24; this.line(x + ins, iy - size / 2 + ins, x + size - ins, iy + size / 2 - ins, this.c(220 * local), this.dp(2.2)); }
    }
  }

  drawProof() {
    const { w, h } = this, left = w * 0.10, right = w * 0.90, top = h * 0.18, bottom = h * 0.82;
    const values = [0.42, 0.55, 0.48, 0.7, 0.66, 0.86, 1], n = values.length, step = (right - left) / (n - 1);
    const goalY = bottom - (bottom - top) * 0.9;
    this.line(left, goalY, right, goalY, this.c(60), this.dp(1), [this.dp(4), this.dp(5)]);
    const bw = step * 0.34;
    values.forEach((v, i) => {
      const local = this.stage(0.05 + i * 0.07, 0.35 + i * 0.07), x = left + step * i, bh = (bottom - top) * v * local;
      this.rr(x - bw / 2, bottom - bh, x + bw / 2, bottom, this.dp(3), this.c(28));
    });
    const lp = this.stage(0.2, 1), drawn = (n - 1) * lp, full = clamp(Math.floor(drawn), 0, n - 1);
    const x = this.ctx;
    x.beginPath(); x.moveTo(left, bottom - (bottom - top) * values[0]);
    for (let i = 1; i <= full; i++) x.lineTo(left + step * i, bottom - (bottom - top) * values[i]);
    let hx = left + step * full, hy = bottom - (bottom - top) * values[full];
    const part = drawn - full;
    if (part > 0 && full < n - 1) { hx += (left + step * (full + 1) - hx) * part; hy += (bottom - (bottom - top) * values[full + 1] - hy) * part; x.lineTo(hx, hy); }
    this.stroke(this.c(255), this.dp(2.6)); x.save(); x.shadowColor = this.c(140); x.shadowBlur = this.dp(10); x.stroke(); x.restore();
    this.circle(hx, hy, this.dp(4.5), this.c(255));
    this.circle(hx, hy, this.dp(9) * (0.6 + 0.4 * lp), this.c(60));
    this.label('LAST 7 DAYS', left + (right - left) / 2, bottom + this.dp(20), 110, 9.5);
  }

  drawStreak() {
    const { w, h } = this, cols = 10, rows = 3, left = w * 0.12, right = w * 0.88, cell = (right - left) / cols, dotR = cell * 0.22, gt = h * 0.46;
    const total = cols * rows, filled = total * this.progress;
    for (let i = 0; i < total; i++) {
      const cx = left + cell * (i % cols) + cell / 2, cy = gt + cell * Math.floor(i / cols) + cell / 2, local = clamp(filled - i, 0, 1);
      this.circle(cx, cy, dotR, this.c(18));
      if (local > 0) this.circle(cx, cy, dotR * (0.4 + 0.6 * local), this.c(235 * local));
    }
    this.text(String(Math.round(total * this.progress)), w / 2, gt - this.dp(26), this.c(255), this.sp(52), { bold: true });
    this.label('DAYS IN A ROW', w / 2, gt - this.dp(10), 120, 9.5);
  }

  drawGestures() {
    const { w, h } = this, left = w * 0.10, right = w * 0.74, y = h * 0.36, tx = left + this.dp(90);
    const one = this.stage(0.02, 0.16), two = this.stage(0.24, 0.40), three = this.stage(0.48, 0.66), hold = this.stage(0.72, 1);
    const deleted = three > 0.55;
    const rowAlpha = deleted && hold <= 0 ? (1 - this.stage(0.60, 0.70)) * 150 : 150;
    if (rowAlpha > 0 || hold > 0) {
      const lift = this.dp(10) * hold, alpha = hold > 0 ? 150 : rowAlpha;
      if (hold > 0) this.rr(left - this.dp(10), y - lift - this.dp(20), right + this.dp(10), y - lift + this.dp(20), this.dp(12), this.c(26 * hold));
      this.row(left, right, y - lift, alpha);
      if (hold > 0) for (let l = 0; l < 3; l++) { const gy = y - lift - this.dp(5) + this.dp(5) * l; this.line(right + this.dp(14), gy, right + this.dp(30), gy, this.c(150 * hold), this.dp(1.6)); }
      if ((one > 0 && !deleted) || hold > 0) this.tick(left + this.dp(13), y - this.dp(10) * hold, hold > 0 ? 1 : one);
    }
    if (two > 0 && !deleted) {
      const ct = y + this.dp(28) - this.dp(8) * two;
      this.rr(left, ct, right + this.dp(10), ct + this.dp(52), this.dp(10), this.c(30 * two));
      this.rr(left + this.dp(12), ct + this.dp(14), left + this.dp(96), ct + this.dp(20), this.dp(3), this.c(120 * two));
      this.rr(left + this.dp(12), ct + this.dp(30), left + this.dp(150), ct + this.dp(35), this.dp(3), this.c(70 * two));
    }
    const [lab, ls] = hold > 0 ? ['DRAG', hold] : three > 0 ? ['3x', three] : two > 0 ? ['2x', two] : one > 0 ? ['1x', one] : ['', 0];
    if (ls > 0) this.text(lab, tx + this.dp(34), y - this.dp(24), this.c(235 * Math.min(1, ls)), this.sp(13), { bold: true });
    this.ripple(tx, y, one); this.ripple(tx, y, two); this.ripple(tx, y, three);
    this.touch(tx, y - this.dp(10) * hold, hold > 0 || three > 0 || two > 0 || one > 0 ? 1 : 0, hold);
    [['1 CLICK · DONE', one], ['2 CLICKS · DETAILS', two], ['3 CLICKS · GONE', three], ['DRAG · REORDER', hold]].forEach(([t, s], i) => {
      if (s > 0) this.caption(t, h * 0.86 - this.dp(15) * (3 - i), 200 * s);
    });
  }

  drawNavigate() {
    const { w, h } = this, tabs = 6, bw = w * 0.9, bl = (w - bw) / 2, slot = bw / tabs, by = h * 0.66;
    const swipe = this.stage(0.05, 0.45), drag = this.stage(0.55, 1);
    const st = h * 0.1, sh = this.dp(84), sw = bw * 0.62, cl = (w - sw) / 2, travel = sw + this.dp(16);
    for (let i = 0; i <= 1; i++) {
      const ol = cl + i * travel - travel * swipe;
      this.rr(ol, st, ol + sw, st + sh, this.dp(12), this.c(i === 0 ? 30 + 100 * (1 - swipe) : 30 + 100 * swipe));
    }
    if (swipe > 0 && swipe < 1) {
      // Two fingers on the touchpad, sweeping the way the page goes.
      const fx = cl + sw * 0.75 - travel * swipe, fy = st + sh / 2;
      this.touch(fx - this.dp(12), fy, 1); this.touch(fx + this.dp(12), fy, 1);
    }
    for (let i = 0; i < tabs; i++) {
      const cx = bl + slot * i + slot / 2;
      this.rr(cx - slot * 0.28, by - this.dp(4), cx + slot * 0.28, by + this.dp(4), this.dp(4), this.c(i === 2 ? 210 : 90));
    }
    if (drag > 0) {
      // Clicking a page's name jumps straight to it.
      const target = bl + slot * 4 + slot / 2;
      this.rr(target - slot * 0.34, by - this.dp(11), target + slot * 0.34, by + this.dp(11), this.dp(9), this.c(30 * drag));
      this.touch(target, by, 1, drag);
      this.ripple(target, by, this.stage(0.6, 0.9));
    }
    this.caption(drag > 0 ? 'CLICK A NAME · JUMP THERE' : 'TWO FINGERS ON THE TOUCHPAD · CHANGE PAGE', h * 0.9, 210);
  }

  drawRecord() {
    const { w, h } = this, cx = w / 2, cy = h * 0.56, radius = this.dp(34);
    const press = this.stage(0.02, 0.18), stop = this.stage(0.62, 0.8);
    this.arc(cx, cy, radius, 0, 360, this.c(28), this.dp(6));
    this.arc(cx, cy, radius, -90, 360 * this.stage(0.06, 0.92), this.c(240), this.dp(6));
    // The laptop's record button: click to start, click again to send, Esc to throw it away.
    if (stop > 0) this.rr(cx - this.dp(9), cy - this.dp(9), cx + this.dp(9), cy + this.dp(9), this.dp(3), this.c(235));
    else this.circle(cx, cy, this.dp(14), this.c(235));
    this.touch(cx, cy, press > 0 && press < 1 ? 1 : 0, press);
    this.touch(cx, cy, stop > 0 && stop < 1 ? 1 : 0, stop);
    this.ripple(cx, cy, this.stage(0.64, 0.86));
    this.caption(stop > 0.3 ? 'CLICK AGAIN · SEND  ·  ESC · BIN IT' : 'CLICK · RECORD', h * 0.9, 215);
  }

  drawIdeas() {
    const { w, h } = this, left = w * 0.16, right = w * 0.84;
    let y = h * 0.14;
    const cover = this.stage(0.02, 0.22);
    this.rr(left, y, right, y + this.dp(40) * cover, this.dp(8), this.c(40 * cover));
    y += this.dp(40) * cover + this.dp(14);
    const title = this.stage(0.18, 0.36);
    this.rr(left, y, left + (right - left) * 0.62 * title, y + this.dp(11), this.dp(4), this.c(235 * title));
    y += this.dp(26);
    [0.34, 0.46, 0.58, 0.70].forEach((from, i) => {
      const local = this.stage(from, from + 0.16);
      if (local <= 0) return;
      const ry = y + this.dp(22) * i;
      if (i === 1) {
        this.rr(left, ry - this.dp(5), left + this.dp(10), ry + this.dp(5), this.dp(2), this.c(150 * local), this.dp(1.4));
        this.rr(left + this.dp(18), ry - this.dp(3), left + (right - left) * 0.7 * local, ry + this.dp(3), this.dp(3), this.c(120 * local));
      } else if (i === 3) {
        for (let b = 0; b < 9; b++) {
          const bx = left + this.dp(4) + b * this.dp(9), amp = this.dp(4) + this.dp(7) * Math.abs(Math.sin(b * 1.1));
          this.line(bx, ry - amp * local, bx, ry + amp * local, this.c(190 * local), this.dp(2));
        }
      } else {
        this.rr(left, ry - this.dp(3), left + (right - left) * (i === 0 ? 0.92 : 0.78) * local, ry + this.dp(3), this.dp(3), this.c(110 * local));
      }
    });
    this.caption('COVER · TEXT · TO-DO · VOICE', h * 0.9, 200);
  }

  drawBooks() {
    const { w, h } = this, cy = h * 0.52, bw = this.dp(46), gap = this.dp(16), sl = (w - (bw * 3 + gap * 2)) / 2;
    for (let i = 0; i < 3; i++) {
      const local = this.stage(0.04 + i * 0.12, 0.30 + i * 0.12);
      if (local <= 0) continue;
      const bh = this.dp(96) * (i === 1 ? 1 : 0.84), le = sl + (bw + gap) * i, top = cy - bh / 2;
      this.rr(le, top, le + bw, top + bh, this.dp(5), this.c(110 * local), this.dp(1.6));
      if (i === 1) {
        const read = this.stage(0.42, 0.9);
        this.rr(le + this.dp(3), top + bh - (bh - this.dp(6)) * read + this.dp(3), le + bw - this.dp(3), top + bh - this.dp(3), this.dp(3), this.c(200));
        this.text(`${Math.round(100 * read)}%`, le + bw / 2, top - this.dp(12), this.c(235), this.sp(13), { bold: true });
      }
    }
    this.caption('WHAT YOU READ, COUNTED', h * 0.88, 200);
  }

  drawMoney() {
    const { w, h } = this, cx = w / 2, typed = this.stage(0.06, 0.62), digits = ['2', '4', '.', '9', '0'];
    const shown = clamp(Math.floor(digits.length * typed), 0, digits.length);
    this.text('−$' + (digits.slice(0, shown).join('') || '0'), cx, h * 0.32, this.c(240), this.sp(34), { bold: true });
    const gap = this.dp(46), top = h * 0.5, pressed = Math.floor(typed * digits.length) % 9;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const i = r * 3 + c, kx = cx + (c - 1) * gap, ky = top + r * this.dp(34), lit = i === pressed && typed > 0 && typed < 1;
      this.circle(kx, ky, lit ? this.dp(9) : this.dp(3.4), this.c(lit ? 220 : 70));
      if (lit) this.ripple(kx, ky, (typed * digits.length) % 1);
    }
    this.caption('AN EXPENSE IN THREE CLICKS', h * 0.9, 205);
  }

  drawHistory() {
    const { w, h } = this, cols = 26, rows = 7, cell = this.dp(9), gap = this.dp(3), gw = cols * cell + (cols - 1) * gap, gl = (w - gw) / 2, gt = h * 0.28;
    const open = this.stage(0.15, 0.9), vis = 2 + (cols - 2) * open;
    for (let c = 0; c < cols; c++) {
      const reveal = clamp(vis - c, 0, 1);
      if (reveal <= 0) continue;
      for (let r = 0; r < rows; r++) {
        const seed = (c * 7 + r * 13) % 11, x = gl + c * (cell + gap), y = gt + r * (cell + gap);
        this.rr(x, y, x + cell, y + cell, this.dp(2), this.c((seed > 3 ? 30 + seed * 18 : 22) * reveal));
      }
    }
    const ex = gl + Math.min(vis, cols) * (cell + gap) - gap;
    this.line(ex, gt - this.dp(10), ex, gt + rows * (cell + gap), this.c(120), this.dp(1.4), [this.dp(3), this.dp(4)]);
    this.label('7 DAYS', gl, gt - this.dp(14), 150, 9.5, 'left');
    this.label('EVERY DAY SINCE DAY ONE', gl + gw, gt - this.dp(14), 60 + 160 * open, 9.5, 'right');
    this.caption('FULL HISTORY', h * 0.86, 210);
  }

  drawMirror() {
    const { w, h } = this, fh = h * 0.52, fw = fh * 0.8, cx = w / 2, top = h * 0.08, appear = this.stage(0.02, 0.3);
    this.rr(cx - fw / 2, top, cx + fw / 2, top + fh, this.dp(6), this.c(190 * appear), this.dp(1.6));
    const face = this.stage(0.24, 0.56);
    if (face > 0) {
      const hy = top + fh * 0.38, hr = fw * 0.18;
      this.circle(cx, hy, hr * face, this.c(150 * face), this.dp(1.6));
      const x = this.ctx;
      const rx = fw * 0.36, ryy = (hr * 3.2 - hr * 0.9) / 2, ecy = hy + hr * 0.9 + ryy;
      x.beginPath(); x.ellipse(cx, ecy, rx, ryy, 0, 200 * Math.PI / 180, 340 * Math.PI / 180); this.stroke(this.c(150 * face), this.dp(1.6)); x.stroke();
    }
    const count = this.stage(0.5, 1);
    if (count > 0) {
      this.text(String(Math.round(365 - 245 * count)), cx, top + fh + this.dp(38), this.c(240 * count), this.sp(26), { bold: true });
      this.caption('DAYS TO THE DEADLINE YOU SET', top + fh + this.dp(58), 190 * count);
    }
  }

  drawCheatsheet() {
    const { w, h } = this;
    const rows = [['1 CLICK', 'complete'], ['2 CLICKS', 'details'], ['3 CLICKS', 'delete'], ['DRAG', 'reorder'], ['TWO FINGERS', 'change page'], ['RIGHT-CLICK', 'every menu']];
    const left = w * 0.14, right = w * 0.86, top = h * 0.16, step = (h * 0.66) / rows.length;
    rows.forEach(([g, m], i) => {
      const local = this.stage(0.05 + i * 0.13, 0.28 + i * 0.13);
      if (local <= 0) return;
      const y = top + step * i + step / 2;
      this.text(g, left, y, this.c(235 * local), this.sp(11), { align: 'left', spacing: 0.14 });
      this.text(m, right, y, this.c(150 * local), this.sp(11), { align: 'right', spacing: 0.02 });
      this.line(left, y + this.dp(9), left + (right - left) * local, y + this.dp(9), this.c(40 * local), this.dp(1));
    });
  }

  drawWidget() {
    // On the laptop the widget is THE ISLAND: the pill at the top of the screen, over every program.
    const { w, h } = this, left = w * 0.08, right = w * 0.92, wt = h * 0.06, wb = h * 0.40, appear = this.stage(0, 0.2);
    this.card(left, wt, right, wb, 255 * appear);
    this.label('THE ISLAND · ALT+Q', left + this.dp(14), wt + this.dp(20), 230 * appear, 10, 'left', true);
    this.label('→ TODAY', right - this.dp(14), wt + this.dp(20), 140 * appear, 8.5, 'right');
    const gap = this.dp(6), bt = wt + this.dp(32), bb = wb - this.dp(10), bw = ((right - left) - this.dp(20) - gap * 2) / 3, tap = this.stage(0.22, 0.36);
    ['IDEA (I)', 'VOICE (V)', 'DICTATE (D)'].forEach((l, i) => {
      const bl = left + this.dp(10) + (bw + gap) * i, pressed = i === 0 && tap > 0 && tap < 1;
      this.rr(bl, bt, bl + bw, bb, this.dp(8), this.c(pressed ? 60 : 22));
      this.rr(bl, bt, bl + bw, bb, this.dp(8), this.c(110 * appear), this.dp(1));
      this.label(l, bl + bw / 2, (bt + bb) / 2 + this.sp(3.5), 230 * appear, 9, 'center', true);
    });
    const wx = left + this.dp(10) + bw / 2, wy = (bt + bb) / 2;
    this.touch(wx, wy, tap > 0.01 && tap < 0.99 ? 1 : 0, tap);
    this.ripple(wx, wy, this.stage(0.30, 0.5));
    const pt = h * 0.48, pb = h * 0.96, page = this.stage(0.34, 0.5);
    if (page <= 0) return;
    this.card(left, pt, right, pb, 255 * page);
    const d = new Date();
    this.label(d.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase(), left + this.dp(14), pt + this.dp(22), 220 * page, 10, 'left', true);
    const rs = (pb - pt - this.dp(36)) / 3.2;
    for (let i = 0; i < 3; i++) {
      const local = this.stage(0.46 + i * 0.14, 0.62 + i * 0.14);
      if (local <= 0) continue;
      const y = pt + this.dp(40) + rs * i + rs / 2, dy = (1 - local) * -this.dp(18), a = 230 * local, box = this.dp(8), bx = left + this.dp(16);
      if (i < 2) {
        this.rr(bx, y + dy - box, bx + box * 2, y + dy + box, this.dp(3), this.c(a), this.dp(1.4));
        const ll = bx + box * 2 + this.dp(12);
        this.rr(ll, y + dy - this.dp(3.5), ll + (right - left) * (0.5 - i * 0.12), y + dy + this.dp(3.5), this.dp(3), this.c(a * 0.6));
      } else {
        this.rr(bx, y + dy - this.dp(11), right - this.dp(16), y + dy + this.dp(11), this.dp(11), this.c(a * 0.6), this.dp(1.2));
        for (let b = 0; b < 5; b++) { const hh = this.dp(3) + this.dp(5) * ((b * 7) % 5) / 4; this.rr(bx + this.dp(12) + b * this.dp(4), y + dy - hh, bx + this.dp(14) + b * this.dp(4), y + dy + hh, 0, this.c(a)); }
        this.label('VOICE NOTE · 0:15', bx + this.dp(40), y + dy + this.sp(3), a * 0.7, 8.5, 'left');
      }
    }
  }

  drawWatch() {
    const { w, h } = this, cy = h * 0.48, wx = w * 0.22, face = Math.min(w * 0.24, h * 0.42), appear = this.stage(0, 0.2);
    this.rr(wx - face * 0.32, cy - face * 1.05, wx + face * 0.32, cy + face * 1.05, this.dp(6), this.c(28 * appear));
    this.rr(wx - face / 2, cy - face / 2, wx + face / 2, cy + face / 2, face * 0.26, this.c(20 * appear));
    this.rr(wx - face / 2, cy - face / 2, wx + face / 2, cy + face / 2, face * 0.26, this.c(220 * appear), this.dp(1.8));
    const pulse = this.stage(0.1, 0.5), pl = wx - face * 0.38, pw = face * 0.76, x = this.ctx;
    const pts = [[0, 0], [0.28, 0], [0.36, -0.28], [0.44, 0.22], [0.52, -0.05], [0.62, 0], [1, 0]];
    x.beginPath(); let started = false;
    for (const [px, py] of pts) { if (px > pulse) break; const X = pl + pw * px, Y = cy + face * 0.42 * py; if (!started) x.moveTo(X, Y); else x.lineTo(X, Y); started = true; }
    this.stroke(this.c(245), this.dp(2)); x.stroke();
    this.label('58 BPM', wx, cy + face * 0.34, 200 * this.stage(0.3, 0.5), 7.5, 'center', true);
    const travel = this.stage(0.3, 0.62), fx = wx + face * 0.6, tx = w * 0.44;
    for (let d = 0; d < 3; d++) { const t = clamp(travel * 1.4 - d * 0.2, 0, 1); if (t <= 0 || t >= 1) continue; this.circle(fx + (tx - fx) * t, cy - this.dp(6) + d * this.dp(6), this.dp(2.6), this.c(220 * (1 - Math.abs(t - 0.5) * 2))); }
    const cl = w * 0.46, cr = w * 0.94, ct = h * 0.10, cb = h * 0.90, card = this.stage(0.2, 0.4);
    this.card(cl, ct, cr, cb, 255 * card);
    this.label('GARMIN', cl + this.dp(12), ct + this.dp(20), 230 * card, 10, 'left', true);
    const segT = ct + this.dp(30), segH = this.dp(18), segW = (cr - cl - this.dp(24)) / 3, thumb = this.stage(0.45, 0.62), tl = cl + this.dp(12) + segW * thumb;
    this.rr(tl, segT, tl + segW, segT + segH, segH / 2, this.c(255 * card));
    ['DAY', 'WEEK', 'MONTH'].forEach((s, i) => { const on = Math.abs(thumb - i) < 0.5; this.text(s, cl + this.dp(12) + segW * i + segW / 2, segT + segH / 2 + this.sp(2.6), on ? this.bg() : this.c(150 * card), this.sp(7.5), { spacing: 0.14 }); });
    const bb = cb - this.dp(26), bt = segT + segH + this.dp(18), slot = (cr - cl - this.dp(24)) / 7;
    [0.55, 0.8, 0.42, 0.95, 0.66, 0.3, 0.74].forEach((hh, i) => {
      const g = this.stage(0.55 + i * 0.05, 0.8 + i * 0.03); if (g <= 0) return;
      const bx = cl + this.dp(12) + slot * i + slot * 0.22;
      this.rr(bx, bb - (bb - bt) * hh * g, bx + slot * 0.56, bb, this.dp(2.5), this.c(i === 6 ? 255 : 150));
    });
    const goal = this.stage(0.7, 0.9);
    if (goal > 0) { const gy = bb - (bb - bt) * 0.7; this.line(cl + this.dp(12), gy, cr - this.dp(12), gy, this.c(120 * goal), this.dp(1), [this.dp(3), this.dp(3)]); }
    this.label('STEPS · SLEEP · HRV · VO₂', (cl + cr) / 2, cb - this.dp(9), 160 * this.stage(0.8, 1), 7);
  }

  drawPill() {
    // The laptop's version of the floating pill: the title-bar Focus pill and the task-row timer.
    const { w, h } = this, pw = Math.min(w * 0.62, h * 0.56), pl = w / 2 - pw / 2, pr = pl + pw, pt = h * 0.04, pb = h * 0.96;
    this.card(pl, pt, pr, pb, 200, this.dp(22));
    const r1 = pt + (pb - pt) * 0.42, r2 = r1 + this.dp(34);
    this.row(pl + this.dp(12), pr - this.dp(44), r1, 150);
    this.row(pl + this.dp(12), pr - this.dp(44), r2, 80);
    const px = pr - this.dp(24), press = this.stage(0.08, 0.22), x = this.ctx;
    if (this.progress >= 0.2) this.rr(px - this.dp(5), r1 - this.dp(5), px + this.dp(5), r1 + this.dp(5), this.dp(1.5), this.c(240));
    else { x.beginPath(); x.moveTo(px - this.dp(4), r1 - this.dp(6)); x.lineTo(px + this.dp(6), r1); x.lineTo(px - this.dp(4), r1 + this.dp(6)); x.closePath(); x.fillStyle = this.c(220); x.fill(); }
    this.touch(px, r1, press > 0.01 && press < 0.99 ? 1 : 0, press);
    this.ripple(px, r1, this.stage(0.18, 0.36));
    const pin = this.stage(0.24, 0.36);
    if (pin > 0) {
      const w2 = this.dp(62), h2 = this.dp(20), xx = pr - this.dp(10) - w2, yy = pt + this.dp(4);
      this.rr(xx, yy, xx + w2, yy + h2, h2 / 2, this.bg());
      this.rr(xx, yy, xx + w2, yy + h2, h2 / 2, this.c(255 * pin), this.dp(1.4));
      this.circle(xx + this.dp(9), yy + h2 / 2, this.dp(3), `rgba(255,69,58,${pin})`);
      const s = 12 + Math.floor(this.progress * 40);
      this.label(`00:${String(s % 60).padStart(2, '0')}`, xx + w2 * 0.58, yy + h2 / 2 + this.sp(3), 240 * pin, 8.5, 'center', true);
    }
    const bell = this.stage(0.4, 0.6);
    if (bell > 0) {
      const bx = w / 2, by = pb - this.dp(44);
      x.beginPath(); x.moveTo(bx - this.dp(9), by + this.dp(6)); x.quadraticCurveTo(bx - this.dp(9), by - this.dp(11), bx, by - this.dp(11)); x.quadraticCurveTo(bx + this.dp(9), by - this.dp(11), bx + this.dp(9), by + this.dp(6)); x.closePath();
      this.stroke(this.c(220 * bell), this.dp(1.8)); x.stroke();
      const sl = this.stage(0.55, 0.72);
      this.line(bx - this.dp(12), by - this.dp(14), bx - this.dp(12) + this.dp(24) * sl, by - this.dp(14) + this.dp(24) * sl, this.c(220 * bell), this.dp(1.8));
      this.label('SILENT FOCUS', bx, by + this.dp(24), 170 * bell, 8);
    }
  }

  drawClean() {
    const { w, h } = this, cx = w / 2, broke = this.stage(0.5, 0.6), frozen = this.progress >= 0.58, secs = 8 + Math.floor(this.progress * 30);
    this.label(frozen ? 'BACK TO ZERO' : 'YOU HAVE BEEN FREE FOR', cx, h * 0.18, 150, 9);
    this.text(frozen ? '0s' : `41d 03h 12m ${String(secs % 60).padStart(2, '0')}s`, cx, h * 0.36, this.c(255), this.sp(28), { bold: true });
    this.label('BEST RUN: 41D', cx, h * 0.46, 120, 8.5);
    const bt = h * 0.60, bh = this.dp(34), bw = w * 0.38, lb = cx - bw - this.dp(6), rb = cx + this.dp(6);
    this.card(lb, bt, lb + bw, bt + bh, frozen ? 90 : 255, bh / 2);
    this.label('I BROKE IT', lb + bw / 2, bt + bh / 2 + this.sp(3.5), frozen ? 110 : 240, 9, 'center', true);
    const on = this.stage(0.66, 0.82);
    this.rr(rb, bt, rb + bw, bt + bh, bh / 2, this.c(255 * on));
    this.rr(rb, bt, rb + bw, bt + bh, bh / 2, this.c(on > 0 ? 255 : 60), this.dp(1.2));
    this.text('START THE COUNT', rb + bw / 2, bt + bh / 2 + this.sp(3.5), on > 0.5 ? this.bg() : this.c(90), this.sp(9), { bold: true, spacing: 0.14 });
    const tx = lb + bw / 2, ty = bt + bh / 2;
    this.touch(tx, ty, broke > 0.01 && broke < 0.99 ? 1 : 0, broke);
    this.ripple(tx, ty, this.stage(0.56, 0.76));
    this.label('NOTHING COUNTS UNTIL YOU START IT', cx, h * 0.86, 180 * this.stage(0.78, 1), 8.5);
  }
}
