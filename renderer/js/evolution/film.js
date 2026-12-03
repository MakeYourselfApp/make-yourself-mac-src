// THE FILM - one pure function of time: film.draw(ctx, w, h, t). The phone's EvolutionFilm, cut
// for cut - keep the two in step.
//
// The same object paints the player and every frame of the exported MP4, so what you watch is
// exactly what you save. The cut:
//  0. COLD OPEN the photos strobe past, faster and faster, and burn out to white.
//  1. TITLE     black, "YOUR EVOLUTION", the span ("6 MONTHS") SLAMS in, the count of photos.
//  2. TIMELAPSE every photo, oldest first, with a DAY counter and date, on a speed ramp: slow at
//               both ends, tearing through the middle. The counter punches on every readable cut.
//  3. THEN/NOW  day 1 and the latest in one frame; the divider slams to the middle, then sweeps
//               across both halves.
//  4. PROOF     what you did: your own typed results first, then what the app measured. White
//               type on black, each card thrown out to the left as it leaves.
//  5. END       the latest photo, sharp; "DAY 214." lands under the face, KEEP GOING is typed out.
//
// THE USER'S RULES, all three from watching it on the phone:
//  - a photo is NEVER zoomed or cropped: whole, at its own 3:4 shape, in the middle of the frame;
//  - what is around it is plain BLACK - no blurred copy of the photo, and none behind the proof;
//  - type lands in WHITE only - no red / cyan split ghost (it read as a TikTok effect).
// Sizes are in units of the width / 1080, so the 1080x1920 export and any player size match.
import { dayNumber, dateText, spanText, photosText, src } from './store.js';
import { display } from './achievements.js';

const FONT = '"Make Yourself Sans", "Segoe UI", sans-serif';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = x => { const v = clamp(x, 0, 1); return v * v * (3 - 2 * v); };
const easeOutCubic = x => 1 - Math.pow(1 - x, 3);
const easeInCubic = x => x * x * x;
const alphaIn = (t, delay, dur) => ease((t - delay) / dur);
/** 1 at [t0], falling to 0 over [dur]; 0 before it. The shape of every flash and shake. */
const hit = (t, t0, dur) => (t < t0 ? 0 : clamp(1 - (t - t0) / dur, 0, 1));
/** Past the mark and back: what makes a thing look thrown rather than slid. */
const back = x => { const v = clamp(x, 0, 1) - 1, k = 2.2; return v * v * ((k + 1) * v + k) + 1; };

/** When, inside its chapter, the big type lands (ms). */
const TITLE_SLAM = 240, NUMBER_SLAM = 200;

/** Short text stays one line; a sentence becomes up to four balanced lines, broken at spaces. */
function wrapHeadline(s) {
  if (s.length <= 14 || !s.includes(' ')) return [s];
  const perLine = Math.max(14, Math.floor((s.length + 3) / 4) + 2);
  const out = [];
  let line = '';
  for (const word of s.split(' ').filter(Boolean)) {
    if (line && line.length + 1 + word.length > perLine && out.length < 3) { out.push(line); line = ''; }
    line += (line ? ' ' : '') + word;
  }
  if (line) out.push(line);
  return out;
}

