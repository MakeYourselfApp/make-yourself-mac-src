// An EPUB, opened in the page: the zip read by hand (central directory + the browser's own
// deflate-raw), the package file for title/author/cover/reading order, the nav doc or NCX for
// the contents. Chapters come back as CLEAN HTML: only text-level tags survive, no scripts, no
// styles, no event attributes - the book's own CSS is dropped and the reader's typography used.
// Pictures inside the book become blob: URLs (img-src allows blob:).

async function unzip(buf) {
  const v = new DataView(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Not an EPUB (no zip directory)');
  const count = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  const dec = new TextDecoder();
  const files = new Map();
  for (let n = 0; n < count && v.getUint32(p, true) === 0x02014b50; n++) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), note = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    files.set(name, { method, size, local });
    p += 46 + nameLen + extra + note;
  }
  const cache = new Map();
  const bytes = async name => {
    const f = files.get(name);
    if (!f) return null;
    if (cache.has(name)) return cache.get(name);
    const start = f.local + 30 + v.getUint16(f.local + 26, true) + v.getUint16(f.local + 28, true);
    const raw = new Uint8Array(buf, start, f.size);
    const out = f.method === 0 ? raw
      : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    cache.set(name, out);
    return out;
  };
  return { has: n => files.has(n), bytes, text: async n => { const b = await bytes(n); return b ? new TextDecoder().decode(b) : null; } };
}

const dirOf = p => p.slice(0, p.lastIndexOf('/') + 1);
/** "OEBPS/text/" + "../images/a.jpg" -> "OEBPS/images/a.jpg" */
function join(base, rel) {
  const out = [];
  for (const part of (base + decodeURIComponent(rel)).split('/')) {
    if (part === '..') out.pop(); else if (part !== '.' && part !== '') out.push(part);
  }
  return out.join('/');
}
const xml = s => new DOMParser().parseFromString(s, 'application/xml');
const byLocal = (doc, name) => [...doc.getElementsByTagNameNS('*', name)];

