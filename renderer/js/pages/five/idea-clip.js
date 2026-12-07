// Copy that pastes back exactly: the clipboard's HTML carries the page's own blocks (colours,
// to-dos, columns, pages inside) next to a readable version for other apps. The phone reads and
// writes the same thing (IdeaClip.kt).
const MARK = 'data-my-page';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function inner(b) {
  const t = b.text || '', cuts = new Set([0, t.length]);
  for (const r of b.runs || []) { cuts.add(Math.max(0, r.s)); cuts.add(Math.min(t.length, r.e)); }
  const at = [...cuts].sort((x, y) => x - y);
  return at.slice(0, -1).map((s, i) => {
    const e = at[i + 1], r = (b.runs || []).find(x => x.s <= s && x.e >= e);
    let out = esc(t.slice(s, e));
    if (r?.b) out = `<b>${out}</b>`;
    if (r?.i) out = `<i>${out}</i>`;
    return r?.c ? `<span style="color:${esc(r.c)}">${out}</span>` : out;
  }).join('');
}
function line(b) {
  const st = b.colorHex ? ` style="color:${esc(b.colorHex)}"` : '';
  const tag = b.type === 'heading' ? `h${Math.min(3, Math.max(1, b.headingLevel || 1))}` : b.type === 'quote' ? 'blockquote' : 'p';
  if (b.type === 'divider') return '<hr>';
  const lead = b.type === 'todo' ? (b.checked ? '☑ ' : '☐ ') : b.type === 'bullet' || b.type === 'numbered' ? '• ' : '';
  return `<${tag}${st}>${lead}${inner(b) || esc(b.url || '') || '<br>'}</${tag}>`;
}

/** The page (or some of its lines) with the pages inside it, as clipboard HTML. */
export function clipHtml(title, blocks, rootId, ideas) {
  const pages = [], seen = new Set([rootId]);
  const add = p => {
    if (!p?.parentId || seen.has(p.id)) return;
    seen.add(p.id);
    pages.push({ key: p.id, parentKey: p.parentId, title: p.title || '', coverUri: p.coverUri || null, blocks: p.blocks || [] });
    dive(p.blocks || [], p.id);
  };
  // a whole page also takes the pages inside it that have lost their row
  const dive = (list, id) => {
    for (const b of list) if (b.type === 'page') add(ideas.find(x => x.id === b.url));
    if (id) for (const x of ideas) if (x.parentId === id) add(x);
  };
  dive(blocks, title ? rootId : null);
  const json = JSON.stringify({ title, blocks, pages });
  const data = btoa(unescape(encodeURIComponent(json)));
  return `<div ${MARK}="${data}">${title ? `<h1>${esc(title)}</h1>` : ''}${blocks.map(line).join('')}</div>`;
}

/** Our own clipboard HTML back as a document with new line ids, or null for anything else. */
export function readClip(html) {
  const m = new RegExp(`${MARK}="([A-Za-z0-9+/=]+)"`).exec(html || '');
  if (!m) return null;
  try {
    const d = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
    const fresh = list => (list || []).map(b => ({ ...b, id: crypto.randomUUID() }));
    return { title: d.title || '', blocks: fresh(d.blocks), pages: (d.pages || []).map(p => ({ ...p, blocks: fresh(p.blocks) })) };
  } catch (_) { return null; }
}

/** Put both versions on the clipboard (a copy event, so the HTML is not rewritten on the way). */
export function writeClip(plain, html) {
  const on = e => {
    e.preventDefault(); e.stopImmediatePropagation();
    e.clipboardData.setData('text/plain', plain);
    e.clipboardData.setData('text/html', html);
  };
  document.addEventListener('copy', on, true);
  const ok = document.execCommand('copy');
  document.removeEventListener('copy', on, true);
  return ok;
}
