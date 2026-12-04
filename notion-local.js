/* Notion's clipboard holds Markdown, bare HTML and block ids - never the colours. The desktop app
   keeps every page it has shown in a local SQLite file, so the copied ids are looked up there
   (read-only) and handed back in the shape parseNotion() reads. */
const path = require('path');

function notionBlocks(multi, dbPath) {
  const roots = (JSON.parse(multi)?.blockSelection?.blocks || []).map(b => b.blockId).filter(Boolean);
  if (!roots.length) return null;
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const q = db.prepare('select type, properties, format, content, alive from block where id = ?');
    const read = id => {
      const r = q.get(id);
      if (!r) return null;
      const j = s => { try { return s ? JSON.parse(s) : undefined; } catch (_) { return undefined; } };
      return { type: r.type, properties: j(r.properties), format: j(r.format), content: j(r.content), alive: r.alive !== 0 };
    };
    let tops = roots, title = null;
    const first = roots.length === 1 && read(roots[0]);
    if (first && first.type === 'page' && first.content?.length) {
      title = (first.properties?.title || []).map(run => run[0]).join('').trim();
      tops = first.content;
    }
    const map = {}, skipped = [];
    let count = 0;
    // reads a block and everything under it; false when part of it is not in Notion's local copy
    const walk = id => {
      if (map[id] || count > 20000) return !!map[id];
      const v = read(id);
      if (!v) return false;
      map[id] = { value: v }; count++;
      if (v.type !== 'page') return (v.content || []).map(walk).every(Boolean);
      // a page inside the page comes along whole - or, never opened in Notion here, as its title only
      if (v.alive && !(v.content || []).map(walk).every(Boolean)) {
        skipped.push((v.properties?.title || []).map(run => run[0]).join('').trim() || 'Untitled');
        v.content = [];
      }
      return true;
    };
    // half a page would be worse than the plain Markdown, which is always whole
    if (!tops.map(walk).every(Boolean) || !count) return null;
    return JSON.stringify({ title, skipped, blocks: tops.map(id => ({ blockId: id, blockSubtree: { block: map } })) });
  } finally { db.close(); }
}

const defaultDb = appData => path.join(appData, 'Notion', 'notion.db');
module.exports = { notionBlocks, defaultDb };
