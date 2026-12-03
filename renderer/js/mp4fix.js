// A recording from MediaRecorder, rewritten as an ordinary MP4 - no app imports.
//
// MediaRecorder writes a FRAGMENTED mp4: a header that says the length is 0, then the sound and
// picture in small pieces. Chromium plays that, but nothing knows how long it is - a voice note
// shows 0:00 and its scrubber cannot move, on the laptop and (after sync) on the phone. plainMp4()
// lifts every sample out of the fragments and writes the file the way a phone camera does: one
// index up front (moov) with real durations, then the data. Nothing is re-encoded.
//
// (The older .webm recordings had the same problem and no cure this cheap, which is why the
// journal records mp4 now.)

const u8 = (...b) => Uint8Array.from(b);
const u16 = n => u8((n >> 8) & 255, n & 255);
const u32 = n => u8((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const str = s => Uint8Array.from([...s].map(c => c.charCodeAt(0)));
const zeros = n => new Uint8Array(n);
/** Many 32-bit numbers at once (a table of thousands must not be thousands of tiny arrays). */
function words(list) {
  const out = new Uint8Array(list.length * 4);
  const v = new DataView(out.buffer);
  list.forEach((n, i) => v.setUint32(i * 4, n >>> 0));
  return out;
}
function cat(parts) {
  const flat = parts.flat(Infinity).filter(Boolean);
  const out = new Uint8Array(flat.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of flat) { out.set(p, o); o += p.length; }
  return out;
}
const box = (type, ...parts) => { const body = cat(parts); return cat([u32(body.length + 8), str(type), body]); };
const full = (type, version, flags, ...parts) => box(type, u8(version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255), ...parts);
const MATRIX = cat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

function* boxes(b, v, start, end) {
  for (let o = start; o + 8 <= end;) {
    let size = v.getUint32(o), head = 8;
    if (size === 1) { size = Number(v.getBigUint64(o + 8)); head = 16; } else if (size === 0) size = end - o;
    if (size < head || o + size > end) return;
    yield { type: String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]), start: o, body: o + head, end: o + size };
    o += size;
  }
}

/** Run-length pairs [count, value, count, value...] of a list. */
function runs(list) {
  const out = [];
  for (const x of list) { if (out.length && out[out.length - 1] === x) out[out.length - 2]++; else out.push(1, x); }
  return out;
}

/**
 * The fragmented recording [b] as a plain MP4 (Uint8Array) plus its length in seconds, or null
 * when it is not a fragmented mp4 this understands - the caller then keeps the original.
 */
export function plainMp4(b) {
  try { return rewrite(b); } catch (e) { console.warn('mp4fix', e?.message || e); return null; }
}

