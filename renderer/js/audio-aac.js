// AAC recording for the laptop, with no app imports - the main window and the island (island.js)
// both use it. See dictate.js for why the file has to look exactly like the phone's.
const MAX_SECONDS = 300;
const BITRATE = 32000;

const AAC_TYPE = 'audio/mp4;codecs=mp4a.40.2';

/** True when this laptop can record AAC (Chromium's MediaRecorder on Windows can). */
export async function canRecordAac() {
  return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(AAC_TYPE);
}

/**
 * Starts recording. Returns { stop(): Promise<{ file: Uint8Array, seconds }>, cancel(), stream }.
 * `stream` is the microphone, for a level meter.
 *
 * MediaRecorder writes a FRAGMENTED mp4 whose header says the length is 0 - the server reads the
 * length from that header and would refuse it - so the frames are lifted out of the fragments and
 * written again as a plain file (defragment + mp4 below).
 */
export async function recordAac() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const mr = new MediaRecorder(stream, { mimeType: AAC_TYPE, audioBitsPerSecond: BITRATE });
  const parts = [];
  mr.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  mr.start(500);
  const limit = setTimeout(() => { if (mr.state === 'recording') mr.stop(); }, MAX_SECONDS * 1000);
  const finished = new Promise(res => { mr.onstop = res; });
  const end = async () => {
    clearTimeout(limit);
    if (mr.state !== 'inactive') mr.stop();
    await finished;
    stream.getTracks().forEach(t => t.stop());
  };
  return {
    stream,
    async stop() {
      await end();
      const raw = new Uint8Array(await new Blob(parts).arrayBuffer());
      const { frames, asc, rate, channels } = defragment(raw);
      if (!frames.length) throw new Error('nothing recorded');
      return { files: segments(frames, rate).map(f => mp4(f, asc, rate, channels)), seconds: frames.length * 1024 / rate };
    },
    cancel: () => end()
  };
}

// ---------------------------------------------------------------- reading the fragmented file
function* boxes(buf, start, end) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    const type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
    let head = 8;
    if (size === 1) { size = Number(dv.getBigUint64(p + 8)); head = 16; } else if (size === 0) size = end - p;
    if (size < head || p + size > end) return;
    yield { type, start: p, body: p + head, end: p + size };
    p += size;
  }
}
const find = (buf, start, end, path) => {
  let range = { body: start, end };
  for (const t of path) {
    const next = [...boxes(buf, range.body, range.end)].find(b => b.type === t);
    if (!next) return null;
    range = next;
  }
  return range;
};

/** Frames (raw AAC access units), the AudioSpecificConfig, sample rate and channels of a MediaRecorder mp4. */
function defragment(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const top = [...boxes(buf, 0, buf.length)];
  const moov = top.find(b => b.type === 'moov');
  if (!moov) throw new Error('no moov');
  const stsd = find(buf, moov.body, moov.end, ['trak', 'mdia', 'minf', 'stbl', 'stsd']);
  // stsd: version/flags(4) + entry count(4), then the sample entry
  const entry = [...boxes(buf, stsd.body + 8, stsd.end)][0];
  const channels = dv.getUint16(entry.body + 16);
  const rate = dv.getUint32(entry.body + 24) >>> 16;
  let asc = null;
  const esds = [...boxes(buf, entry.body + 28, entry.end)].find(b => b.type === 'esds');
  if (esds) {
    let p = esds.body + 4;
    const readDesc = () => { const tag = buf[p++]; let len = 0, c; do { c = buf[p++]; len = (len << 7) | (c & 0x7f); } while (c & 0x80); return { tag, len, at: p }; };
    const es = readDesc(); p += 3;                               // ES_ID + flags
    const dc = readDesc(); p = dc.at + 13;                       // DecoderConfigDescriptor fixed part
    const dsi = readDesc();
    if (es.tag === 3 && dc.tag === 4 && dsi.tag === 5) asc = buf.slice(dsi.at, dsi.at + dsi.len);
  }
  const frames = [];
  for (let k = 0; k < top.length; k++) {
    const moof = top[k];
    if (moof.type !== 'moof') continue;
    const traf = find(buf, moof.body, moof.end, ['traf']);
    const tfhd = [...boxes(buf, traf.body, traf.end)].find(b => b.type === 'tfhd');
    const tf = dv.getUint32(tfhd.body) & 0xffffff;
    let q = tfhd.body + 8;
    let base = moof.start;
    if (tf & 0x1) { base = Number(dv.getBigUint64(q)); q += 8; }
    if (tf & 0x2) q += 4;
    if (tf & 0x8) q += 4;
    const defSize = tf & 0x10 ? dv.getUint32(q) : 0;
    for (const trun of [...boxes(buf, traf.body, traf.end)].filter(b => b.type === 'trun')) {
      const f = dv.getUint32(trun.body) & 0xffffff;
      const n = dv.getUint32(trun.body + 4);
      let r = trun.body + 8;
      let off = base;
      if (f & 0x1) { off = base + dv.getInt32(r); r += 4; } else { off = top[k + 1]?.type === 'mdat' ? top[k + 1].body : base; }
      if (f & 0x4) r += 4;
      for (let i = 0; i < n; i++) {
        if (f & 0x100) r += 4;
        let size = defSize;
        if (f & 0x200) { size = dv.getUint32(r); r += 4; }
        if (f & 0x400) r += 4;
        if (f & 0x800) r += 4;
        if (size > 0 && off + size <= buf.length) frames.push(buf.slice(off, off + size));
        off += size;
      }
    }
  }
  return { frames, asc: asc || audioSpecificConfig(rate, channels), rate, channels };
}

