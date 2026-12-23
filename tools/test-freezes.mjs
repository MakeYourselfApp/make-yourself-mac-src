// node tools/test-freezes.mjs - the same cases as the phone's StreakFreezesTest: both apps must count alike.
import assert from 'node:assert';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('../renderer/js/logic.js', import.meta.url), 'utf8');
const f = src.slice(src.indexOf('export function analyzeFreezes'), src.indexOf('/** The last year walked once'));
const { analyzeFreezes } = await import('data:text/javascript,' + encodeURIComponent(f));
const a = (p, t) => { const r = analyzeFreezes(p, t); return [r.streak, r.run, r.best, r.left, r.used]; };
const n = (k, v) => Array(k).fill(v);
assert.deepEqual(a([], 0), [0, 0, 0, 1, 0]);
assert.deepEqual(a(n(3, 100), 40), [0, 3, 3, 1, 0]);
assert.deepEqual(a(n(3, 100), 100), [4, 4, 4, 1, 0]);
assert.deepEqual(a([...n(3, 100), 50], 0), [0, 3, 3, 0, 1]);
assert.deepEqual(a([...n(3, 100), 50, 50], 0), [0, 0, 3, 0, 1]);
assert.deepEqual(a(n(10, 101), 100), [11, 11, 11, 2, 0]);
assert.deepEqual(a(n(300, 0), 0), [0, 0, 0, 1, 0]);
console.log('ok');
