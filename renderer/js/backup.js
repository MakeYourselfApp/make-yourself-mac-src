// Data & Backup on the laptop. "Automatic" keeps one snapshot per day next to the data file
// (the last 14 days); "Manual" only when asked; "Off" never.
import { getState, update, saveNow } from './store.js';
import { dayKey } from './logic.js';
import { restoreColumns } from './pages/five/ideas-model.js';

export async function snapshotNow() {
  if (!window.desktop) return null;
  await saveNow();
  const list = await window.desktop.snapshot('save', JSON.stringify(getState()));
  update(s => { s.prefs.lastSnapshotAt = Date.now(); }, { silent: true });
  return list;
}

export async function listSnapshots() {
  return window.desktop ? window.desktop.snapshot('list') : [];
}

export async function latestSnapshot() {
  return window.desktop ? window.desktop.snapshot('load') : null;
}

function due() {
  const p = getState().prefs;
  return p.backupMode === 'auto' && (!p.lastSnapshotAt || dayKey(new Date(p.lastSnapshotAt)) !== dayKey());
}

/** Once: columns a phone sync wiped (see keptLayout) come back from the daily snapshots. */
async function repairColumns() {
  if (!window.desktop || getState().prefs.colsRepaired) return;
  const copies = [];
  for (const f of [...await listSnapshots()].reverse()) {
    try { copies.push(JSON.parse(String(await window.desktop.snapshot('read', f.name))).ideas); } catch (_) { /* unreadable: the next one */ }
  }
  let n = 0;
  update(s => { n = restoreColumns(s.ideas, copies); s.prefs.colsRepaired = true; });
  console.log('columns restored', n);
}

export function startAutoBackup() {
  setTimeout(() => repairColumns().catch(e => console.error('column repair failed', e)), 3000);
  const tick = () => { if (due()) snapshotNow().catch(e => console.error('snapshot failed', e)); };
  setTimeout(tick, 20000);          // not during start-up
  setInterval(tick, 60 * 60 * 1000);
}
