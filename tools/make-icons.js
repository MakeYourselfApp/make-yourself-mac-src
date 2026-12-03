// Renders the app mark (black circle on a white rounded tile, the same as the phone's
// launcher icon and website/assets/logo.svg) to PNG and ICO without any image library.
// Run: node tools/make-icons.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'build');
fs.mkdirSync(OUT, { recursive: true });

// Coverage of one pixel by the shape, 4x4 supersampled. Geometry is the logo's 108-unit box.
function render(size, { tile = true, dev = false } = {}) {
  const px = Buffer.alloc(size * size * 4);
  const s = size / 108;
  const r = 26 * s, cx = 54 * s, cy = 54 * s, cr = 25 * s;
  const inTile = (x, y) => {
    const dx = Math.max(r - x, 0, x - (size - r));
    const dy = Math.max(r - y, 0, y - (size - r));
    return dx * dx + dy * dy <= r * r;
  };
  // The development copy's mark has a small hole on its right - see icon-dev.ico below.
  const inHole = (x, y) => dev && (x - 68 * s) ** 2 + (y - cy) ** 2 <= (6 * s) ** 2;
  const inDot = (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= cr * cr && !inHole(x, y);
  const N = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let a = 0, white = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const fx = x + (sx + 0.5) / N, fy = y + (sy + 0.5) / N;
          if (inDot(fx, fy)) { a++; }
          else if (tile && inTile(fx, fy)) { a++; white++; }
        }
      }
      const i = (y * size + x) * 4;
      const cov = a / (N * N);
      const v = a ? Math.round(255 * white / a) : 0;
      // Without the tile (tray), the dot is drawn white so it reads on the dark taskbar.
      px[i] = px[i + 1] = px[i + 2] = tile ? v : 255;
      px[i + 3] = Math.round(cov * 255);
    }
  }
  return px;
}

const crcTable = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, px) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
  ]);
}
function ico(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(({ size, data }, i) => {
    const o = 6 + 16 * i;
    head[o] = size >= 256 ? 0 : size; head[o + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(data.length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...entries.map(e => e.data)]);
}

// Classic uncompressed bitmaps (BGRA, bottom-up, plus the 1-bit AND mask) for every size below
// 256. PNG-compressed small entries are legal, but parts of Windows - the taskbar button, WM_SETICON -
// do not read them and fall back to another icon, which is how Electron's own logo ended up there.
function dib(size, px) {
  const hdr = Buffer.alloc(40);
  hdr.writeUInt32LE(40, 0); hdr.writeInt32LE(size, 4); hdr.writeInt32LE(size * 2, 8);
  hdr.writeUInt16LE(1, 12); hdr.writeUInt16LE(32, 14);
  const xor = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const src = (y * size + x) * 4, dst = ((size - 1 - y) * size + x) * 4;
    xor[dst] = px[src + 2]; xor[dst + 1] = px[src + 1]; xor[dst + 2] = px[src]; xor[dst + 3] = px[src + 3];
  }
  const rowBytes = Math.ceil(size / 32) * 4;
  const and = Buffer.alloc(rowBytes * size); // all zero: alpha decides
  hdr.writeUInt32LE(xor.length + and.length, 20);
  return Buffer.concat([hdr, xor, and]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = sizes.map(size => ({ size, data: png(size, render(size)) }));
pngs.forEach(({ size, data }) => fs.writeFileSync(path.join(OUT, `icon-${size}.png`), data));
fs.writeFileSync(path.join(OUT, 'icon.png'), png(512, render(512)));
fs.writeFileSync(path.join(OUT, 'icon.ico'), ico(sizes.map((size, i) => ({ size, data: size >= 256 ? pngs[i].data : dib(size, render(size)) }))));
// "Make Yourself DEV": the copy run from source (npm start / the DEV desktop shortcut).
const devPx = size => render(size, { dev: true });
fs.writeFileSync(path.join(OUT, 'icon-dev.ico'), ico(sizes.map(size => ({ size, data: size >= 256 ? png(size, devPx(size)) : dib(size, devPx(size)) }))));
fs.writeFileSync(path.join(OUT, 'icon-dev.png'), png(256, devPx(256)));
for (const size of [16, 32]) {
  fs.writeFileSync(path.join(OUT, `tray-${size}.png`), png(size, render(size)));
}
console.log('icons written to', OUT);

// Microsoft Store (MSIX) tiles, in build/appx where electron-builder looks for them. Without these
// the package ships electron-builder's own placeholder tiles. Small ones are the icon itself;
// the 150 and wide tiles put the mark on the app's black, like the phone's splash.
function png2(w, h, px) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
  ]);
}
function onBlack(w, h, mark) {
  const m = render(mark);
  const px = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) px[i * 4 + 3] = 255;
  const ox = Math.round((w - mark) / 2), oy = Math.round((h - mark) / 2);
  for (let y = 0; y < mark; y++) for (let x = 0; x < mark; x++) {
    const s = (y * mark + x) * 4, d = ((y + oy) * w + x + ox) * 4, a = m[s + 3] / 255;
    for (let c = 0; c < 3; c++) px[d + c] = Math.round(m[s + c] * a);
  }
  return png2(w, h, px);
}
const APPX = path.join(OUT, 'appx');
fs.mkdirSync(APPX, { recursive: true });
fs.writeFileSync(path.join(APPX, 'StoreLogo.png'), png(50, render(50)));
fs.writeFileSync(path.join(APPX, 'Square44x44Logo.png'), png(44, render(44)));
fs.writeFileSync(path.join(APPX, 'Square44x44Logo.targetsize-256_altform-unplated.png'), png(256, render(256)));
fs.writeFileSync(path.join(APPX, 'Square150x150Logo.png'), onBlack(150, 150, 84));
fs.writeFileSync(path.join(APPX, 'Wide310x150Logo.png'), onBlack(310, 150, 84));
console.log('store tiles written to', APPX);