export class Film {
  constructor(photos, achievements, source) {
    this.photos = photos;
    this.ach = achievements;
    this.source = source;
    const f = photos[0], l = photos[photos.length - 1];
    this.spanDays = dayNumber(f, l);
    this.spanLabel = spanText(this.spanDays).toUpperCase();
    this.sPhotos = photosText(photos.length).toUpperCase();
    this.sDates = `${dateText(f.takenAt)}  —  ${dateText(l.takenAt)}`;
    this.sIn = `IN ${this.spanLabel}`;
    this.sEndDay = `DAY ${this.spanDays}.`;
    this.sNow = `DAY ${this.spanDays}`;
    this.sKeep = 'KEEP GOING.';
    this.dayNumbers = photos.map(p => dayNumber(f, p));
    this.dates = photos.map(p => dateText(p.takenAt));

    // Timeline
    this.coldMs = 900;                              // the cold open
    this.introMs = 2400 + this.coldMs;
    this.perFrameMs = clamp(Math.floor(16000 / photos.length), 40, 520);
    this.firstHoldMs = 900; this.lastHoldMs = 1300;
    this.thenNowMs = photos.length >= 2 ? 3600 : 0;
    this.achIntroMs = achievements.length ? 1700 : 0;
    this.achMs = 2500;
    this.outroMs = 5200;
    this.dissolve = this.perFrameMs >= 140;
    // THE SPEED RAMP: slow enough to read at both ends, tearing through the middle. Same total
    // length as an even pace would give - the time is only moved to where it is looked at.
    const n = photos.length;
    const weights = photos.map((_, i) => { if (n < 6) return 1; const edge = Math.abs(2 * i / (n - 1) - 1); return 0.5 + 2.2 * edge * edge; });
    const mean = weights.reduce((a, b) => a + b, 0) / n;
    this.frameStarts = []; this.frameLens = [];
    let acc = 0;
    photos.forEach((_, i) => {
      this.frameStarts[i] = acc;
      this.frameLens[i] = Math.max(33, Math.floor(this.perFrameMs * weights[i] / mean)) + (i === 0 ? this.firstHoldMs : 0) + (i === n - 1 ? this.lastHoldMs : 0);
      acc += this.frameLens[i];
    });
    this.lapseMs = acc;
    this.lapseStart = this.introMs - 500;          // the first frame fades in under the titles
    this.thenNowStart = this.lapseStart + this.lapseMs;
    this.achIntroStart = this.thenNowStart + this.thenNowMs;
    this.achStart = this.achIntroStart + this.achIntroMs;
    this.outroStart = this.achStart + this.achMs * achievements.length;
    this.durationMs = this.outroStart + this.outroMs;
    this.chapters = [0, this.lapseStart, this.thenNowStart, this.achIntroStart, this.outroStart];
  }

  get last() { return this.photos.length - 1; }