/**
 * Windows' AAC encoder runs at ~96 kbps whatever it is asked for, and the server accepts at most
 * 64 kbps plus a small allowance (plausibleBytes: bytes <= seconds * 8000 + 64000) - fine up to
 * ~14 s. A longer dictation is therefore sent as pieces of 9-12 s, each cut at the QUIETEST point in
 * that window (AAC frames of silence are the smallest), so a cut falls between words, not in one.
 */
function segments(frames, rate) {
  const perSec = rate / 1024;
  const fits = (from, to) => { let b = 0; for (let i = from; i < to; i++) b += frames[i].length; return b + 1200 <= ((to - from) / perSec) * 8000 + 64000; };
  const out = [];
  let start = 0;
  while (frames.length - start > 12 * perSec || (frames.length > start && !fits(start, frames.length))) {
    const lo = start + Math.floor(9 * perSec), hi = Math.min(frames.length - 1, start + Math.floor(12 * perSec));
    let cut = hi, best = Infinity;
    for (let i = lo; i <= hi; i++) {
      let e = 0;
      for (let k = Math.max(start, i - 3); k <= Math.min(frames.length - 1, i + 3); k++) e += frames[k].length;
      if (e < best && fits(start, i)) { best = e; cut = i; }
    }
    while (cut > start + 1 && !fits(start, cut)) cut--;
    out.push(frames.slice(start, cut));
    start = cut;
  }
  if (start < frames.length) out.push(frames.slice(start));
  return out;
}

// ---------------------------------------------------------------- the .m4a file
function audioSpecificConfig(rate, ch) {
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];
  const fi = Math.max(0, rates.indexOf(rate));
  return new Uint8Array([(2 << 3) | (fi >> 1), ((fi & 1) << 7) | (ch << 3)]);
}

const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = n => [(n >>> 8) & 255, n & 255];
const str = s => [...s].map(c => c.charCodeAt(0));
function box(type, ...parts) {
  const body = parts.flat(Infinity);
  return [...u32(8 + body.length), ...str(type), ...body];
}
const full = (type, version, flags, ...parts) => box(type, version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255, ...parts);
const MATRIX = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];
const desc = (tag, bytes) => [tag, bytes.length, ...bytes];

/** A plain (not fragmented) MP4 audio file: ftyp, moov with every sample's size, then mdat. */
function mp4(frames, asc, rate, ch) {
  const n = frames.length;
  const duration = n * 1024;
  const sizes = frames.map(f => f.length);
  const esds = full('esds', 0, 0, desc(3, [...u16(1), 0,
    ...desc(4, [0x40, 0x15, 0, 0x18, 0, ...u32(BITRATE * 2), ...u32(BITRATE), ...desc(5, [...asc])]),
    ...desc(6, [2])]));
  const mp4a = box('mp4a', [0, 0, 0, 0, 0, 0], u16(1), [0, 0, 0, 0, 0, 0, 0, 0], u16(ch), u16(16), u16(0), u16(0), u32(rate * 65536 >>> 0), esds);
  const stblWith = offset => box('stbl',
    full('stsd', 0, 0, u32(1), mp4a),
    full('stts', 0, 0, u32(1), u32(n), u32(1024)),
    full('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1)),
    full('stsz', 0, 0, u32(0), u32(n), sizes.map(u32)),
    full('stco', 0, 0, u32(1), u32(offset)));
  const moovWith = offset => box('moov',
    full('mvhd', 0, 0, u32(0), u32(0), u32(rate), u32(duration), u32(0x10000), u16(0x100), u16(0), u32(0), u32(0), MATRIX, new Array(24).fill(0), u32(2)),
    box('trak',
      full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(duration), u32(0), u32(0), u16(0), u16(0), u16(0x100), u16(0), MATRIX, u32(0), u32(0)),
      box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(rate), u32(duration), u16(0x55c4), u16(0)),
        full('hdlr', 0, 0, u32(0), str('soun'), u32(0), u32(0), u32(0), str('SoundHandler'), 0),
        box('minf',
          full('smhd', 0, 0, u16(0), u16(0)),
          box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          stblWith(offset)))));
  const ftyp = box('ftyp', str('M4A '), u32(0), str('M4A '), str('isom'), str('mp42'));
  const moovLen = moovWith(0).length;
  const moov = moovWith(ftyp.length + moovLen + 8);
  const payload = frames.reduce((s, f) => s + f.length, 0);
  const out = new Uint8Array(ftyp.length + moov.length + 8 + payload);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  let at = ftyp.length + moov.length;
  out.set([...u32(8 + payload), ...str('mdat')], at);
  at += 8;
  for (const f of frames) { out.set(f, at); at += f.length; }
  return out;
}
