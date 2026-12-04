// A page as Markdown and back again - the phone's IdeaMarkdown, the bridge to Notion.
//
// Notion's clipboard format IS Markdown both ways: pasted Markdown becomes real Notion blocks, and
// Notion blocks copied out come back as the same Markdown. So "Copy for Notion" writes Markdown and
// "Paste from Notion" reads it (plus the drawn markers - ☐ ☑ • - some apps put on the clipboard
// instead). The four block types Notion has no counterpart for (counter, target, date, place) go
// out as a tagged list item - "- [counter] Push-ups: 40" - and come back as real blocks.
//
// ONE TO ONE (2026-10-13): what comes in keeps its shape. A heading keeps its own size (# is
// Heading 1, ## Heading 2, ### Heading 3 - the phone's IdeaMarkdown.kt still shifts them by one),
// an empty line in Notion is an empty line here, a line break inside a block stays a line break,
// and a list inside a list keeps its depth (block.indent, laptop only). When the clipboard holds
// no Markdown at all but does hold HTML (a web page, a document), parseHtml reads that instead.
import { T, block, ordinal } from './ideas-model.js';

const CALLOUT_MARK = '❗';
const TODO_UNCHECKED = '☐□▢◻⬜⭘⚪';
const TODO_CHECKED = '☑☒✅✔✓■▣⬛⚫';
const BULLET_MARKER = '•◦▪▫‣⁃·∙–—';
const cls = s => s.replace(/[-\\\]^]/g, '\\$&');

const HEADING = /^(#{1,6})\s+(.*)$/;
const TODO_ITEM = new RegExp(`^[-*+${cls(BULLET_MARKER)}]?\\s*\\[([ xX✓✔]?)]\\s*(.*)$`);
const MARKER_TODO = new RegExp(`^([${cls(TODO_UNCHECKED + TODO_CHECKED)}])\\s*(.*)$`, 'u');
const DIVIDER = /^(-{3,}|\*{3,}|_{3,}|—{2,}|─{3,})$/;
const IMAGE = /^!\[([^\]]*)]\(([^)]*)\)$/;
const LINK = /^\[([^\]]*)]\(([^)]*)\)$/;
const BULLET = new RegExp(`^[-*+${cls(BULLET_MARKER)}]\\s+(.*)$`);
const NUMBERED = /^\d+[.)]\s+(.*)$/;
const TAGGED = /^\[([a-zA-Z]+)]\s*(.*)$/;
const MAX_INDENT = 6;

