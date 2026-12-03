// The film as an MP4 - the phone's EvolutionExporter. 1080x1920, 30 fps, H.264 (High), drawn by
// the SAME Film.draw the player uses, frame by frame: not a screen recording, so it runs as fast
// as the laptop can encode and a slow frame never becomes a stutter in the file.
//
// WebCodecs gives the H.264 samples (format "avc": length-prefixed NAL units + an avcC record);
// the few boxes an MP4 needs around them are written here - no library, nothing downloaded.
import { Film, Frames } from './film.js';

const W = 1080, H = 1920, FPS = 30, TIMESCALE = 30000, TICK = TIMESCALE / FPS;

export class Cancelled extends Error {}

/** Renders the film; progress(0..1); cancelled() is asked between frames. Resolves with MP4 bytes. */
export async function exportFilm(photos, achievements, { progress = () => {}, cancelled = () => false } = {}) {
  await document.fonts.load(`700 100px "Make Yourself Sans"`);
  await document.fonts.load(`400 100px "Make Yourself Sans"`);
  const frames = new Frames(photos, W, 8);
  await frames.softReady.catch(() => {});
  const film = new Film(photos, achievements, frames);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { alpha: false });

  const chunks = [];
  let config = null, failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig?.description && !config) config = new Uint8Array(meta.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, key: chunk.type === 'key' });
    },
    error: e => { failure = e; }
  });
  const codec = (await VideoEncoder.isConfigSupported({ codec: 'avc1.640028', width: W, height: H })).supported ? 'avc1.640028' : 'avc1.4d0028';
  encoder.configure({ codec, width: W, height: H, bitrate: 10_000_000, framerate: FPS, avc: { format: 'avc' }, latencyMode: 'quality' });

  const total = Math.ceil(film.durationMs / 1000 * FPS);
  try {
    for (let i = 0; i < total; i++) {
      if (cancelled()) throw new Cancelled();
      if (failure) throw failure;
      const t = i * 1000 / FPS;
      await Promise.all(film.framesAt(t).map(k => frames.load(k)));
      film.draw(ctx, W, H, t);
      const vf = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
      encoder.encode(vf, { keyFrame: i % (FPS * 2) === 0 });
      vf.close();
      while (encoder.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 4));
      if (i % 10 === 0) { progress(i / total); await new Promise(r => setTimeout(r, 0)); }
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
    frames.close();
  }
  if (!config || !chunks.length) throw new Error('The encoder gave nothing back.');
  progress(1);
  return mp4(chunks, config);
}

// ---------- MP4 (ISO BMFF): ftyp, mdat, moov ----------
const u8 = (...b) => Uint8Array.from(b);
const u16 = n => u8((n >> 8) & 255, n & 255);
const u32 = n => u8((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const str = s => Uint8Array.from([...s].map(c => c.charCodeAt(0)));
function cat(parts) {
  const flat = parts.flat(Infinity).map(p => (p instanceof Uint8Array ? p : u8(...(Array.isArray(p) ? p : [p]))));
  const out = new Uint8Array(flat.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of flat) { out.set(p, o); o += p.length; }
  return out;
}
const box = (type, ...parts) => { const body = cat(parts); return cat([u32(body.length + 8), str(type), body]); };
const full = (type, version, flags, ...parts) => box(type, u8(version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255), ...parts);
const zeros = n => new Uint8Array(n);
const MATRIX = cat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

function mp4(samples, avcC) {
  const ftyp = box('ftyp', str('isom'), u32(512), str('isom'), str('iso2'), str('avc1'), str('mp41'));
  const payload = samples.reduce((s, x) => s + x.data.length, 0);
  const mdatHeader = cat([u32(payload + 8), str('mdat')]);
  const dataStart = ftyp.length + mdatHeader.length;
  const n = samples.length;
  const duration = n * TICK;
  const durMs = Math.round(n * 1000 / FPS);

  const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(W), u16(H), u32(0x00480000), u32(0x00480000), u32(0), u16(1),
    zeros(32), u16(0x18), u16(0xFFFF), box('avcC', avcC));
  const stbl = box('stbl',
    full('stsd', 0, 0, u32(1), avc1),
    full('stts', 0, 0, u32(1), u32(n), u32(TICK)),
    full('stss', 0, 0, u32(samples.filter(s => s.key).length), ...samples.map((s, i) => (s.key ? u32(i + 1) : null)).filter(Boolean)),
    full('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1)),
    full('stsz', 0, 0, u32(0), u32(n), ...samples.map(s => u32(s.data.length))),
    full('stco', 0, 0, u32(1), u32(dataStart)));
  const moov = box('moov',
    full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(durMs), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2)),
    box('trak',
      full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(durMs), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(W << 16), u32(H << 16)),
      box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(TIMESCALE), u32(duration), u16(0x55C4), u16(0)),
        full('hdlr', 0, 0, u32(0), str('vide'), zeros(12), str('Make Yourself'), u8(0)),
        box('minf',
          full('vmhd', 0, 1, zeros(8)),
          box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          stbl))));
  return cat([ftyp, mdatHeader, ...samples.map(s => s.data), moov]);
}
