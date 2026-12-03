// DRAFTS: what is typed into a sheet (new task, note, anything) and not sent stays there.
// Close the sheet or the app without pressing the main button, open it again: the words are back.
// Pressing any button in the sheet's action row (Add, Save, Cancel) ends the draft.
const KEY = 'my.drafts.v1';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { return {}; } };
const write = d => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (_) { /* full or blocked */ } };

const fieldKey = (f, sheet) => {
  const head = (sheet.querySelector('h1, h2, .eyebrow')?.textContent || '').trim().slice(0, 40);
  const all = [...sheet.querySelectorAll('input.field, textarea, input[type="text"], input:not([type])')];
  return `${head}|${all.indexOf(f)}|${f.id || f.placeholder || ''}`.slice(0, 120);
};
const wanted = f => f.matches('textarea, input:not([type]), input[type="text"]') && !f.readOnly && !f.disabled && !/pass|search|key|code/i.test(`${f.id} ${f.name} ${f.type}`);

export function startDrafts() {
  const layer = document.getElementById('sheet-layer');
  if (!layer) return;
  const sheet = () => layer.querySelector('.sheet');
  let seen = new WeakSet();
  const scan = () => {
    const sh = sheet(); if (!sh) return;
    for (const f of sh.querySelectorAll('textarea, input')) {
      if (seen.has(f) || !wanted(f)) continue;
      seen.add(f);
      // A field that opens WITH text is an edit of something saved (Edit task, rename): no draft.
      // Its typing used to be stored under the same key as the empty "new" field and came back
      // the next time a NEW task was added.
      if (f.value) continue;
      const k = fieldKey(f, sh), d = read();
      if (!f.value && d[k]) { f.value = d[k]; f.dispatchEvent(new Event('input', { bubbles: true })); try { f.setSelectionRange(f.value.length, f.value.length); } catch (_) { /* not text */ } }
      f.addEventListener('input', () => { const x = read(); if (f.value.trim()) x[k] = f.value; else delete x[k]; write(x); });
    }
  };
  new MutationObserver(scan).observe(layer, { childList: true, subtree: true });
  // ending the draft: a button in the action row, or Enter in a one-line field (= the main button)
  const clear = () => {
    const sh = sheet(); if (!sh) return;
    const x = read(); let ch = false;
    for (const f of sh.querySelectorAll('textarea, input')) { if (!wanted(f)) continue; const k = fieldKey(f, sh); if (k in x) { delete x[k]; ch = true; } }
    if (ch) write(x);
  };
  // The task sheet's Create/Save sits in .at-actions (not .actions): it never cleared, so the last
  // task's name came back in every new task.
  layer.addEventListener('click', e => { if (e.target.closest('.actions button, .at-actions button, .btn.solid, [data-act="save"], [data-act="send"]')) clear(); }, true);
  layer.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) clear(); }, true);
}
