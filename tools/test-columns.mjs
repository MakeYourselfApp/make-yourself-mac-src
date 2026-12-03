// Regression: node tools/test-columns.mjs - a phone sync must not wipe columns.
import assert from 'node:assert';
import { ideasAdapter, restoreColumns, block, page } from '../renderer/js/pages/five/ideas-model.js';

const line = (id, text, extra) => ({ ...block('text'), id, text, ...extra });
const s = { ideas: [page({ id: 'p', blocks: [line('a', 'one', { cols: 3 }), line('b', 'two', { cols: 3, indent: 1 }), line('c', '', { cols: 3 })] })], sync: {} };
const old = JSON.parse(JSON.stringify(s.ideas));
const phone = blocks => ideasAdapter.apply(s, 'p', { id: 'p', blocks });

phone([line('a', 'one', { cols: 0 }), line('b', 'two', { cols: 0 }), line('c', '', { cols: 0 })]);
assert.deepStrictEqual(s.ideas[0].blocks.map(b => b.cols), [3, 3, 0], 'stale 0 keeps columns; an empty line may end them');
assert.strictEqual(s.ideas[0].blocks[1].indent, 1);
phone([line('a', 'one', { cols: 1 }), line('b', 'two', { cols: 2 })]);
assert.deepStrictEqual(s.ideas[0].blocks.map(b => b.cols), [1, 2], 'a real change is taken');

const lost = JSON.parse(JSON.stringify(old)); lost[0].blocks.forEach(b => { b.cols = 0; });
assert.strictEqual(restoreColumns(lost, [lost.map(p => ({ ...p, blocks: [] })), old]), 3);
assert.deepStrictEqual(lost[0].blocks.map(b => b.cols), [3, 3, 3]);
console.log('columns ok');