const iso = ms => { if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Bold, strike, code and links are marks our lines do not carry: the words stay, the marks go. */
const clean = t => t
  .replace(/!\[[^\]]*]\([^)]*\)/g, '')
  .replace(/\[([^\]]+)]\(([^)\s]+)\)/g, (_, text, url) => (text === url || /^(#|mailto:)/.test(url) ? text : `${text} (${url})`))
  .replace(/\*\*|__|~~/g, '')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/<\/?(u|b|i|em|strong|mark|span)[^>]*>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n')
  .trim();

const quoted = text => text.split('\n').map(l => `> ${l}`).join('\n');

/** One or more lines of Markdown as plain words plus the places that were **bold**. */
function rich(lines) {
  let text = '';
  const runs = [];
  (Array.isArray(lines) ? lines : [lines]).forEach((line, n) => {
    if (n) text += '\n';
    String(line).split(/\*\*(.+?)\*\*/).forEach((piece, k) => {
      const t = clean('|' + piece + '|').slice(1, -1);
      if (k % 2 && t.trim()) runs.push({ s: text.length, e: text.length + t.length, c: null, b: 1 });
      text += t;
    });
  });
  const lead = text.length - text.trimStart().length, body = text.trim();
  return { text: body, runs: runs.map(r => ({ ...r, s: Math.max(0, r.s - lead), e: Math.min(body.length, r.e - lead) })).filter(r => r.e > r.s) };
}
const withRuns = (type, raw, extra = {}) => { const r = rich(raw); return block(type, { text: r.text, ...(r.runs.length ? { runs: r.runs } : {}), ...extra }); };

/** The page as Markdown, ready to paste into Notion (or anywhere else). */
export function renderMarkdown(p, titleOf = () => '') {
  let out = '';
  if ((p.title || '').trim()) out += `# ${p.title}\n\n`;
  (p.blocks || []).forEach((b, i) => {
    const text = b.text || '';
    const pad = '    '.repeat(Math.min(MAX_INDENT, b.indent | 0));
    const tagged = (tag, body) => `${pad}- [${tag}] ${body}\n`;
    switch (b.type) {
      case T.HEADING: out += `${'#'.repeat(Math.min(3, Math.max(1, b.headingLevel || 1)))} ${text}\n\n`; break;
      case T.TODO: out += `${pad}${b.checked ? '- [x] ' : '- [ ] '}${text}\n`; break;
      case T.BULLET: out += `${pad}- ${text}\n`; break;
      case T.NUMBERED: out += `${pad}${ordinal(p.blocks, i)}. ${text}\n`; break;
      case T.QUOTE: out += `${quoted(text)}\n\n`; break;
      case T.CALLOUT: out += `${quoted(`${CALLOUT_MARK} ${text}`)}\n\n`; break;
      case T.DIVIDER: out += '---\n\n'; break;
      case T.LINK: out += `[${text || b.url || ''}](${b.url || ''})\n\n`; break;
      case T.IMAGE: out += `![image](${b.mediaUri || ''})\n\n`; break;
      case T.COUNTER: out += tagged('counter', `${text || 'Count'}: ${b.number | 0}`); break;
      case T.TARGET: out += tagged('target', `${text || 'Target'}: ${b.number | 0}/${b.target | 0}`); break;
      case T.DATE: out += tagged('date', `${text || 'Date'}: ${iso(b.dateMillis)}`); break;
      case T.PLACE: out += tagged('place', text); break;
      case T.VOICE: out += tagged('voice', text || 'Voice note'); break;
      case T.VIDEO: out += tagged('video', text || 'Video'); break;
      case T.PAGE: out += `[[${titleOf(b.url) || text || 'Untitled'}]]\n\n`; break;
      default: out += text.trim() ? `${pad}${text}\n\n` : '\n';
    }
  });
  return out.trim();
}

function taggedBlock(body, fallback) {
  const m = body.match(TAGGED);
  if (!m) return block(fallback, { text: body });
  const tag = m[1].toLowerCase(), rest = m[2].trim();
  const cut = rest.lastIndexOf(':');
  const label = cut >= 0 ? rest.slice(0, cut).trim() : rest;
  const value = cut >= 0 ? rest.slice(cut + 1).trim() : '';
  if (tag === 'counter') return block(T.COUNTER, { text: label, number: parseInt(value, 10) || 0 });
  if (tag === 'target') { const [n, g] = value.split('/'); return block(T.TARGET, { text: label, number: parseInt(n, 10) || 0, target: parseInt(g, 10) || 0 }); }
  if (tag === 'date') { const [y, mo, d] = value.split('-').map(Number); return block(T.DATE, { text: label, dateMillis: y ? new Date(y, mo - 1, d, 12).getTime() : null }); }
  if (tag === 'place') return block(T.PLACE, { text: rest });
  if (tag === 'voice' || tag === 'video') return block(T.TEXT, { text: rest });
  return block(fallback, { text: body });
}

/** Does this text carry any Markdown at all (or is it plain words)? */
export const looksMarkdown = text => /^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|- \[|<aside>|-{3,}\s*$)/m.test(text);

/**
 * Markdown (typically out of Notion) as blocks: { title, blocks }. Unknown lines stay as paragraphs.
 * A first line "# Name" is the page's title only when `takeTitle` says the page still needs one;
 * otherwise it is the Heading 1 it was.
 */
export function parseMarkdown(md, { takeTitle = true } = {}) {
  let title = null;
  const blocks = [];
  let para = [], paraIndent = 0, blank = 0;
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/\u00a0/g, ' ').replace(/[\ufeff\u200b]/g, ''));
  // How far one step of a nested list goes: the smallest indent anywhere in the text.
  const lead = l => { const m = l.match(/^[ \t]*/)[0]; return { tabs: (m.match(/\t/g) || []).length, spaces: (m.match(/ /g) || []).length }; };
  const unit = Math.min(4, ...lines.filter(l => /^\s+([-*+]|\d+[.)])\s/.test(l)).map(l => lead(l).spaces).filter(n => n > 1)) || 4;
  const depth = l => { const { tabs, spaces } = lead(l); return Math.min(MAX_INDENT, tabs + Math.round(spaces / unit)); };

  const flush = () => { const b = withRuns(T.TEXT, para, { indent: paraIndent }); para = []; if (b.text) blocks.push(b); };
  /** Empty lines Notion had between two blocks: one separates, every two more are an empty line. */
  const gap = () => { if (blocks.length) for (let k = Math.floor(blank / 2); k > 0; k--) blocks.push(block(T.TEXT)); blank = 0; };
  const put = b => { flush(); gap(); blocks.push(b); };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], line = raw.trim();
    if (!line) { flush(); blank++; continue; }
    const indent = depth(raw);
    let m;
    // ``` code ``` stays as it was typed, in one block.
    if (line.startsWith('```')) {
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) code.push(lines[i]);
      put(block(T.TEXT, { text: code.join('\n'), indent }));
      continue;
    }
    // Notion writes a callout as <aside> ... </aside>.
    if (/^<aside>/i.test(line)) {
      const body = [line.replace(/^<aside>/i, '')];
      while (!/<\/aside>/i.test(body[body.length - 1]) && i + 1 < lines.length) body.push(lines[++i]);
      const text = clean(body.join('\n').replace(/<\/aside>/i, '')).replace(/\n{2,}/g, '\n');
      put(block(T.CALLOUT, { text }));
      continue;
    }
    // A table row: its cells side by side; the |---|---| rule under the head is dropped.
    if (/^\|.*\|$/.test(line)) {
      if (/^\|[\s:|-]+\|$/.test(line)) continue;
      put(block(T.TEXT, { text: line.slice(1, -1).split('|').map(c => clean(c)).join('   ·   '), indent }));
      continue;
    }
    const link = line.match(LINK);
    if ((m = line.match(HEADING))) {
      const text = clean(m[2]);
      if (m[1].length === 1 && takeTitle && title === null && !blocks.length && !para.length) { title = text; blank = 0; }
      else put(block(T.HEADING, { text, headingLevel: Math.min(3, m[1].length) }));
    } else if ((m = line.match(TODO_ITEM)) && !link) {
      put(withRuns(T.TODO, m[2], { checked: !!m[1].trim(), indent }));
    } else if ((m = line.match(MARKER_TODO))) {
      put(block(T.TODO, { text: clean(m[2]), checked: TODO_CHECKED.includes(m[1]), indent }));
    } else if (DIVIDER.test(line)) {
      put(block(T.DIVIDER));
    } else if (line.startsWith('>')) {
      // Every line of one quote is one block, as it is one block in Notion.
      const body = [line.slice(1).trim()];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('>')) body.push(lines[++i].trim().slice(1).trim());
      const text = body.join('\n');
      const callout = text.startsWith(CALLOUT_MARK);
      put(block(callout ? T.CALLOUT : T.QUOTE, { text: clean(callout ? text.slice(CALLOUT_MARK.length) : text) }));
    } else if ((m = line.match(IMAGE))) {
      put(block(T.IMAGE, { mediaUri: m[2] || null }));
    } else if (link) {
      put(block(T.LINK, { text: clean(link[1]), url: link[2] }));
    } else if ((m = line.match(BULLET))) {
      put(TAGGED.test(clean(m[1])) ? { ...taggedBlock(clean(m[1]), T.BULLET), indent } : withRuns(T.BULLET, m[1], { indent }));
    } else if ((m = line.match(NUMBERED))) {
      put(withRuns(T.NUMBERED, m[1], { indent }));
    } else {
      if (!para.length) { gap(); paraIndent = indent; }
      para.push(line);
    }
  }
  flush();
  return { title, blocks };
}

