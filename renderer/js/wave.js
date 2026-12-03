// The voice meter - the phone's WaveAnimationView, line for line: five lines that rise and fall
// with what is heard, each with a thinner, dimmer line inside it.
//
//  - ATTACK FAST, RELEASE SLOW (0.65 up, 0.13 down): a syllable reaches full height at once and
//    falls away behind the voice, which is what makes the meter readable.
//  - THE VOICE OWNS THE HEIGHT: the sine ripple may take at most 30% of a bar away (WAVE_SHARE),
//    so how loud it is is what the eye reads; the sine only gives the five lines their life.
//  - Achromatic: the lines are the page's ink, so the meter follows the colour style.
//
// Two sizes, as on the phone: the big recorder meter (stroke 20) and the compact one beside a
// voice note in the list (stroke 2.2), which moves only while that note plays.
// The level comes from a Web Audio analyser - the microphone while recording, the <audio> element
// while playing - the laptop's version of the phone's Visualizer / recorder amplitude.

const ENVELOPES = [0.62, 0.84, 1, 0.84, 0.62];
const ATTACK = 0.65, RELEASE = 0.13, WAVE_SHARE = 0.3;
const BAR_ALPHA = 245 / 255, ACCENT_ALPHA = 115 / 255;
// The phone asks for the level every 33 ms and draws a frame per screen refresh. Both are tied to
// the clock here, so the lines move at the phone's speed on a 60 Hz and on a 144 Hz screen alike.
const SAMPLE_MS = 33, STEP_MS = 1000 / 60;
const clamp = v => Math.max(0, Math.min(1, v));