  /** Which photo is on screen at [t] - the player and the exporter load ahead from here. */
  frameIndexAt(t) {
    const lt = t - this.lapseStart;
    if (lt < 0) return 0;
    if (lt >= this.lapseMs) return this.last;
    let lo = 0, hi = this.last;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.frameStarts[mid] <= lt) lo = mid; else hi = mid - 1; }
    return lo;
  }

  /** The frames [t] needs on screen. The cold open strobes the first six and the last. */
  framesAt(t) {
    const i = this.frameIndexAt(t);
    const need = [i, Math.min(i + 1, this.last), 0, this.last];
    if (t < this.coldMs) for (let k = 0; k < Math.min(this.photos.length, 6); k++) need.push(k);
    return [...new Set(need)];
  }

  draw(c, w, h, t) {
    const u = w / 1080;
    c.save();
    c.fillStyle = '#000';
    c.fillRect(0, 0, w, h);
    const k = this.shakeAt(t);
    if (k > 0) c.translate(Math.sin(t * 0.085) * 16 * u * k, Math.cos(t * 0.12) * 11 * u * k);
    if (t < this.lapseStart) { if (t < this.coldMs) this.coldOpen(c, w, h, t); else this.introTitles(c, w, h, u, t); }
    else if (t < this.thenNowStart) { this.lapse(c, w, h, u, t - this.lapseStart); if (t < this.introMs) this.introTitles(c, w, h, u, t); }
    else if (t < this.achIntroStart) this.thenNow(c, w, h, u, t - this.thenNowStart);
    else if (t < this.achStart) this.achIntro(c, w, h, u, t - this.achIntroStart);
    else if (t < this.outroStart) {
      const i = clamp(Math.floor((t - this.achStart) / this.achMs), 0, this.ach.length - 1);
      this.achievement(c, w, h, u, i, t - this.achStart - i * this.achMs);
    } else this.outro(c, w, h, u, t - this.outroStart);
    c.restore();
  }

  /** How hard the frame is shaking at [t] (0..1): it does for a moment after every hit. */
  shakeAt(t) {
    let k = hit(t, this.coldMs + TITLE_SLAM, 320);
    k = Math.max(k, hit(t, this.lapseStart + this.frameStarts[this.last], 260) * 0.7);
    if (this.thenNowMs > 0) k = Math.max(k, hit(t, this.thenNowStart + 620, 300));
    if (this.ach.length && t >= this.achStart && t < this.outroStart) k = Math.max(k, hit((t - this.achStart) % this.achMs, NUMBER_SLAM, 280) * 0.8);
    return Math.max(k, hit(t, this.outroStart + 1500, 340));
  }

  // ---- 0. Cold open ----
  coldOpen(c, w, h, t) {
    const p = t / this.coldMs;
    const step = Math.max(34, Math.floor(130 - 95 * p));       // accelerating
    const beat = Math.floor(t / step);
    const pool = Math.min(this.photos.length, 6);
    const i = beat % (pool + 1) === pool ? this.last : beat % pool;
    const b = this.source.frame(i);
    if (b) this.photo(c, b, w, h, 0.85);
    this.flash(c, w, h, (1 - (t % step) / step) * (0.30 + 0.45 * p));
    // the last beat burns out to white, and the title comes out of it
    this.flash(c, w, h, ease((t - (this.coldMs - 160)) / 160));
  }

  // ---- 1. Title ----
  introTitles(c, w, h, u, t0) {
    const t = t0 - this.coldMs, introMs = this.introMs - this.coldMs;
    // Everything fades out over the last 600 ms, while the first photo fades in under it.
    const out = 1 - ease((t - (introMs - 600)) / 600);
    if (t > introMs - 500) this.rect(c, w, h, `rgba(0,0,0,${out * 0.85})`);
    const cx = w / 2, cy = h * 0.46;
    // The eyebrow's letters close in from far apart; the span SLAMS; the facts snap in under it.
    const track = 0.3 + 0.9 * (1 - easeOutCubic(clamp((t - 60) / 520, 0, 1)));
    this.centered(c, 'YOUR EVOLUTION', cx, cy - 150 * u, 30 * u, 700, track, alphaIn(t, 60, 300) * out * 0.75, w);
    this.slam(c, this.spanLabel, cx, cy + 40 * u, 150 * u, -0.01, out, w, t, TITLE_SLAM);
    this.ring(c, cx, cy - 10 * u, u, (t - TITLE_SLAM) / 620, w);
    const drop = (1 - back((t - 620) / 380)) * 46 * u;
    this.centered(c, this.sPhotos, cx, cy + 140 * u + drop, 30 * u, 700, 0.22, alphaIn(t, 620, 260) * out * 0.8, w);
    this.centered(c, this.sDates, cx, cy + 195 * u + drop * 1.4, 28 * u, 400, 0.02, alphaIn(t, 760, 300) * out * 0.6, w);
    this.flash(c, w, h, hit(t, 0, 220) * 0.9);                  // out of the cold open's white
    this.flash(c, w, h, hit(t, TITLE_SLAM, 170) * 0.55);
  }

  // ---- 2. Timelapse ----
  lapse(c, w, h, u, lt) {
    const i = this.frameIndexAt(lt + this.lapseStart);
    const frameLen = this.frameLens[i];
    const into = lt - this.frameStarts[i];
    const fadeIn = i === 0 ? ease(lt / 600) : 1;
    const b = this.source.frame(i);
    if (b) this.photo(c, b, w, h, fadeIn);
    if (this.dissolve && i < this.last) {
      const xf = Math.min(this.perFrameMs * 0.4, frameLen * 0.45), start = frameLen - xf;
      if (into > start) { const n = this.source.frame(i + 1); if (n) this.photo(c, n, w, h, clamp((into - start) / xf, 0, 1)); }
    }
    this.scrims(c, w, h);
    const a = i === 0 ? ease((lt - 200) / 600) : 1;
    const left = 72 * u, top = h * 0.12;
    this.label(c, 'DAY', left, top + 30 * u, 28 * u, 700, 0.3, a * 0.75);
    // The counter punches on every cut that is slow enough to see - and the cut itself blinks.
    const readable = frameLen >= 150 && i > 0;
    const pop = readable ? 1 + 0.16 * hit(into, 0, 150) : 1;
    c.save();
    c.translate(left, top + 200 * u); c.scale(pop, pop); c.translate(-left, -(top + 200 * u));
    this.label(c, String(this.dayNumbers[i]), left - 6 * u, top + 200 * u, 190 * u, 700, -0.03, a);
    c.restore();
    this.label(c, this.dates[i], left, top + 260 * u, 32 * u, 400, 0.02, a * 0.8);
    if (readable) this.flash(c, w, h, hit(into, 0, 100) * 0.14);
    // Today: the run brakes hard - white, and a ring going out from the middle.
    if (i === this.last && this.photos.length > 1) {
      this.flash(c, w, h, hit(into, 0, 240) * 0.6);
      this.ring(c, w / 2, h / 2, u, into / 700, w);
    }

    // Progress along the whole collection.
    const barY = h - 120 * u, barL = 72 * u, barR = w - 72 * u;
    c.fillStyle = `rgba(255,255,255,${(70 / 255) * a})`;
    c.fillRect(barL, barY, barR - barL, 4 * u);
    c.fillStyle = `rgba(255,255,255,${a})`;
    const p = this.photos.length <= 1 ? 1 : i / this.last;
    c.fillRect(barL, barY, (barR - barL) * p, 4 * u);
    this.label(c, 'MAKE YOURSELF', barL, barY + 58 * u, 24 * u, 700, 0.34, a * 0.6);
    const count = `${i + 1} / ${this.photos.length}`;
    this.label(c, count, barR - this.measure(c, count, 24 * u, 700, 0.1), barY + 58 * u, 24 * u, 700, 0.1, a * 0.6);
  }

  // ---- 3. Then / now ----
  thenNow(c, w, h, u, lt) {
    const fb = this.source.frame(0), lb = this.source.frame(this.last);
    if (lb) this.photo(c, lb, w, h, 1);
    // The divider SLAMS from the right edge to the middle, rests, then sweeps out over both
    // halves and back - so each photo gets a moment with almost the whole frame.
    const arrive = easeOutCubic(clamp((lt - 150) / 470, 0, 1));
    const wander = Math.sin(clamp((lt - 1300) / 1700, 0, 1) * 2 * Math.PI) * 0.30;
    const x = w - (w / 2) * arrive + w * wander;
    if (fb) { c.save(); c.beginPath(); c.rect(0, 0, x, h); c.clip(); this.rect(c, w, h, '#000'); this.photo(c, fb, w, h, 1); c.restore(); }
    this.scrims(c, w, h, true);
    c.fillStyle = '#fff';
    c.fillRect(x - 3 * u, 0, 6 * u, h);
    this.flash(c, w, h, hit(lt, 620, 200) * 0.5);
    // The two names come in from their own sides.
    const a = alphaIn(lt, 620, 260);
    const slide = (1 - back((lt - 620) / 420)) * 120 * u;
    this.label(c, 'DAY 1', 56 * u - slide, h * 0.1, 44 * u, 700, 0.06, a);
    this.label(c, this.dates[0], 56 * u - slide, h * 0.1 + 48 * u, 26 * u, 400, 0.02, a * 0.8);
    this.label(c, this.sNow, w - 56 * u - this.measure(c, this.sNow, 44 * u, 700, 0.06) + slide, h * 0.1, 44 * u, 700, 0.06, a);
    const ld = this.dates[this.last];
    this.label(c, ld, w - 56 * u - this.measure(c, ld, 26 * u, 400, 0.02) + slide, h * 0.1 + 48 * u, 26 * u, 400, 0.02, a * 0.8);
    this.fadeToBlack(c, w, h, lt, this.thenNowMs, 450);
  }

  // ---- 4. Proof: white type on black ----
  achIntro(c, w, h, u, lt) {
    this.rect(c, w, h, '#000');
    const leave = 1 - ease((lt - (this.achIntroMs - 350)) / 350);
    const track = 0.3 + 0.8 * (1 - easeOutCubic(clamp((lt - 100) / 450, 0, 1)));
    this.centered(c, 'WHAT YOU DID', w / 2, h * 0.45, 34 * u, 700, track, alphaIn(lt, 100, 300) * leave * 0.75, w);
    this.slam(c, this.sIn, w / 2, h * 0.45 + 110 * u, 96 * u, -0.01, leave, w, lt, 420);
    this.flash(c, w, h, hit(lt, 420, 160) * 0.4);
    const f = 1 - ease(lt / 400);
    if (f > 0) this.rect(c, w, h, `rgba(0,0,0,${f})`);
  }
  achievement(c, w, h, u, i, lt) {
    this.rect(c, w, h, '#000');
    const ach = this.ach[i];
    const leave = 1 - ease((lt - (this.achMs - 260)) / 260);
    const cx = w / 2, cy = h * 0.47;
    // Each card is thrown out to the left as it leaves, so the next one hits a clean frame.
    const exit = easeInCubic(clamp((lt - (this.achMs - 260)) / 260, 0, 1)) * w * 0.5;
    c.save();
    c.translate(-exit, 0);
    // A white bar wipes across where the number will land, then the number PUNCHES in.
    const wipe = clamp((lt - 20) / 200, 0, 1);
    if (wipe > 0 && wipe < 1) {
      const bx = -w * 0.2 + w * 1.4 * easeOutCubic(wipe);
      c.fillStyle = '#fff';
      c.fillRect(bx - w * 0.22, cy - 150 * u, w * 0.22, 220 * u);
    }
    this.burst(c, cx, cy - 40 * u, u, (lt - NUMBER_SLAM) / 520);
    const count = easeOutCubic(clamp((lt - NUMBER_SLAM) / 1000, 0, 1));
    // A typed result can be a sentence. One line of it would shrink to nothing, so it is broken
    // into up to four lines that stack UP from where the number would stand.
    const lines = wrapHeadline(ach.fixedText ?? display(ach, count));
    const size = [230, 130, 100, 82][Math.min(lines.length, 4) - 1] * u;
    const lineH = size * 1.08;
    const topBaseline = cy + 40 * u - (lines.length - 1) * lineH;
    const n2 = n => String(n).padStart(2, '0');
    this.centered(c, `${n2(i + 1)} / ${n2(this.ach.length)}`, cx, Math.min(cy - 250 * u, topBaseline - size - 30 * u), 28 * u, 700, 0.3, alphaIn(lt, 60, 200) * leave * 0.6, w);
    lines.forEach((line, n) => this.slam(c, line, cx, topBaseline + n * lineH, size, -0.03, leave, w, lt, NUMBER_SLAM + n * 70));
    const up = (1 - back((lt - 330) / 380)) * 60 * u;
    this.centered(c, (ach.label || '').toUpperCase(), cx, cy + 150 * u + up, 40 * u, 700, 0.12, alphaIn(lt, 330, 220) * leave, w);
    if (ach.detail) this.centered(c, ach.detail, cx, cy + 215 * u + up * 1.3, 30 * u, 400, 0.01, alphaIn(lt, 430, 260) * leave * 0.72, w);
    c.restore();
    this.flash(c, w, h, hit(lt, NUMBER_SLAM, 150) * 0.35);
  }

  // ---- 5. End ----
  outro(c, w, h, u, lt) {
    // Today's photo, sharp and undimmed, held for a beat - it is the point of the whole film.
    const b = this.source.frame(this.last);
    if (b) this.photo(c, b, w, h, ease(lt / 700));
    // Then only the lower part darkens, and the words sit there, under the face.
    const shade = ease((lt - 1200) / 900);
    if (shade > 0) {
      const g = c.createLinearGradient(0, h * 0.48, 0, h * 0.86);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${(225 / 255) * shade})`);
      c.fillStyle = g; c.fillRect(0, h * 0.48, w, h * 0.52);
    }
    const cx = w / 2, base = h * 0.78;
    this.slam(c, this.sEndDay, cx, base, 120 * u, -0.02, 1, w, lt, 1500);
    this.ring(c, cx, base - 40 * u, u, (lt - 1500) / 700, w);
    this.flash(c, w, h, hit(lt, 1500, 190) * 0.55);
    // KEEP GOING is typed out, one letter at a time.
    const typed = clamp(Math.floor((lt - 2150) / 55), 0, this.sKeep.length);
    if (typed > 0) this.centered(c, this.sKeep.slice(0, typed), cx, base + 96 * u, 40 * u, 700, 0.28, 1, w);
    this.centered(c, 'MAKE YOURSELF', cx, h - 110 * u, 26 * u, 700, 0.36, alphaIn(lt, 3000, 700) * 0.8, w);
    this.fadeToBlack(c, w, h, lt, this.outroMs, 700);
  }

  // ---- Helpers ----
  rect(c, w, h, fill) { c.fillStyle = fill; c.fillRect(0, 0, w, h); }
  flash(c, w, h, alpha) {
    if (alpha <= 0.01) return;
    c.fillStyle = `rgba(255,255,255,${clamp(alpha, 0, 1)})`;
    c.fillRect(-w * 0.1, -h * 0.1, w * 1.2, h * 1.2);
  }
  scrims(c, w, h, topOnly = false) {
    const top = c.createLinearGradient(0, 0, 0, h * 0.34);
    top.addColorStop(0, 'rgba(0,0,0,0.67)'); top.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = top; c.fillRect(0, 0, w, h * 0.34);
    if (topOnly) return;
    const bot = c.createLinearGradient(0, h * 0.72, 0, h);
    bot.addColorStop(0, 'rgba(0,0,0,0)'); bot.addColorStop(1, 'rgba(0,0,0,0.75)');
    c.fillStyle = bot; c.fillRect(0, h * 0.72, w, h * 0.28);
  }
  /**
   * The photo WHOLE, at its own 3:4 shape, never zoomed or cropped: fitted to the frame and
   * centred, plain black above and below it. Every photo is stored at the same size, so all
   * frames land on exactly the same rectangle.
   */
  photo(c, b, w, h, alpha) {
    if (alpha <= 0) return;
    const scale = Math.min(w / b.width, h / b.height);
    const dw = b.width * scale, dh = b.height * scale;
    c.globalAlpha = clamp(alpha, 0, 1);
    c.imageSmoothingQuality = 'high';
    c.drawImage(b, (w - dw) / 2, (h - dh) / 2, dw, dh);
    c.globalAlpha = 1;
  }
  fadeToBlack(c, w, h, lt, len, fadeMs) {
    const f = clamp((lt - (len - fadeMs)) / fadeMs, 0, 1);
    if (f > 0) this.rect(c, w, h, `rgba(0,0,0,${f})`);
  }
  font(c, size, weight, spacing) {
    c.font = `${weight} ${size}px ${FONT}`;
    c.letterSpacing = `${spacing * size}px`;
  }
  measure(c, s, size, weight, spacing) { this.font(c, size, weight, spacing); return c.measureText(s).width; }
  label(c, s, x, baseline, size, weight, spacing, alpha) {
    if (alpha <= 0.01) return;
    this.font(c, size, weight, spacing);
    c.textAlign = 'left';
    c.fillStyle = `rgba(255,255,255,${clamp(alpha, 0, 1)})`;
    c.fillText(s, x, baseline);
  }
  /** Centred on [cx], shrunk to fit 88% of the width. */
  centered(c, s, cx, baseline, size, weight, spacing, alpha, w) {
    if (alpha <= 0.01 || !s) return;
    const m = this.measure(c, s, size, weight, spacing), maxW = w * 0.88;
    if (m > maxW) this.font(c, size * maxW / m, weight, spacing);
    // letterSpacing adds a gap after the last letter too; shift by half of it to stay centred.
    const gap = parseFloat(c.letterSpacing) || 0;
    c.textAlign = 'center';
    c.fillStyle = `rgba(255,255,255,${clamp(alpha, 0, 1)})`;
    c.fillText(s, cx + gap / 2, baseline);
  }
  /**
   * Type that LANDS: from [at] it arrives two and a half times too big and snaps to size in a
   * quarter of a second. White only. [fade] is the chapter's own fade.
   */
  slam(c, s, cx, baseline, size, spacing, fade, w, t, at) {
    if (t < at || fade <= 0.01) return;
    const scale = 1 + 1.5 * (1 - easeOutCubic(clamp((t - at) / 260, 0, 1)));
    const py = baseline - size * 0.35;
    c.save();
    c.translate(cx, py); c.scale(scale, scale); c.translate(-cx, -py);
    this.centered(c, s, cx, baseline, size, 700, spacing, ease((t - at) / 90) * fade, w);
    c.restore();
  }
  /** A thin ring going out from a hit: [p] 0..1 is how far it has got. */
  ring(c, cx, cy, u, p, w) {
    if (p <= 0 || p >= 1) return;
    const e = easeOutCubic(p);
    c.lineWidth = (10 * (1 - e) + 1.5) * u;
    c.strokeStyle = `rgba(255,255,255,${(220 / 255) * (1 - e)})`;
    c.beginPath(); c.arc(cx, cy, w * (0.12 + 0.62 * e), 0, Math.PI * 2); c.stroke();
  }
  /** Lines thrown out from behind a number as it lands. */
  burst(c, cx, cy, u, p) {
    if (p <= 0 || p >= 1) return;
    const e = easeOutCubic(p);
    c.lineWidth = 5 * u * (1 - e) + u;
    c.strokeStyle = `rgba(255,255,255,${(200 / 255) * (1 - e)})`;
    const inner = (260 + 330 * e) * u, outer = inner + (70 + 150 * (1 - e)) * u;
    c.beginPath();
    for (let i = 0; i < 20; i++) {
      const ang = i * (2 * Math.PI / 20) + 0.16;
      c.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner * 0.72);
      c.lineTo(cx + Math.cos(ang) * outer, cy + Math.sin(ang) * outer * 0.72);
    }
    c.stroke();
  }
}

/**
 * Decoded frames for the player and the exporter: a small cache decoded ahead, so a 25 fps
 * timelapse never waits on a JPEG. frame(i) is synchronous - null when not decoded yet (the player
 * holds its clock until it is; the exporter awaits load() first).
 */
export class Frames {
  constructor(photos, maxW, keep = 14) {
    this.photos = photos; this.maxW = maxW; this.keep = keep;
    this.cache = new Map(); this.pending = new Map(); this.closed = false;
    this.softBmp = null;
    this.softReady = this.decode(photos[photos.length - 1], 72).then(b => { this.softBmp = b; });
  }
  async decode(p, w) {
    const blob = await (await fetch(src(p))).blob();
    return createImageBitmap(blob, { resizeWidth: w, resizeHeight: Math.round(w * 4 / 3), resizeQuality: 'high' });
  }
  load(i) {
    if (this.cache.has(i)) return Promise.resolve(this.cache.get(i));
    if (this.pending.has(i)) return this.pending.get(i);
    const job = this.decode(this.photos[i], this.maxW).then(b => {
      this.pending.delete(i);
      if (this.closed) { b.close(); return null; }
      this.cache.set(i, b);
      this.trim();
      return b;
    }).catch(() => { this.pending.delete(i); return null; });
    this.pending.set(i, job);
    return job;
  }
  /** Oldest entries go first; the first and last photos stay (every later chapter needs them). */
  trim() {
    const pinned = new Set([0, this.photos.length - 1]);
    for (const k of this.cache.keys()) {
      if (this.cache.size <= this.keep) break;
      if (pinned.has(k)) continue;
      this.cache.get(k).close();
      this.cache.delete(k);
    }
  }
  frame(i) {
    const b = this.cache.get(i);
    if (b) { this.cache.delete(i); this.cache.set(i, b); return b; }   // refresh its place in the LRU
    this.load(i);
    return null;
  }
  isReady(i) { return this.cache.has(i); }
  prefetch(from, count = 8) {
    for (let i = from; i < Math.min(from + count, this.photos.length); i++) this.load(i);
    this.load(0); this.load(this.photos.length - 1);
  }
  soft() { return this.softBmp; }
  close() {
    this.closed = true;
    this.cache.forEach(b => b.close());
    this.cache.clear();
    this.softBmp?.close();
  }
}