/** Clipboard HTML (a web page, a document, Notion's own) as blocks, for when there is no Markdown. */
export function parseHtml(html) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  doc.querySelectorAll('style, script, head, meta').forEach(x => x.remove());
  const blocks = [];
  const own = el => {   // the element's words without the lists nested inside it
    const c = el.cloneNode(true);
    c.querySelectorAll('ul, ol').forEach(x => x.remove());
    c.querySelectorAll('br').forEach(x => x.replaceWith('\n'));
    return c.textContent.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  };
  const BLOCKY = 'h1,h2,h3,h4,h5,h6,p,ul,ol,blockquote,hr,pre,div,table,section,article,aside';
  const walk = (node, indent) => {
    for (const el of node.children) {
      const tag = el.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) blocks.push(block(T.HEADING, { text: own(el), headingLevel: Math.min(3, +tag[1]), _el: el }));
      else if (tag === 'ul' || tag === 'ol') {
        for (const li of el.children) {
          if (li.tagName !== 'LI') { walk(li, indent + 1); continue; }
          const box = li.querySelector(':scope > input[type=checkbox], :scope > * > input[type=checkbox], :scope > [class*=checkbox]');
          let text = own(li), type = tag === 'ol' ? T.NUMBERED : T.BULLET, checked = false;
          const mark = text.match(/^\[([ xX]?)]\s*(.*)$/s);
          if (box || /to-?do|task/i.test(el.className + li.className)) { type = T.TODO; checked = !!(box?.checked || /checked|-on\b/i.test(box?.className || '') || li.dataset.checked === 'true'); }
          if (mark) { type = T.TODO; checked = !!mark[1].trim(); text = mark[2]; }
          blocks.push(block(type, { text, checked, indent: Math.min(MAX_INDENT, indent), _el: li }));
          li.querySelectorAll(':scope > ul, :scope > ol').forEach(sub => walk({ children: [sub] }, indent + 1));
        }
      } else if (tag === 'blockquote') blocks.push(block(T.QUOTE, { text: own(el), _el: el }));
      else if (tag === 'aside') blocks.push(block(T.CALLOUT, { text: own(el), _el: el }));
      else if (tag === 'hr') blocks.push(block(T.DIVIDER));
      else if (tag === 'pre') blocks.push(block(T.TEXT, { text: el.textContent.replace(/\n$/, '') }));
      else if (tag === 'table') el.querySelectorAll('tr').forEach(tr => blocks.push(block(T.TEXT, { text: [...tr.children].map(own).join('   ·   ') })));
      else if (tag === 'p' || !el.querySelector(BLOCKY)) {
        const only = el.children.length === 1 && el.firstElementChild.tagName === 'A' && own(el) === own(el.firstElementChild) ? el.firstElementChild : null;
        if (only?.href && /^https?:/.test(only.getAttribute('href'))) blocks.push(block(T.LINK, { text: own(only), url: only.getAttribute('href') }));
        else if (tag === 'p' || tag === 'div' || own(el)) blocks.push(block(T.TEXT, { text: own(el), indent: Math.min(MAX_INDENT, indent), _el: el }));
      } else walk(el, indent);
    }
  };
  walk(doc.body, 0);
  // COLOUR AND WEIGHT, WORD BY WORD. A line whose own tag carries a colour (Notion's
  // block-color-blue, or style="color") is that colour whole; words marked inside it
  // (<mark class="highlight-red">, <strong>) keep their own as runs. Greys, black and white are
  // the page's ordinary ink, not a colour somebody chose. (The first version painted the whole
  // line in the first colour it met - three blue words made a blue paragraph.)
  const hexOf = css => {
    const m = String(css).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/) || (String(css).match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i) || []).map((x, i) => (i ? parseInt(x, 16) : x));
    if (!m || m.length < 4) return null;
    const [r, g, b] = [+m[1], +m[2], +m[3]];
    return Math.max(r, g, b) - Math.min(r, g, b) < 40 ? null : '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  const colourOn = x => {
    const named = (x.getAttribute?.('class') || '').match(/(?:highlight|block-color)-([a-z]+)/);
    if (named) return notionHex(named[1]);
    const c = (x.getAttribute?.('style') || '').match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
    return c ? hexOf(c[1].trim()) : null;
  };
  const inline = el => {
    const root = el.cloneNode(true);
    root.querySelectorAll('ul, ol, [class*="checkbox"], input').forEach(x => x.remove());
    const chars = [];   // [character, colour or '', bold]
    const visit = (node, c, b) => {
      for (const k of node.childNodes) {
        if (k.nodeType === 3) { for (const ch of k.nodeValue.replace(/[\u00a0\t\r\n]/g, ' ')) chars.push([ch, c, b]); continue; }
        if (k.nodeType !== 1) continue;
        if (k.tagName === 'BR') { chars.push(['\n', '', false]); continue; }
        visit(k, colourOn(k) || c, b || /^(B|STRONG)$/.test(k.tagName) || /font-weight\s*:\s*(bold|[6-9]00)/i.test(k.getAttribute('style') || ''));
      }
    };
    visit(root, '', false);
    const out = [];
    for (const ch of chars) {
      const last = out[out.length - 1];
      if (ch[0] === ' ' && (!last || last[0] === ' ' || last[0] === '\n')) continue;
      if (ch[0] === '\n') while (out.length && out[out.length - 1][0] === ' ') out.pop();
      out.push(ch);
    }
    while (out.length && /\s/.test(out[out.length - 1][0])) out.pop();
    const runs = [];
    out.forEach(([, c, b], i) => {
      if (!c && !b) return;
      const r = runs[runs.length - 1];
      if (r && r.e === i && (r.c || '') === c && !!r.b === !!b) r.e = i + 1; else runs.push({ s: i, e: i + 1, c: c || null, ...(b ? { b: 1 } : {}) });
    });
    return { text: out.map(x => x[0]).join(''), runs, own: colourOn(el) };
  };
  blocks.forEach(b => {
    const el = b._el; delete b._el;
    if (!el) return;
    const got = inline(el);
    if (got.own) b.colorHex = got.own;
    if (got.text !== b.text) return;   // a to-do mark was cut off the front: the places no longer agree
    // every word in one colour is simply a line in that colour
    const cs = got.runs.filter(r => r.c), all = cs.length === 1 && cs[0].s === 0 && cs[0].e === got.text.length;
    if (all && !b.colorHex) { b.colorHex = cs[0].c; got.runs = got.runs.map(r => ({ ...r, c: null })).filter(r => r.b); }
    // a heading is bold already
    const runs = b.type === T.HEADING ? got.runs.filter(r => r.c).map(({ s, e, c }) => ({ s, e, c })) : got.runs;
    if (runs.length) b.runs = runs;
  });
  while (blocks.length && blocks[blocks.length - 1].type === T.TEXT && !blocks[blocks.length - 1].text) blocks.pop();
  while (blocks.length && blocks[0].type === T.TEXT && !blocks[0].text) blocks.shift();
  return { title: null, blocks };
}