let ctx = null;
export function audioContext() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export class Wave {
  constructor(canvas, { compact = false, stroke = 0 } = {}) {
    this.stroke = stroke;   // a compact meter with bars of this thickness (the side panel's recorder)
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.compact = compact;
    this.level = 0; this.pitch = 0; this.vLevel = 0; this.vPitch = 0; this.phase = 0;
    this.animating = false; this.raf = 0; this.source = null;
    this.fit();
    this.draw();
    // A row is built off the page first: the canvas has no size yet, and a meter drawn for the
    // default 300 x 150 and squeezed into 42 x 24 has hair-thin lines. Measure again once it has one.
    new ResizeObserver(() => { this.fit(); this.draw(); }).observe(canvas);
  }

  fit() {
    const r = this.c.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    this.w = Math.max(1, r.width || this.c.width); this.h = Math.max(1, r.height || this.c.height);
    this.c.width = Math.round(this.w * dpr); this.c.height = Math.round(this.h * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** WaveAnimationView.updateAmplitudes. */
  feed(a1, a2, a3) {
    this.level = clamp(a1 * 0.62 + a2 * 0.28 + a3 * 0.10);
    this.pitch = clamp(a2 * 0.68 + a3 * 0.32);
  }

  /** Live sound (the microphone): the phone's recorder meter, DisciplineFragment.startAudioMeter -
   *  the loudest sample since the last look, its square root, rise at once and fall behind. */
  follow(analyser) {
    this.source = analyser;
    this.buf = new Float32Array(analyser.fftSize);
    this.smooth = 0; this.prevRaw = 0;
    this.sample = () => {
      this.source.getFloatTimeDomainData(this.buf);
      let peak = 0;
      for (const v of this.buf) { const a = v < 0 ? -v : v; if (a > peak) peak = a; }
      const raw = clamp(peak), norm = Math.sqrt(raw);
      const pitch = clamp(Math.abs(raw - this.prevRaw) * 4.5);
      this.prevRaw = raw;
      this.smooth = norm > this.smooth ? this.smooth * 0.25 + norm * 0.75 : this.smooth * 0.80 + norm * 0.20;
      this.feed(clamp(0.10 + this.smooth * 0.90), clamp(0.05 + pitch * 0.95), clamp(0.05 + this.smooth * 0.45 + pitch * 0.55));
    };
    this.start();
  }

  /** A voice note playing: the phone's VoiceLevels - the loudness is read off the FILE (one level
   *  per 50 ms, against the note's own loudest moment) and looked up by the player's position. */
  followAudio(audio) {
    this.audio = audio; this.levels = null;
    voiceLevels(audio.currentSrc || audio.src).then(l => {
      if (this.audio !== audio) return;
      if (l) this.levels = l;
      else { try { this.follow(analyserFor(audio)); } catch (_) { /* the lines rest */ } }
    });
    this.sample = () => {
      const L = this.levels;
      if (!L) return;
      if (!L.length) return this.feed(0, 0, 0);
      const i = Math.max(0, Math.min(L.length - 1, Math.floor(audio.currentTime * 1000 / LEVEL_MS)));
      const voice = r => clamp((r - GATE) / (1 - GATE));
      const level = voice(L[i]), before = voice(L[Math.max(0, i - 1)]);
      if (level <= 0) return this.feed(0, 0, 0);
      const change = clamp(Math.abs(level - before) * 3.5);
      this.feed(clamp(0.10 + level * 0.90), clamp(0.05 + change * 0.95), clamp(0.05 + level * 0.45 + change * 0.55));
    };
    this.start();
  }

  start() {
    if (this.animating) return;
    this.animating = true;
    let last = performance.now(), sampleDue = SAMPLE_MS, stepDue = 0;
    const loop = now => {
      if (!this.animating) return;
      const dt = Math.min(120, now - last);
      last = now; sampleDue += dt; stepDue += dt;
      if (sampleDue >= SAMPLE_MS) { sampleDue %= SAMPLE_MS; this.sample?.(); }
      let n = 0;
      while (stepDue >= STEP_MS && n < 6) { stepDue -= STEP_MS; this.step(); n++; }
      if (n) this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** One frame of the phone's onDraw: rise with the voice, fall behind it, turn the ripple. */
  step() {
    const ease = (cur, t) => cur + (t - cur) * (t > cur ? ATTACK : RELEASE);
    this.vLevel = ease(this.vLevel, this.level);
    this.vPitch = ease(this.vPitch, this.pitch);
    this.phase += 0.08 + this.vLevel * 0.16 + this.vPitch * 0.22;
  }

  stop() {
    this.animating = false;
    cancelAnimationFrame(this.raf);
    this.source = null; this.sample = null; this.audio = null; this.levels = null;
    this.level = this.pitch = this.vLevel = this.vPitch = this.phase = 0;
    this.draw();
  }

  draw() {
    const g = this.g, w = this.w, h = this.h, cy = h / 2;
    const level = this.animating ? this.vLevel : 0.22;
    const pitch = this.animating ? this.vPitch : 0.2;
    const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#fff';
    const stroke = this.stroke || (this.compact ? 2.2 : 20);
    const cluster = w * 0.42, x0 = (w - cluster) / 2, gap = cluster / 4;
    const minH = this.compact ? Math.max(2, h * (this.stroke ? 0.16 : 0.12)) : 10;
    const maxH = this.compact ? Math.max(7, h * 0.42 - (this.stroke ? this.stroke / 2 : 0)) : Math.max(34, h * 0.4);
    g.clearRect(0, 0, w, h);
    g.lineCap = 'round';
    g.strokeStyle = ink;
    for (let i = 0; i < 5; i++) {
      const x = x0 + gap * i;
      const wave = (Math.sin(this.phase + i * 0.9) + 1) / 2;
      const drive = Math.min(1, 0.3 + pitch * 0.7);
      const motion = Math.min(1, (1 - WAVE_SHARE) + wave * drive * WAVE_SHARE);
      const energy = Math.min(1, level * ENVELOPES[i] * motion);
      const half = minH + (maxH - minH) * energy;
      g.globalAlpha = BAR_ALPHA; g.lineWidth = stroke;
      g.beginPath(); g.moveTo(x, cy - half); g.lineTo(x, cy + half); g.stroke();
      g.globalAlpha = ACCENT_ALPHA; g.lineWidth = stroke * 0.55;
      g.beginPath(); g.moveTo(x, cy - half * 0.58); g.lineTo(x, cy + half * 0.58); g.stroke();
    }
    g.globalAlpha = 1;
  }
}

// ---------- VoiceLevels (the phone's object of that name) ----------
const LEVEL_MS = 50, GATE = 0.2;
const levelCache = new Map();
/** One loudness per 50 ms of a voice note, 0..1 against its loudest moment; null if it cannot be read. */
export function voiceLevels(src) {
  if (!levelCache.has(src)) levelCache.set(src, (async () => {
    const data = await (await fetch(src)).arrayBuffer();
    const pcm = await audioContext().decodeAudioData(data);
    const ch = pcm.getChannelData(0), per = Math.max(1, Math.round(pcm.sampleRate * LEVEL_MS / 1000));
    const out = new Float32Array(Math.floor(ch.length / per));
    let peak = 0;
    for (let w = 0; w < out.length; w++) {
      let sum = 0;
      for (let i = w * per, end = i + per; i < end; i++) sum += ch[i] * ch[i];
      out[w] = Math.sqrt(sum / per);
      if (out[w] > peak) peak = out[w];
    }
    if (peak < 0.003) return new Float32Array(out.length);
    return out.map(v => Math.sqrt(clamp(v / peak)));
  })().catch(() => null));
  return levelCache.get(src);
}

/** An analyser on a media element (made once per element - the browser allows only one). */
export function analyserFor(el) {
  if (el._analyser) return el._analyser;
  const ac = audioContext();
  const src = ac.createMediaElementSource(el);
  const an = ac.createAnalyser();
  an.fftSize = 1024;
  an.smoothingTimeConstant = 0.2;
  src.connect(an);
  an.connect(ac.destination);
  el._analyser = an;
  return an;
}

/** An analyser on a live microphone stream (not connected to the speakers). */
export function analyserForStream(stream) {
  const ac = audioContext();
  const an = ac.createAnalyser();
  an.fftSize = 1024;
  an.smoothingTimeConstant = 0.2;
  ac.createMediaStreamSource(stream).connect(an);
  return an;
}