export async function openEpub(buf) {
  const zip = await unzip(buf);
  const container = xml(await zip.text('META-INF/container.xml') || '');
  const opfPath = byLocal(container, 'rootfile')[0]?.getAttribute('full-path');
  if (!opfPath) throw new Error('Not an EPUB (no package file)');
  const opf = xml(await zip.text(opfPath));
  const base = dirOf(opfPath);
  const meta = n => byLocal(opf, n)[0]?.textContent.trim() || '';
  const items = new Map();
  for (const it of byLocal(opf, 'item')) items.set(it.getAttribute('id'), { href: join(base, it.getAttribute('href') || ''), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' });
  const spine = byLocal(opf, 'itemref').filter(r => r.getAttribute('linear') !== 'no').map(r => items.get(r.getAttribute('idref'))).filter(x => x && /html/.test(x.type) && zip.has(x.href)).map(x => x.href);
  if (!spine.length) throw new Error('This EPUB has no chapters');

  const coverId = byLocal(opf, 'meta').find(m => m.getAttribute('name') === 'cover')?.getAttribute('content');
  const coverItem = [...items.values()].find(x => /cover-image/.test(x.props)) || items.get(coverId);

  const urls = new Map();
  const blobUrl = async path => {
    if (urls.has(path)) return urls.get(path);
    const b = await zip.bytes(path);
    const u = b ? URL.createObjectURL(new Blob([b], { type: [...items.values()].find(x => x.href === path)?.type || '' })) : '';
    urls.set(path, u);
    return u;
  };

  // Contents: EPUB 3 nav, else the EPUB 2 NCX.
  let toc = [];
  const navItem = [...items.values()].find(x => /\bnav\b/.test(x.props));
  if (navItem && zip.has(navItem.href)) {
    const nav = new DOMParser().parseFromString(await zip.text(navItem.href), 'application/xhtml+xml');
    const tocNav = byLocal(nav, 'nav').find(n => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || byLocal(nav, 'nav')[0];
    if (tocNav) toc = byLocal(tocNav, 'a').map(a => ({ label: a.textContent.replace(/\s+/g, ' ').trim(), href: join(dirOf(navItem.href), a.getAttribute('href') || '') }));
  }
  if (!toc.length) {
    const ncxId = byLocal(opf, 'spine')[0]?.getAttribute('toc');
    const ncxItem = items.get(ncxId) || [...items.values()].find(x => /ncx/.test(x.type));
    if (ncxItem && zip.has(ncxItem.href)) {
      const ncx = xml(await zip.text(ncxItem.href));
      toc = byLocal(ncx, 'navPoint').map(np => ({ label: (byLocal(np, 'text')[0]?.textContent || '').trim(), href: join(dirOf(ncxItem.href), byLocal(np, 'content')[0]?.getAttribute('src') || '') }));
    }
  }
  toc = toc.map(t => ({ label: t.label, chapter: spine.indexOf(t.href.split('#')[0]) })).filter(t => t.label && t.chapter >= 0);

  // Every chapter parsed once: its clean HTML is made on demand, its length now (pages are counted
  // in characters, so the count stays the same whatever the window size or type size).
  const docs = [];
  for (const href of spine) {
    const src = await zip.text(href);
    let doc = new DOMParser().parseFromString(src, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = new DOMParser().parseFromString(src, 'text/html');
    docs.push(doc);
  }
  const lengths = docs.map(d => (d.body || d.documentElement).textContent.replace(/\s+/g, ' ').trim().length);

  async function chapter(i) {
    const href = spine[i];
    const body = docs[i].body || byLocal(docs[i], 'body')[0] || docs[i].documentElement;
    return clean(body, dirOf(href), blobUrl, spine);
  }

  return {
    title: meta('title'), author: meta('creator'), spine, toc, lengths,
    coverBytes: coverItem && zip.has(coverItem.href) ? () => zip.bytes(coverItem.href) : null,
    coverExt: coverItem ? (coverItem.href.match(/\.[a-z0-9]{1,5}$/i)?.[0] || '.jpg') : null,
    chapter,
    close: () => { for (const u of urls.values()) if (u) URL.revokeObjectURL(u); urls.clear(); }
  };
}

// Tags kept as they are; anything else is unwrapped (its text stays) or, if in DROP, removed whole.
const KEEP = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup', 'small', 'br', 'hr',
  'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'caption', 'figure', 'figcaption', 'img', 'a', 'span', 'div', 'section', 'article', 'aside', 'header', 'footer']);
const DROP = new Set(['script', 'style', 'link', 'meta', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'audio', 'video', 'canvas', 'title', 'head', 'noscript', 'math']);

async function clean(body, dir, blobUrl, spine) {
  const out = document.createElement('div');
  const walk = async (src, dst) => {
    for (const n of src.childNodes) {
      if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.nodeValue)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase();
      if (DROP.has(tag)) continue;
      if (tag === 'svg') {   // a cover page is often <svg><image href=…>
        const im = byLocal(n, 'image')[0];
        const h = im && (im.getAttribute('href') || im.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
        if (h) { const img = document.createElement('img'); img.src = await blobUrl(join(dir, h)); dst.appendChild(img); }
        continue;
      }
      if (!KEEP.has(tag)) { await walk(n, dst); continue; }
      const el = document.createElement(tag === 'section' || tag === 'article' || tag === 'header' || tag === 'footer' || tag === 'aside' ? 'div' : tag);
      if (tag === 'img') {
        const s = n.getAttribute('src');
        if (!s || /^[a-z]+:/i.test(s)) continue;
        el.src = await blobUrl(join(dir, s));
        el.alt = n.getAttribute('alt') || '';
      } else if (tag === 'a') {
        const h = n.getAttribute('href') || '';
        if (/^https?:/i.test(h)) el.dataset.ext = h;
        else if (h) { const ch = spine.indexOf(join(dir, h.split('#')[0] || '') || ''); const target = h.startsWith('#') ? -1 : ch; if (target >= 0) el.dataset.ch = target; }
      } else if (tag === 'td' || tag === 'th') {
        for (const a of ['colspan', 'rowspan']) if (n.getAttribute(a)) el.setAttribute(a, n.getAttribute(a));
      }
      await walk(n, el);
      dst.appendChild(el);
    }
  };
  await walk(body, out);
  return out;
}