// ---------- Notion's own clipboard ----------
// Beside the Markdown, Notion puts its blocks on the clipboard as JSON (the type below). It is the
// only one of the three that still knows the COLOURS, and it has the real tree - a line inside a
// line, an empty line - so when it is there it is read first. Shape, as far as it is used here:
//   { blocks: [ { blockId, blockSubtree: { block: { <id>: { value: { type, properties: { title },
//     format: { block_color }, content: [child ids] } } } } } ] }
// title is a list of [text, [[mark, value], ...]] runs; ["h", "red"] is a colour.
export const NOTION_TYPE = 'text/_notion-blocks-v3-production';
/** Notion's colour names as they look on a dark page. A "_background" takes its ink's colour. */
const NOTION_COLOR = { teal: '#529E72', gray: '#9B9B9B', brown: '#BA856F', orange: '#C77D48', yellow: '#CA9849', green: '#529E72', blue: '#5E87C9', purple: '#9D68D3', pink: '#D15796', red: '#DF5452' };
const notionHex = name => NOTION_COLOR[String(name || '').replace(/_background$/, '')] || null;

export function parseNotion(json) {
  let data;
  try { data = JSON.parse(json); } catch (_) { return null; }
  const blocks = [], pages = [];
  let parentKey = null;
  const runText = run => {
    const marks = run[1] || [];
    const eq = marks.find(m => m[0] === 'e'); if (eq) return String(eq[1] || '');
    const date = marks.find(m => m[0] === 'd'); if (date) return String(date[1]?.start_date || '');
    return run[0] === '‣' ? '' : String(run[0] ?? '');
  };
  const textOf = title => (Array.isArray(title) ? title : []).map(runText).join('');
  /** The words, the places written in a colour or in bold, and the colour of the whole line. */
  const lineOf = v => {
    let text = '';
    let runs = [];
    const title = v.properties?.title || [];
    const href = run => run?.[1]?.find(m => m[0] === 'a')?.[1];
    for (let k = 0; k < title.length; k++) {
      const run = title[k], marks = run[1] || [];
      let piece = runText(run);
      // a link keeps its address, written after the last of its words
      const url = href(run);
      if (/^https?:/.test(url || '') && href(title[k + 1]) !== url && !url.includes(piece.trim() || url)) piece += ` (${url})`;
      const c = notionHex(marks.find(x => x[0] === 'h')?.[1]), b = marks.some(x => x[0] === 'b'), it = marks.some(x => x[0] === 'i');
      if (piece && (c || b || it)) {
        const last = runs[runs.length - 1];
        if (last && last.e === text.length && last.c === c && !!last.b === b && !!last.i === it) last.e += piece.length;
        else runs.push({ s: text.length, e: text.length + piece.length, c, ...(b ? { b: 1 } : {}), ...(it ? { i: 1 } : {}) });
      }
      text += piece;
    }
    let colorHex = notionHex(v.format?.block_color);
    const col = runs.filter(r => r.c);
    if (!colorHex && col.length && col.every(r => r.c === col[0].c) && col.reduce((n, r) => n + r.e - r.s, 0) >= text.trim().length) {
      colorHex = col[0].c;
      runs = runs.map(r => ({ ...r, c: null })).filter(r => r.b || r.i);
    }
    return { text, runs, colorHex };
  };
  const walk = (map, id, indent) => {
    const rec = map[id], v = rec?.value?.value || rec?.value;
    if (!v || !v.type || v.alive === false) return;   // newer Notion puts only pointers here - nothing to read
    const { text, runs, colorHex } = lineOf(v), ind = Math.min(MAX_INDENT, indent);
    const kids = d => (v.content || []).forEach(k => walk(map, k, d));
    const put = (type, extra = {}) => {
      // a heading is bold already
      const rs = type === T.HEADING ? runs.filter(r => r.c).map(({ s, e, c }) => ({ s, e, c })) : runs;
      blocks.push(block(type, { text, colorHex, indent: ind, ...(rs.length ? { runs: rs } : {}), ...extra }));
    };
    switch (v.type) {
      case 'header': put(T.HEADING, { headingLevel: 1, indent: 0 }); kids(indent); break;
      case 'sub_header': put(T.HEADING, { headingLevel: 2, indent: 0 }); kids(indent); break;
      case 'sub_sub_header': put(T.HEADING, { headingLevel: 3, indent: 0 }); kids(indent); break;
      case 'to_do': put(T.TODO, { checked: v.properties?.checked?.[0]?.[0] === 'Yes' }); kids(indent + 1); break;
      case 'bulleted_list': case 'toggle': put(T.BULLET); kids(indent + 1); break;
      case 'numbered_list': put(T.NUMBERED); kids(indent + 1); break;
      case 'quote': put(T.QUOTE, { indent: 0 }); kids(indent + 1); break;
      case 'callout': put(T.CALLOUT, { indent: 0 }); kids(indent + 1); break;
      case 'divider': blocks.push(block(T.DIVIDER)); break;
      case 'bookmark': case 'embed': case 'video': { const url = v.properties?.link?.[0]?.[0] || v.properties?.source?.[0]?.[0] || v.format?.display_source; if (url) blocks.push(block(T.LINK, { url, text: text || url })); break; }
      // an uploaded picture sits behind Notion's login: its place is kept; one from the web comes whole
      case 'image': { const src = v.properties?.source?.[0]?.[0] || ''; blocks.push(block(T.IMAGE, { mediaUri: /^https:\/\/(?!([^/]*\.)?(notion|amazonaws))/.test(src) ? src : null })); break; }
      case 'page': {
        if (!v.content?.length) { put(T.TEXT); break; }
        const from = blocks.length, outer = parentKey;
        parentKey = id; kids(0); parentKey = outer;
        pages.push({ key: id, parentKey: outer, title: text.trim() || 'Untitled', blocks: blocks.splice(from) });
        blocks.push(block(T.PAGE, { url: id, text: text.trim() || 'Untitled' }));
        break;
      }
      case 'column_list': {
        const lanes = (v.content || []).map(col => {
          const from = blocks.length;
          const c = map[col]?.value?.value || map[col]?.value;
          (c?.content || []).forEach(k => walk(map, k, 0));
          return blocks.splice(from);
        }).filter(l => l.length);
        const n = lanes.length, rows = Math.max(0, ...lanes.map(l => l.length));
        // more than four lanes, or a picture-like line, cannot stand side by side here: one after another
        if (n < 2 || n > 4 || lanes.flat().some(b => [T.DIVIDER, T.LINK, T.IMAGE, T.PAGE].includes(b.type))) { blocks.push(...lanes.flat()); break; }
        for (let r = 0; r < rows; r++) for (const l of lanes) blocks.push({ ...(l[r] || block(T.TEXT)), cols: n });
        break;
      }
      case 'column': case 'transclusion_container': kids(indent); break;
      case 'table': {
        const order = v.format?.table_block_column_order || [];
        if (order.length < 2 || order.length > 4) { kids(indent); break; }
        for (const k of v.content || []) {
          const row = map[k]?.value?.value || map[k]?.value;
          if (row) for (const key of order) blocks.push(block(T.TEXT, { text: textOf(row.properties?.[key]), cols: order.length }));
        }
        break;
      }
      case 'table_row': { const cells = Object.values(v.properties || {}).map(textOf).filter(Boolean); if (cells.length) blocks.push(block(T.TEXT, { text: cells.join('   ·   '), indent: ind })); break; }
      default: put(T.TEXT); kids(indent + 1);   // text, code, page and whatever comes later
    }
  };
  for (const b of data?.blocks || []) walk(b.blockSubtree?.block || {}, b.blockId, 0);
  return blocks.length ? { title: data?.title || null, blocks, pages, skipped: data?.skipped || [] } : null;
}

/** Does this HTML say anything Markdown-less text would lose (headings, lists, quotes)? */
export const htmlHasShape = html => /<(h[1-6]|li|blockquote|hr|pre)[\s>]/i.test(html || '');