function rewrite(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const child = (p, type) => { for (const x of boxes(b, v, p.body, p.end)) if (x.type === type) return x; return null; };
  const raw = x => (x ? b.subarray(x.start, x.end) : null);
  const top = [...boxes(b, v, 0, b.length)];
  const moov = top.find(x => x.type === 'moov');
  if (!moov) return null;

  // ---- the header: what each track is
  const tracks = new Map();
  for (const trak of boxes(b, v, moov.body, moov.end)) {
    if (trak.type !== 'trak') continue;
    const tkhd = child(trak, 'tkhd'), mdia = child(trak, 'mdia');
    const mdhd = mdia && child(mdia, 'mdhd'), hdlr = mdia && child(mdia, 'hdlr'), minf = mdia && child(mdia, 'minf');
    const stbl = minf && child(minf, 'stbl'), stsd = stbl && child(stbl, 'stsd');
    if (!tkhd || !mdhd || !hdlr || !stsd) return null;
    const id = v.getUint32(tkhd.body + 4 + (b[tkhd.body] ? 16 : 8));
    tracks.set(id, {
      id,
      timescale: v.getUint32(mdhd.body + 4 + (b[mdhd.body] ? 16 : 8)),
      kind: String.fromCharCode(...b.subarray(hdlr.body + 8, hdlr.body + 12)),
      tail: b.subarray(tkhd.end - 44, tkhd.end),        // matrix, width, height
      hdlr: raw(hdlr), stsd: raw(stsd), dinf: raw(child(minf, 'dinf')),
      mhd: raw(child(minf, 'vmhd') || child(minf, 'smhd')),
      def: { dur: 0, size: 0, flags: 0 },
      samples: [], chunks: [], start: null
    });
  }
  const mvex = child(moov, 'mvex');
  if (mvex) for (const x of boxes(b, v, mvex.body, mvex.end)) {
    const t = x.type === 'trex' && tracks.get(v.getUint32(x.body + 4));
    if (t) t.def = { dur: v.getUint32(x.body + 12), size: v.getUint32(x.body + 16), flags: v.getUint32(x.body + 20) };
  }

  // ---- the fragments: every sample, where it is and how long it lasts
  const order = [];       // chunks in the order their data will be written
  for (const moof of top) {
    if (moof.type !== 'moof') continue;
    for (const traf of boxes(b, v, moof.body, moof.end)) {
      if (traf.type !== 'traf') continue;
      const tfhd = child(traf, 'tfhd');
      if (!tfhd) continue;
      const tf = v.getUint32(tfhd.body) & 0xffffff;
      let p = tfhd.body + 4;
      const t = tracks.get(v.getUint32(p)); p += 4;
      if (!t) continue;
      let base = moof.start;
      const d = { ...t.def };
      if (tf & 0x1) { base = Number(v.getBigUint64(p)); p += 8; }
      if (tf & 0x2) p += 4;
      if (tf & 0x8) { d.dur = v.getUint32(p); p += 4; }
      if (tf & 0x10) { d.size = v.getUint32(p); p += 4; }
      if (tf & 0x20) { d.flags = v.getUint32(p); p += 4; }
      const tfdt = child(traf, 'tfdt');
      if (tfdt && t.start === null) t.start = b[tfdt.body] ? Number(v.getBigUint64(tfdt.body + 4)) : v.getUint32(tfdt.body + 4);
      let at = null;
      for (const trun of boxes(b, v, traf.body, traf.end)) {
        if (trun.type !== 'trun') continue;
        const rf = v.getUint32(trun.body) & 0xffffff, signed = b[trun.body] > 0;
        const count = v.getUint32(trun.body + 4);
        let q = trun.body + 8, first = null;
        if (rf & 0x1) { at = base + v.getInt32(q); q += 4; }
        if (rf & 0x4) { first = v.getUint32(q); q += 4; }
        if (at === null) return null;
        const chunk = { t, src: at, bytes: 0, count };
        for (let i = 0; i < count; i++) {
          const s = { dur: d.dur, size: d.size, flags: i === 0 && first !== null ? first : d.flags, cto: 0 };
          if (rf & 0x100) { s.dur = v.getUint32(q); q += 4; }
          if (rf & 0x200) { s.size = v.getUint32(q); q += 4; }
          if (rf & 0x400) { s.flags = v.getUint32(q); q += 4; }
          if (rf & 0x800) { s.cto = signed ? v.getInt32(q) : v.getUint32(q); q += 4; }
          chunk.bytes += s.size;
          t.samples.push(s);
        }
        if (at + chunk.bytes > b.length) return null;
        at += chunk.bytes;
        if (count) { t.chunks.push(chunk); order.push(chunk); }
      }
    }
  }
  const used = [...tracks.values()].filter(t => t.samples.length);
  if (!used.length) return null;

  // ---- the plain file: ftyp, moov (with the tables), mdat
  const MOVIE = 1000;
  const zero = Math.min(...used.map(t => (t.start || 0) / t.timescale));
  for (const t of used) {
    t.media = t.samples.reduce((s, x) => s + x.dur, 0);
    t.delay = Math.round(((t.start || 0) / t.timescale - zero) * MOVIE);
    if (t.delay < 50) t.delay = 0;                      // a frame's worth: not worth an edit list
    t.length = t.delay + Math.round(t.media / t.timescale * MOVIE);
  }
  const total = Math.max(...used.map(t => t.length));
  const ftyp = box('ftyp', str('mp42'), u32(0), str('isom'), str('mp42'));

  const moovOf = dataStart => {
    let off = dataStart;
    for (const c of order) { c.off = off; off += c.bytes; }
    return box('moov',
      full('mvhd', 0, 0, u32(0), u32(0), u32(MOVIE), u32(total), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(Math.max(...used.map(t => t.id)) + 1)),
      ...used.map(t => {
        const video = t.kind === 'vide';
        const keys = t.samples.map((s, i) => (s.flags & 0x10000 ? 0 : i + 1)).filter(Boolean);
        const anyCto = t.samples.some(s => s.cto !== 0);
        const stsc = [];
        t.chunks.forEach((c, i) => { if (!i || t.chunks[i - 1].count !== c.count) stsc.push(i + 1, c.count, 1); });
        const stts = runs(t.samples.map(s => s.dur));
        const ctts = anyCto ? runs(t.samples.map(s => s.cto)) : null;
        return box('trak',
          full('tkhd', 0, 3, u32(0), u32(0), u32(t.id), u32(0), u32(t.length), zeros(8), u16(0), u16(0), u16(video ? 0 : 0x100), u16(0), t.tail),
          // The sound (or the picture) started later than the other track: say so, instead of
          // letting a player squeeze the two together.
          t.delay ? box('edts', full('elst', 0, 0, u32(2), u32(t.delay), u32(0xffffffff), u32(0x10000), u32(t.length - t.delay), u32(0), u32(0x10000))) : null,
          box('mdia',
            full('mdhd', 0, 0, u32(0), u32(0), u32(t.timescale), u32(t.media), u16(0x55C4), u16(0)),
            t.hdlr,
            box('minf',
              t.mhd || (video ? full('vmhd', 0, 1, zeros(8)) : full('smhd', 0, 0, zeros(4))),
              t.dinf || box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
              box('stbl',
                t.stsd,
                full('stts', 0, 0, u32(stts.length / 2), words(stts)),
                ctts ? full('ctts', ctts.some(n => n < 0) ? 1 : 0, 0, u32(ctts.length / 2), words(ctts)) : null,
                video && keys.length && keys.length < t.samples.length ? full('stss', 0, 0, u32(keys.length), words(keys)) : null,
                full('stsc', 0, 0, u32(stsc.length / 3), words(stsc)),
                full('stsz', 0, 0, u32(0), u32(t.samples.length), words(t.samples.map(s => s.size))),
                full('stco', 0, 0, u32(t.chunks.length), words(t.chunks.map(c => c.off)))))));
      }));
  };
  const size = moovOf(0).length;                        // the tables' size does not depend on the offsets
  const payload = order.reduce((s, c) => s + c.bytes, 0);
  const moovBox = moovOf(ftyp.length + size + 8);
  return { file: cat([ftyp, moovBox, u32(payload + 8), str('mdat'), ...order.map(c => b.subarray(c.src, c.src + c.bytes))]), seconds: total / MOVIE };
}
