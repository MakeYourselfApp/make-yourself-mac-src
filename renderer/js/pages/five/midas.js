// Midas - money, the phone's Sweet Money page (MoneyPageController + MoneyStats) on a laptop.
//
// Amounts are whole minor units (grosze/cents), never floats. s.money IS the phone's MoneyLedger
// (see data.js) and syncs with it row by row. The page, top to bottom as on the phone: the period
// (Week / Month / Year / All, stepped back and forward), the balance with the period's in / out /
// net, the balance trend, money in and out per day or month, where it went by category, the six
// numbers, budgets, goals, recurring payments, and the transactions themselves - searchable,
// filterable by category, grouped by day. Wallets, categories, currency, CSV export and erase sit
// in the ··· menu.
//
// Recurring items are only ever POSTED by the phone - posting them here too would book every
// subscription twice. The laptop edits them; the phone books them when they fall due.
import { getState, update } from '../../store.js';
import { dateLocale } from '../../i18n.js';
import { esc, openSheet, confirmSheet, toast, popMenu } from '../../ui.js';
import { pickDay } from '../../daypick.js';
import { play } from '../../sound.js';
import { shake } from '../../motion.js';
import { tombstone } from '../../sync.js';
import { newTransaction } from './data.js';
import { isPro, requirePro } from '../../pro.js';

let period = 'MONTH';
let offset = 0;
let query = '';
let categoryFilter = null;
let breakdownType = 'EXPENSE';

const byOrder = (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0);
const label = x => `${x.glyph && x.glyph !== '•' ? x.glyph + ' ' : ''}${x.name}`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const sod = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const addDaysMs = (ms, n) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); };
const daysBetween = (a, b) => Math.round((sod(b) - sod(a)) / 864e5);

export function parseMinor(text) {
  const m = String(text).replace(/\s/g, '').replace(',', '.').match(/^(\d+)(?:\.(\d{0,2}))?$/);
  if (!m) return null;
  return parseInt(m[1], 10) * 100 + parseInt((m[2] || '').padEnd(2, '0') || '0', 10);
}

export function money(minor, cur, { sign = false, compact = false } = {}) {
  const neg = minor < 0;
  const v = Math.abs(minor);
  const whole = Math.floor(v / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const frac = String(v % 100).padStart(2, '0');
  const body = compact && v >= 100000 ? whole : `${whole},${frac}`;
  return `${neg ? '−' : sign && minor > 0 ? '+' : ''}${body} ${cur}`;
}
const inputMinor = m => (m != null && m !== 0 ? (m / 100).toFixed(2).replace('.', ',') : '');

// ---------------------------------------------------------------- MoneyStats, ported
function rangeFor(p, off = 0, now = Date.now()) {
  const d = new Date(sod(now));
  if (p === 'WEEK') {
    const monday = addDaysMs(d.getTime(), -((d.getDay() + 6) % 7));
    const start = addDaysMs(monday, off * 7);
    const end = addDaysMs(start, 7);
    const e = new Date(addDaysMs(start, 6)), s = new Date(start);
    return { start, end, label: `${s.getDate()} ${MON[s.getMonth()]} – ${e.getDate()} ${MON[e.getMonth()]}` };
  }
  if (p === 'MONTH') {
    const s = new Date(d.getFullYear(), d.getMonth() + off, 1);
    return { start: s.getTime(), end: new Date(s.getFullYear(), s.getMonth() + 1, 1).getTime(), label: `${MONTH_FULL[s.getMonth()]} ${s.getFullYear()}` };
  }
  if (p === 'YEAR') {
    const y = d.getFullYear() + off;
    return { start: new Date(y, 0, 1).getTime(), end: new Date(y + 1, 0, 1).getTime(), label: String(y) };
  }
  return { start: 0, end: Number.MAX_SAFE_INTEGER, label: 'All time' };
}
const inRange = (rows, r) => rows.filter(t => t.dateMillis >= r.start && t.dateMillis < r.end);
const income = rows => rows.filter(t => t.type === 'INCOME').reduce((a, t) => a + t.amountMinor, 0);
const expense = rows => rows.filter(t => t.type === 'EXPENSE').reduce((a, t) => a + t.amountMinor, 0);
const signed = t => (t.type === 'INCOME' ? t.amountMinor : -t.amountMinor);

function balance(ledger, now = Date.now()) {
  const out = new Set(ledger.accounts.filter(a => a.excludeFromTotal).map(a => a.id));
  return ledger.accounts.filter(a => !a.excludeFromTotal).reduce((n, a) => n + (a.openingBalanceMinor || 0), 0)
    + ledger.transactions.filter(t => t.dateMillis <= now && !out.has(t.accountId)).reduce((n, t) => n + signed(t), 0);
}
function accountBalance(ledger, a, now = Date.now()) {
  return (a.openingBalanceMinor || 0) + ledger.transactions.filter(t => t.accountId === a.id && t.dateMillis <= now).reduce((n, t) => n + signed(t), 0);
}

function summarise(ledger, p, off, now = Date.now()) {
  const r = rangeFor(p, off, now);
  const prev = p === 'ALL' ? null : rangeFor(p, off - 1, now);
  const cur = inRange(ledger.transactions, r);
  const prior = prev ? inRange(ledger.transactions, prev) : [];
  const start = p === 'ALL' ? Math.min(now, ...ledger.transactions.map(t => t.dateMillis)) : r.start;
  const end = p === 'ALL' ? now : r.end;
  const daysIn = Math.max(1, daysBetween(start, end));
  const daysElapsed = Math.min(daysIn, Math.max(1, daysBetween(start, Math.min(now, end)) + 1));
  const inc = income(cur), exp = expense(cur);
  const s = { range: r, rows: cur, income: inc, expense: exp, net: inc - exp, prevIncome: income(prior), prevExpense: expense(prior), daysIn, daysElapsed };
  s.savingsRate = inc <= 0 ? null : Math.round(((inc - exp) / inc) * 100);
  s.perDay = Math.floor(exp / daysElapsed);
  s.projected = s.perDay * daysIn;
  s.expenseDelta = s.prevExpense > 0 ? Math.round(((exp - s.prevExpense) / s.prevExpense) * 100) : null;
  return s;
}

function buckets(ledger, p, r, now = Date.now()) {
  const rows = inRange(ledger.transactions, r);
  const out = [];
  if (p === 'WEEK' || p === 'MONTH') {
    const end = Math.min(r.end, addDaysMs(sod(now), 1));
    for (let c = r.start; c < end; c = addDaysMs(c, 1)) {
      const n = addDaysMs(c, 1);
      const sl = rows.filter(t => t.dateMillis >= c && t.dateMillis < n);
      out.push({ label: String(new Date(c).getDate()), start: c, income: income(sl), expense: expense(sl) });
    }
    return out;
  }
  const first = p === 'YEAR' ? r.start : (() => { const f = new Date(Math.min(now, ...ledger.transactions.map(t => t.dateMillis))); return new Date(f.getFullYear(), f.getMonth(), 1).getTime(); })();
  const count = p === 'YEAR' ? 12 : Math.min(60, Math.max(1, (new Date(now).getFullYear() - new Date(first).getFullYear()) * 12 + new Date(now).getMonth() - new Date(first).getMonth() + 1));
  for (let k = 0; k < count; k++) {
    const s = new Date(new Date(first).getFullYear(), new Date(first).getMonth() + k, 1).getTime();
    const e = new Date(new Date(s).getFullYear(), new Date(s).getMonth() + 1, 1).getTime();
    const sl = ledger.transactions.filter(t => t.dateMillis >= s && t.dateMillis < e);
    out.push({ label: MON[new Date(s).getMonth()], start: s, income: income(sl), expense: expense(sl) });
  }
  return out;
}

function balanceSeries(ledger, bs) {
  if (!bs.length) return [];
  let run = ledger.accounts.reduce((n, a) => n + (a.openingBalanceMinor || 0), 0) + ledger.transactions.filter(t => t.dateMillis < bs[0].start).reduce((n, t) => n + signed(t), 0);
  return bs.map(b => (run += b.income - b.expense));
}

function categoryBreakdown(ledger, rows, type) {
  const rel = rows.filter(t => t.type === type && !t.excludeFromStats);
  const total = rel.reduce((a, t) => a + t.amountMinor, 0);
  if (total <= 0) return [];
  const byId = new Map();
  rel.forEach(t => byId.set(t.categoryId, (byId.get(t.categoryId) || 0) + t.amountMinor));
  return [...byId.entries()].map(([id, amount]) => ({
    category: ledger.categories.find(c => c.id === id) || { id, name: 'Uncategorised', glyph: '' },
    amount, share: Math.round((amount / total) * 100), count: rel.filter(t => t.categoryId === id).length
  })).sort((a, b) => b.amount - a.amount);
}

function burnRate(ledger, now = Date.now()) {
  let total = 0, weight = 0;
  for (let off = 0; off >= -2; off--) {
    const r = rangeFor('MONTH', off, now);
    const spend = expense(inRange(ledger.transactions, r).filter(t => !t.excludeFromStats));
    if (off === 0) {
      const daysIn = Math.max(1, daysBetween(r.start, r.end));
      const done = Math.min(daysIn, Math.max(1, daysBetween(r.start, now)));
      if (done >= 5) { total += spend * daysIn / done; weight++; }
    } else { total += spend; weight++; }
  }
  return weight ? Math.round(total / weight) : 0;
}

function runway(ledger, now = Date.now()) {
  const burn = burnRate(ledger, now);
  if (burn <= 0) return null;
  const b = balance(ledger, now);
  return b <= 0 ? 0 : b / burn;
}

function budgetStatuses(ledger, now = Date.now()) {
  const r = rangeFor('MONTH', 0, now);
  const rows = inRange(ledger.transactions, r).filter(t => !t.excludeFromStats);
  const daysIn = Math.max(1, daysBetween(r.start, r.end));
  const done = Math.min(daysIn, Math.max(1, daysBetween(r.start, now)));
  return ledger.categories.filter(c => c.monthlyBudgetMinor > 0).map(c => {
    const spent = rows.filter(t => t.categoryId === c.id && t.type === 'EXPENSE').reduce((a, t) => a + t.amountMinor, 0);
    const used = Math.round((spent / c.monthlyBudgetMinor) * 100);
    const pace = Math.round((done / daysIn) * 100);
    const left = c.monthlyBudgetMinor - spent;
    return { category: c, spent, budget: c.monthlyBudgetMinor, used, pace, over: spent > c.monthlyBudgetMinor, ahead: spent <= c.monthlyBudgetMinor && used > pace + 8, safeDaily: Math.max(0, Math.floor(left / Math.max(1, daysIn - done))), left };
  }).sort((a, b) => (b.over - a.over) || b.used - a.used);
}

const FACTOR = { WEEKLY: 52 / 12, MONTHLY: 1, QUARTERLY: 1 / 3, YEARLY: 1 / 12 };
const recurringMonthly = (ledger, type) => ledger.recurring.filter(r => r.active && r.type === type).reduce((a, r) => a + Math.round(r.amountMinor * (FACTOR[r.periodicity] || 1)), 0);

/** Days in a row with no expense, counting back from today, never past the ledger's first day. */
function noSpendStreak(rows, now = Date.now()) {
  if (!rows.length) return 0;
  const first = sod(Math.min(...rows.map(t => Math.min(t.dateMillis, t.createdAt || t.dateMillis))));
  const spentOn = new Set(rows.filter(t => t.type === 'EXPENSE').map(t => sod(t.dateMillis)));
  let n = 0;
  for (let d = sod(now); d >= first && !spentOn.has(d); d = addDaysMs(d, -1)) n++;
  return n;
}

function insight(ledger, rows, slices, cur) {
  if (!rows.length) return null;
  const blown = budgetStatuses(ledger).find(b => b.over);
  if (blown) return `${label(blown.category)} is ${money(-blown.left, cur, { compact: true })} over its budget this month.`;
  const top = slices[0];
  if (top && top.share >= 35) return `${label(top.category)} took ${top.share}% of everything that went out — more than a third on one thing.`;
  const outs = rows.filter(t => t.type === 'EXPENSE');
  const largest = outs.sort((a, b) => b.amountMinor - a.amountMinor)[0];
  const totalOut = slices.reduce((a, s) => a + s.amount, 0);
  if (largest && totalOut > 0 && largest.amountMinor * 4 >= totalOut) {
    const name = largest.note || ledger.categories.find(c => c.id === largest.categoryId)?.name || 'One purchase';
    return `${name} alone was ${money(largest.amountMinor, cur, { compact: true })} — a quarter of the period's spending in a single entry.`;
  }
  if (rows.length >= 8) {
    const byDay = new Array(7).fill(0);
    outs.forEach(t => { byDay[new Date(t.dateMillis).getDay()] += t.amountMinor; });
    const k = byDay.indexOf(Math.max(...byDay));
    if (byDay[k] > 0) return `${WD[k]} is the expensive day: ${money(byDay[k], cur, { compact: true })} across the period.`;
  }
  return null;
}

// ---------------------------------------------------------------- charts
function trendChart(points, cur) {
  const W = 620, H = 200, L = 6, R = 6, T = 16, B = 22;
  if (points.length < 2) return '';
  const vals = points.map(p => p.v);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || Math.max(1, Math.abs(hi));
  const x = i => L + (i * (W - L - R)) / (points.length - 1);
  const y = v => T + (H - T - B) * (1 - (v - lo) / span);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const every = Math.ceil(points.length / 8);
  return `<svg viewBox="0 0 ${W} ${H}" class="pace m-trend">
    <defs><linearGradient id="mtg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--chart-fill-top)"/><stop offset="1" style="stop-color:var(--chart-fill-bottom)"/></linearGradient></defs>
    <path d="${d} L${x(points.length - 1)},${H - B} L${x(0)},${H - B} Z" fill="url(#mtg)"/>
    <path d="${d}" class="line"/>
    ${points.map((p, i) => (i % every === 0 || i === points.length - 1) ? `<text x="${x(i)}" y="${H - 5}" class="ax" text-anchor="middle">${esc(p.label)}</text>` : '').join('')}
    ${points.map((p, i) => { const cw = (W - L - R) / (points.length - 1); return `<g class="hit"><rect x="${(x(i) - cw / 2).toFixed(1)}" y="0" width="${cw.toFixed(1)}" height="${H - B}"/><circle cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="4.5" class="hit-dot"/><title>${esc(p.label)} · ${esc(money(p.v, cur, { compact: true }))}</title></g>`; }).join('')}
  </svg>`;
}

function flowChart(bs, cur) {
  const W = 620, H = 180, B = 22, T = 10;
  if (!bs.length) return '';
  const max = Math.max(1, ...bs.map(b => Math.max(b.income, b.expense)));
  const slot = W / bs.length, bw = Math.max(2, Math.min(14, slot * 0.34));
  const every = Math.ceil(bs.length / 8);
  return `<svg viewBox="0 0 ${W} ${H}" class="m-flowc">
    <line x1="0" y1="${H - B}" x2="${W}" y2="${H - B}" class="axis"/>
    ${bs.map((b, i) => {
      const cx = slot * i + slot / 2, h1 = (H - B - T) * b.income / max, h2 = (H - B - T) * b.expense / max;
      return `<rect x="${cx - bw - 1}" y="${H - B - h1}" width="${bw}" height="${h1}" rx="2" class="fin"/><rect x="${cx + 1}" y="${H - B - h2}" width="${bw}" height="${h2}" rx="2" class="fout"/>
        ${i % every === 0 ? `<text x="${cx}" y="${H - 5}" class="ax" text-anchor="middle">${esc(b.label)}</text>` : ''}
        <g class="hit"><rect x="${(slot * i).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${H - B}"/><title>${esc(b.label)} · +${esc(money(b.income, cur, { compact: true }))}  −${esc(money(b.expense, cur, { compact: true }))}</title></g>`;
    }).join('')}
  </svg>`;
}

// ---------------------------------------------------------------- the Pro panel (MoneyProPanel)
// Under the Pro look the analysis cards become an instrument panel: the numbers in a grid, each
// with the one figure that gives it meaning and a small graphic. The spend race - this period's
// CUMULATIVE spending against the previous period's, day by day - is the chart that answers "am I
// spending faster than last month" while the month is still running.
function sparkline(vals, w = 120, h = 30) {
  if (vals.length < 2 || Math.max(...vals) <= 0) return `<svg viewBox="0 0 ${w} ${h}" class="mp-spark"></svg>`;
  const max = Math.max(...vals), x = i => (i * w) / (vals.length - 1), y = v => h - 2 - (h - 4) * (v / max);
  return `<svg viewBox="0 0 ${w} ${h}" class="mp-spark" preserveAspectRatio="none"><path d="${vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/></svg>`;
}
const meter = k => `<div class="mp-meter"><i style="width:${Math.round(Math.max(0, Math.min(1, k)) * 100)}%"></i></div>`;

function raceChart(now, before, labels, cur) {
  const W = 620, H = 190, T = 14, B = 22;
  const n = Math.max(now.length, before.length);
  const max = Math.max(1, ...now, ...before);
  const x = i => 6 + (i * (W - 12)) / Math.max(1, n - 1), y = v => T + (H - T - B) * (1 - v / max);
  const path = a => a.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const every = Math.ceil(n / 8);
  const last = now.length - 1;
  return `<svg viewBox="0 0 ${W} ${H}" class="mp-race">
    ${before.length > 1 ? `<path d="${path(before)}" class="before"/>` : ''}
    <path d="${path(now)}" class="now"/>
    ${last >= 0 ? `<circle cx="${x(last)}" cy="${y(now[last])}" r="4" class="now-dot"/><text x="${Math.min(W - 40, x(last) + 8)}" y="${y(now[last]) - 8}" class="ax">${esc(money(Math.round(now[last]), cur, { compact: true }))}</text>` : ''}
    ${labels.map((l, i) => (i % every === 0 || i === labels.length - 1) ? `<text x="${x(i)}" y="${H - 5}" class="ax" text-anchor="middle">${esc(l)}</text>` : '').join('')}
    ${Array.from({ length: n }, (_, i) => labels[i] ?? String(i + 1)).map((l, i) => { const cw = (W - 12) / Math.max(1, n - 1); const a = i < now.length ? money(Math.round(now[i]), cur, { compact: true }) : '–'; const b = i < before.length ? money(Math.round(before[i]), cur, { compact: true }) : '–'; return `<g class="hit"><rect x="${(x(i) - cw / 2).toFixed(1)}" y="0" width="${cw.toFixed(1)}" height="${H - B}"/><title>${esc(l)} · ${esc(a)} / ${esc(b)}</title></g>`; }).join('')}
  </svg>`;
}

function proPanel(ledger, sum, bs, cur, now = Date.now()) {
  const prevRef = period === 'WEEK' ? 'last week' : period === 'MONTH' ? 'last month' : period === 'YEAR' ? 'last year' : 'before';
  const bal = balance(ledger, now);
  const tile = (k, v, d, g = '') => `<div class="mp-tile"><span class="eyebrow">${k}</span><b>${v}</b>${d ? `<span class="small muted">${d}</span>` : ''}${g}</div>`;
  const delta = (a, b) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);
  const deltaText = p => p == null ? `nothing from ${prevRef} to compare with` : p > 0 ? `▲ ${p}% more than ${prevRef}` : p < 0 ? `▼ ${-p}% less than ${prevRef}` : `level with ${prevRef}`;
  const statRows = sum.rows.filter(t => !t.excludeFromStats);
  const netCap = !sum.rows.length ? 'Nothing recorded in this period yet.' : sum.net > 0 ? `Up ${money(sum.net, cur, { compact: true })} over the period.` : sum.net < 0 ? `Down ${money(-sum.net, cur, { compact: true })} over the period.` : 'Level over the period.';
  // The spend race: cumulative spending, this period against the one before, day by day.
  let race = '';
  if (period === 'WEEK' || period === 'MONTH') {
    const cum = (r, count) => { const out = []; let run = 0; for (let i = 0; i < count; i++) { const a = addDaysMs(r.start, i), b = addDaysMs(a, 1); run += expense(ledger.transactions.filter(t => !t.excludeFromStats && t.dateMillis >= a && t.dateMillis < b)); out.push(run / 1); } return out; };
    const nowR = sum.range, prevR = rangeFor(period, offset - 1, now);
    const elapsed = Math.min(daysBetween(nowR.start, nowR.end), Math.max(1, daysBetween(nowR.start, Math.min(now, nowR.end - 1)) + 1));
    const cn = cum(nowR, elapsed), cb = cum(prevR, daysBetween(prevR.start, prevR.end));
    if (cn.length >= 2) {
      const diff = cn[cn.length - 1] - (cb[cn.length - 1] ?? NaN);
      const cap = isNaN(diff) ? `Nothing from ${prevRef} to race against yet.` : diff > 0 ? `${money(diff, cur, { compact: true })} ahead of ${prevRef} at this point.` : diff < 0 ? `${money(-diff, cur, { compact: true })} behind ${prevRef} at this point.` : `Exactly level with ${prevRef}.`;
      race = `<div class="mp-h">SPENDING PACE</div><div class="mp-tile wide"><span class="eyebrow">${period === 'WEEK' ? 'WEEK' : 'MONTH'} VS ${prevRef.toUpperCase()}</span>${raceChart(cn, cb, Array.from({ length: Math.max(cn.length, cb.length) }, (_, i) => String(new Date(addDaysMs(nowR.start, i)).getDate())), cur)}<span class="small muted">${cap}</span><span class="mp-legend"><i class="now"></i>NOW <i class="before"></i>${prevRef.toUpperCase()}</span></div>`;
    }
  }
  const slices = categoryBreakdown(ledger, sum.rows, 'EXPENSE').slice(0, 7);
  const maxSlice = Math.max(1, ...slices.map(x => x.amount));
  const byDay = [0, 0, 0, 0, 0, 0, 0];                    // Monday first
  statRows.filter(t => t.type === 'EXPENSE').forEach(t => { byDay[(new Date(t.dateMillis).getDay() + 6) % 7] += t.amountMinor; });
  const avgDay = byDay.reduce((a, v) => a + v, 0) / 7;
  const heavy = byDay.indexOf(Math.max(...byDay));
  const WDN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const maxDay = Math.max(1, ...byDay);
  const streak = noSpendStreak(ledger.transactions, now);
  const spentOn = new Set(ledger.transactions.filter(t => t.type === 'EXPENSE').map(t => sod(t.dateMillis)));
  const last7 = Array.from({ length: 7 }, (_, i) => !spentOn.has(addDaysMs(sod(now), i - 6)));
  const burn = burnRate(ledger, now);
  const burnSeries = Array.from({ length: 6 }, (_, i) => expense(inRange(ledger.transactions, rangeFor('MONTH', i - 5, now)).filter(t => !t.excludeFromStats)));
  const run = runway(ledger, now);
  const runText = run == null ? '—' : run >= 99 ? '99+' : run.toFixed(1).replace('.', ',');
  const runCap = run == null ? 'Record some spending and this starts working.' : bal <= 0 ? 'Nothing left to run on.' : `What you have divided by ${money(burn, cur, { compact: true })} a month. This is the number that turns a balance into a deadline — ${runText} months.`;
  const rec = recurringMonthly(ledger, 'EXPENSE');
  const biggest = statRows.filter(t => t.type === 'EXPENSE').sort((a, b) => b.amountMinor - a.amountMinor)[0];
  const bigLabel = biggest ? `${biggest.note || ledger.categories.find(c => c.id === biggest.categoryId)?.name || 'One entry'} · ${new Date(biggest.dateMillis).getDate()} ${MON[new Date(biggest.dateMillis).getMonth()]}` : null;
  return `<div class="mp">
    <div class="mp-h">POSITION · ${esc(sum.range.label.toUpperCase())}</div>
    <div class="mp-tile wide"><span class="eyebrow">BALANCE</span><b class="big">${money(bal, cur, { compact: true })}</b><span class="small muted">${esc(netCap)}</span></div>
    ${race}
    <div class="mp-h">IN AND OUT</div>
    <div class="mp-row">${tile('MONEY IN', money(sum.income, cur, { compact: true }), deltaText(delta(sum.income, sum.prevIncome)), sparkline(bs.map(b => b.income)))}${tile('MONEY OUT', money(sum.expense, cur, { compact: true }), deltaText(delta(sum.expense, sum.prevExpense)), sparkline(bs.map(b => b.expense)))}</div>
    <div class="mp-row">${tile('KEPT', money(sum.net, cur, { sign: true, compact: true }), sum.net >= 0 ? 'stayed in your pocket' : 'more out than in')}${tile('SAVINGS RATE', sum.savingsRate == null ? '—' : `${sum.savingsRate}%`, sum.savingsRate == null ? 'no income recorded' : 'of everything that came in', meter((sum.savingsRate || 0) / 100))}</div>
    ${slices.length ? `<div class="mp-h">WHERE IT GOES</div><div class="mp-tile wide"><span class="eyebrow">BY CATEGORY</span>
      <div class="mp-rank">${slices.map(x => `<div class="mp-rk"><span class="mp-rk-l">${esc(label(x.category))}</span><span class="mp-rk-bar"><i style="width:${(x.amount / maxSlice) * 100}%"></i></span><span class="mp-rk-v">${money(x.amount, cur, { compact: true })}</span><span class="small muted">${x.share}% · ${x.count}×</span></div>`).join('')}</div>
      <span class="small muted">${esc(label(slices[0].category))} leads with ${slices[0].share}% of everything that went out.</span></div>` : ''}
    ${byDay.some(v => v > 0) ? `<div class="mp-h">RHYTHM</div><div class="mp-tile wide"><span class="eyebrow">SPENDING BY WEEKDAY</span>
      <div class="mp-caps">${byDay.map((v, i) => `<div class="mp-cap ${i === heavy ? 'hi' : ''}"><span class="small muted">${v ? money(v, '', { compact: true }).trim() : ''}</span><span class="mp-cap-track"><i style="height:${(v / maxDay) * 100}%"></i></span><span class="eyebrow">${WDN[i].slice(0, 3).toUpperCase()}</span></div>`).join('')}<em class="mp-avg" style="bottom:calc(22px + ${(avgDay / maxDay) * 100}% * .72)">AVG</em></div>
      <span class="small muted">${WDN[heavy]} is your most expensive day — ${money(byDay[heavy], cur, { compact: true })} across the period.</span></div>` : ''}
    <div class="mp-row">${tile('NO-SPEND', String(streak), `day${streak === 1 ? '' : 's'} in a row`, `<div class="mp-dots">${last7.map(f => `<i class="${f ? 'on' : ''}"></i>`).join('')}</div>`)}${tile('PER DAY', money(sum.perDay, cur, { compact: true }), `over ${sum.daysElapsed} day${sum.daysElapsed === 1 ? '' : 's'}`)}</div>
    <div class="mp-h">RUNWAY</div>
    <div class="mp-tile wide"><span class="eyebrow">MONTHS LEFT AT THIS RATE</span><b class="big">${runText}</b><span class="small muted">${esc(runCap)}</span></div>
    <div class="mp-row">${tile('BURN', money(burn, cur, { compact: true }), 'a month, averaged', sparkline(burnSeries))}${tile('ON REPEAT', money(rec, cur, { compact: true }), burn > 0 ? `${Math.round((rec * 100) / burn)}% of your burn` : 'a month, before you decide anything', meter(burn > 0 ? rec / burn : 0))}</div>
    ${bigLabel ? `<div class="mp-tile wide"><span class="eyebrow">BIGGEST SINGLE ENTRY</span><b class="big">${money(biggest.amountMinor, cur, { compact: true })}</b><span class="small muted">${esc(bigLabel)}</span></div>` : ''}
  </div>`;
}

/** Days with money moving: solid dot = spending, ring = income (the phone's moneyMarks). */
function moneyMarks(ledger) {
  const m = new Map();
  ledger.transactions.forEach(t => { const d = sod(t.dateMillis); m.set(d, (m.get(d) || 0) | (t.type === 'EXPENSE' ? 1 : 2)); });
  return m;
}

/** Holding (right-clicking) a transaction: the phone's long-press options. */
function rowMenu(t, at) {
  popMenu(at, `<button class="dp-row" data-o="edit">Edit</button>
    <button class="dp-row" data-o="dup">Duplicate to today</button>
    <button class="dp-row" data-o="stats">${t.excludeFromStats ? 'Include in stats again' : 'Keep out of stats'}</button>
    <button class="dp-row danger" data-o="del">Delete</button>`, (m, close) => {
    m.querySelectorAll('[data-o]').forEach(b => b.onclick = async () => {
      close();
      const o = b.dataset.o;
      if (o === 'edit') entrySheet(t.type, t);
      if (o === 'dup') { update(x => { x.money.transactions.push(newTransaction({ ...t, id: undefined, dateMillis: Date.now(), createdAt: Date.now() })); }); toast('Duplicated to today'); }
      if (o === 'stats') { update(x => { const r = x.money.transactions.find(y => y.id === t.id); if (r) r.excludeFromStats = !r.excludeFromStats; }); toast(t.excludeFromStats ? 'Back in the charts' : 'Kept out of the charts'); }
      if (o === 'del' && await confirmSheet('Delete this entry?', 'The balance will be recalculated.')) update(x => { x.money.transactions = x.money.transactions.filter(y => y.id !== t.id); tombstone(x, 'money', `t:${t.id}`); });
    });
  });
}

// ---------------------------------------------------------------- sheets
function field(id, lbl, value = '', attrs = '') { return `<label class="m-field"><span>${esc(lbl)}</span><input class="field" id="${id}" value="${esc(value)}" ${attrs}></label>`; }
const toInput = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fromInput = v => { const [y, m, d] = (v || '').split('-').map(Number); return y ? new Date(y, m - 1, d, 12).getTime() : null; };

const dayLabel = ms => new Date(ms).toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** draft = what was typed before a side trip (day picker, category edit) closed the sheet. */
function entrySheet(type, existing = null, draft = null) {
  const ledger = getState().money;
  const cur = ledger.currencyCode;
  const e = draft ? { ...draft } : existing ? { ...existing } : { type, amountMinor: null, note: '', categoryId: '', accountId: '', dateMillis: Date.now(), excludeFromStats: false };
  const accounts = [...ledger.accounts].sort(byOrder);
  if (!accounts.some(a => a.id === e.accountId)) e.accountId = accounts[0]?.id || '';
  return openSheet((el, close) => {
    const draw = () => {
      const cats = ledger.categories.filter(c => c.type === e.type).sort(byOrder);
      // No fixed default: the category this type was last used with, else the first one.
      const last = [...ledger.transactions].filter(t => t.type === e.type && cats.some(c => c.id === t.categoryId)).sort((a, b) => b.dateMillis - a.dateMillis)[0];
      if (!cats.some(c => c.id === e.categoryId)) e.categoryId = last?.categoryId || cats[0]?.id || '';
      el.innerHTML = `<div class="row-between"><h2>${existing ? 'Edit' : e.type === 'EXPENSE' ? 'Expense' : 'Income'}</h2>
          <div class="dg-seg"><button class="${e.type === 'EXPENSE' ? 'on' : ''}" data-t="EXPENSE" style="width:auto;padding:0 14px">OUT</button><button class="${e.type === 'INCOME' ? 'on' : ''}" data-t="INCOME" style="width:auto;padding:0 14px">IN</button></div></div>
        <div class="stack">
          <div class="m-amount-row"><input class="m-amount" id="ma" inputmode="decimal" placeholder="0,00" value="${inputMinor(e.amountMinor)}" autofocus><span class="m-cur">${esc(cur)}</span></div>
          <div class="eyebrow">CATEGORY</div>
          <div class="chips">${cats.map(c => `<button class="chip ${c.id === e.categoryId ? 'on' : ''}" data-c="${esc(c.id)}">${esc(label(c))}</button>`).join('')}<button class="chip" data-newcat>+ New</button></div>
          <div class="small muted" style="margin-top:-6px">Click to pick · double-click to edit · triple-click to delete</div>
          ${accounts.length > 1 ? `<div class="eyebrow">WALLET</div><div class="chips">${accounts.map(a => `<button class="chip ${a.id === e.accountId ? 'on' : ''}" data-a="${esc(a.id)}">${esc(label(a))}</button>`).join('')}</div>` : ''}
          <div class="row" style="gap:12px"><input class="field" id="mn" placeholder="Note" value="${esc(e.note || '')}"><button class="field m-date" id="md" title="Pick a day">${dayLabel(e.dateMillis)}</button></div>
          <div class="row" style="gap:10px"><span class="switch ${e.excludeFromStats ? 'on' : ''}" id="mx" style="cursor:pointer"></span><span class="small muted">Don't count in stats</span><button class="m-info" id="mxi" title="What does this do?">i</button></div>
        </div>
        <div class="actions">${existing ? '<button class="btn ghost" data-act="delete" style="margin-right:auto">Delete</button><button class="btn ghost" data-act="dup">Duplicate</button>' : ''}<button class="btn ghost" data-act="cancel">Cancel</button><button class="btn solid" data-act="save">Save</button></div>`;
      const keep = () => { e.amountMinor = parseMinor(el.querySelector('#ma').value) ?? e.amountMinor; e.note = el.querySelector('#mn').value; };
      el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { keep(); e.type = b.dataset.t; draw(); });
      // 1 click picks, 2 edits, 3 deletes. The edit waits a beat so a third click can still win.
      let pending = null;
      el.querySelectorAll('[data-c]').forEach(b => b.onclick = ev => {
        clearTimeout(pending);
        const cat = getState().money.categories.find(c => c.id === b.dataset.c);
        if (!cat) return;
        if (ev.detail >= 3) {
          keep();
          update(x => { x.money.categories = x.money.categories.filter(y => y.id !== cat.id); tombstone(x, 'money', `c:${cat.id}`); });
          toast(`${cat.name} removed - its entries keep their amounts`);
          if (e.categoryId === cat.id) e.categoryId = '';
          return draw();
        }
        if (ev.detail === 2) { pending = setTimeout(async () => { keep(); close(); await categorySheet(cat); entrySheet(e.type, existing, e); }, 300); return; }
        e.categoryId = b.dataset.c; el.querySelectorAll('[data-c]').forEach(x => x.classList.toggle('on', x === b));
      });
      el.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { e.accountId = b.dataset.a; el.querySelectorAll('[data-a]').forEach(x => x.classList.toggle('on', x === b)); });
      el.querySelector('[data-newcat]').onclick = async () => { keep(); close(); const c = await categorySheet(null, e.type); entrySheet(e.type, existing, { ...e, categoryId: c?.id || e.categoryId }); };
      el.querySelector('#mx').onclick = () => { e.excludeFromStats = !e.excludeFromStats; el.querySelector('#mx').classList.toggle('on', e.excludeFromStats); };
      el.querySelector('#mxi').onclick = () => toast('Not counted: the entry stays in the list and the balance, but leaves charts, totals and categories out of it. For moving money between your own wallets, or a refund you only passed on.', { ms: 7000 });
      // The phone's day picker: one click on the date, the whole button, opens the month grid.
      el.querySelector('#md').onclick = async () => {
        keep(); close();
        const now = Date.now();
        const day = await pickDay({ selected: e.dateMillis, allowFuture: true, marks: moneyMarks(ledger), legend: '● spending   ○ income', quick: [['Today', now], ['Yesterday', addDaysMs(sod(now), -1)]] });
        if (day) e.dateMillis = day;
        entrySheet(e.type, existing, e);
      };
      el.querySelector('[data-act="cancel"]').onclick = () => close();
      const del = el.querySelector('[data-act="delete"]');
      if (del) del.onclick = async () => {
        close();
        if (await confirmSheet('Delete this entry?', 'The balance will be recalculated.')) update(x => { x.money.transactions = x.money.transactions.filter(y => y.id !== existing.id); tombstone(x, 'money', `t:${existing.id}`); });
      };
      const dup = el.querySelector('[data-act="dup"]');
      if (dup) dup.onclick = () => { close(); update(x => { x.money.transactions.push(newTransaction({ ...existing, id: undefined, dateMillis: Date.now() })); }); toast('Duplicated for today'); };
      const save = () => {
        const minor = parseMinor(el.querySelector('#ma').value);
        if (!minor) return shake(el.querySelector('.m-amount-row'));
        update(x => {
          const data = { type: e.type, amountMinor: minor, note: el.querySelector('#mn').value.trim(), categoryId: e.categoryId, accountId: e.accountId,
            dateMillis: e.dateMillis || Date.now(), excludeFromStats: !!e.excludeFromStats };
          const row = existing && x.money.transactions.find(y => y.id === existing.id);
          if (row) Object.assign(row, data); else x.money.transactions.push(newTransaction(data));
        });
        play('coin');
        close();
      };
      el.querySelector('[data-act="save"]').onclick = save;
      el.querySelectorAll('input.field, .m-amount').forEach(i => i.onkeydown = ev => { if (ev.key === 'Enter') save(); });
    };
    draw();
  }, { width: 560 });
}

function categorySheet(existing, type = 'EXPENSE') {
  const cur = getState().money.currencyCode;
  return openSheet((el, close) => {
    const c = existing ? { ...existing } : { name: '', glyph: '', type, monthlyBudgetMinor: 0 };
    el.innerHTML = `<h2>${existing ? 'Category' : 'New category'}</h2><div class="stack">
        ${field('cn', 'Name', c.name, 'autofocus maxlength="40"')}
        ${c.type === 'EXPENSE' ? field('cb', `Monthly budget (${cur}, empty = none)`, inputMinor(c.monthlyBudgetMinor), 'inputmode="decimal"') : ''}
      </div>
      <div class="actions">${existing ? '<button class="btn ghost" data-v="del" style="margin-right:auto">Delete</button>' : ''}<button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
    el.querySelector('[data-v="0"]').onclick = () => close(null);
    const del = el.querySelector('[data-v="del"]');
    if (del) del.onclick = () => { update(x => { x.money.categories = x.money.categories.filter(y => y.id !== existing.id); tombstone(x, 'money', `c:${existing.id}`); }); toast('Category removed - its entries keep their amounts'); close(null); };
    el.querySelector('[data-v="1"]').onclick = () => {
      const name = el.querySelector('#cn').value.trim();
      if (!name) return shake(el.querySelector('#cn'));
      const glyph = c.glyph || '';
      const budget = c.type === 'EXPENSE' ? (parseMinor(el.querySelector('#cb').value) || 0) : 0;
      let saved;
      update(x => {
        const row = existing && x.money.categories.find(y => y.id === existing.id);
        if (row) { Object.assign(row, { name, glyph, monthlyBudgetMinor: budget }); saved = row; }
        else { saved = { id: crypto.randomUUID(), name, glyph, type: c.type, monthlyBudgetMinor: budget, builtIn: false, sortOrder: x.money.categories.length }; x.money.categories.push(saved); }
      });
      close(saved);
    };
  }, { width: 480 });
}

function budgetSheet() {
  const ledger = getState().money;
  const cats = ledger.categories.filter(c => c.type === 'EXPENSE').sort(byOrder);
  let pick = cats.find(c => !c.monthlyBudgetMinor)?.id || cats[0]?.id;
  openSheet((el, close) => {
    const draw = () => {
      const c = cats.find(x => x.id === pick);
      el.innerHTML = `<h2>Monthly budget</h2><div class="set-sub" style="margin-bottom:10px">A ceiling for one category, month by month. The bar shows how fast it is going against how far the month is.</div>
        <div class="chips">${cats.map(x => `<button class="chip ${x.id === pick ? 'on' : ''}" data-c="${esc(x.id)}">${esc(label(x))}${x.monthlyBudgetMinor ? ' ●' : ''}</button>`).join('')}</div>
        <div class="m-amount-row" style="margin-top:14px"><input class="m-amount" id="bb" inputmode="decimal" placeholder="0,00" value="${inputMinor(c?.monthlyBudgetMinor)}" autofocus><span class="m-cur">${esc(ledger.currencyCode)}</span></div>
        <div class="actions">${c?.monthlyBudgetMinor ? '<button class="btn ghost" data-v="rm" style="margin-right:auto">Remove budget</button>' : ''}<button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Set</button></div>`;
      el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { pick = b.dataset.c; draw(); });
      el.querySelector('[data-v="0"]').onclick = () => close();
      const set = v => { update(x => { const row = x.money.categories.find(y => y.id === pick); if (row) row.monthlyBudgetMinor = v; }); close(); toast(v ? 'Budget set' : 'Budget removed'); };
      const rm = el.querySelector('[data-v="rm"]');
      if (rm) rm.onclick = () => set(0);
      el.querySelector('[data-v="1"]').onclick = () => { const v = parseMinor(el.querySelector('#bb').value); if (!v) return shake(el.querySelector('.m-amount-row')); set(v); };
    };
    draw();
  }, { width: 560 });
}

function goalSheet(existing) {
  const cur = getState().money.currencyCode;
  openSheet((el, close) => {
    const g = existing ? { ...existing } : { name: '', glyph: '◎', targetMinor: 0, savedMinor: 0, deadlineMillis: null };
    el.innerHTML = `<h2>${existing ? 'Goal' : 'New goal'}</h2><div class="stack">
        ${field('gn', 'What it is for', g.name, 'autofocus maxlength="50"')}
        <div class="row" style="gap:12px">${field('gt', `Target (${cur})`, inputMinor(g.targetMinor), 'inputmode="decimal"')}${field('gs', `Already put in (${cur})`, inputMinor(g.savedMinor), 'inputmode="decimal"')}</div>
        <label class="m-field"><span>By (optional)</span><input type="date" class="field" id="gd" value="${g.deadlineMillis ? toInput(g.deadlineMillis) : ''}"></label>
      </div>
      <div class="actions">${existing ? '<button class="btn ghost" data-v="del" style="margin-right:auto">Delete</button>' : ''}<button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
    el.querySelector('[data-v="0"]').onclick = () => close();
    const del = el.querySelector('[data-v="del"]');
    if (del) del.onclick = () => { update(x => { x.money.goals = x.money.goals.filter(y => y.id !== existing.id); tombstone(x, 'money', `g:${existing.id}`); }); close(); };
    el.querySelector('[data-v="1"]').onclick = () => {
      const name = el.querySelector('#gn').value.trim();
      const target = parseMinor(el.querySelector('#gt').value);
      if (!name) return shake(el.querySelector('#gn'));
      if (!target) return shake(el.querySelector('#gt'));
      const data = { name, targetMinor: target, savedMinor: parseMinor(el.querySelector('#gs').value) || 0, deadlineMillis: fromInput(el.querySelector('#gd').value) };
      update(x => {
        const row = existing && x.money.goals.find(y => y.id === existing.id);
        if (row) Object.assign(row, data); else x.money.goals.push({ id: crypto.randomUUID(), glyph: '◎', createdAt: Date.now(), ...data });
      });
      close();
    };
  }, { width: 520 });
}

function putIntoGoal(goal) {
  const cur = getState().money.currencyCode;
  openSheet((el, close) => {
    el.innerHTML = `<h2>Put into “${esc(goal.name)}”</h2>
      <div class="m-amount-row"><input class="m-amount" id="pa" inputmode="decimal" placeholder="0,00" autofocus><span class="m-cur">${esc(cur)}</span></div>
      <div class="set-sub" style="margin-top:8px">Now in it: ${money(goal.savedMinor, cur)} of ${money(goal.targetMinor, cur)}. A minus amount takes money back out.</div>
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Add</button></div>`;
    el.querySelector('[data-v="0"]').onclick = () => close();
    const go = () => {
      const raw = el.querySelector('#pa').value.trim();
      const neg = raw.startsWith('-') || raw.startsWith('−');
      const v = parseMinor(raw.replace(/^[-−]/, ''));
      if (!v) return shake(el.querySelector('.m-amount-row'));
      update(x => { const g = x.money.goals.find(y => y.id === goal.id); if (g) g.savedMinor = Math.max(0, g.savedMinor + (neg ? -v : v)); });
      play('coin');
      close();
    };
    el.querySelector('[data-v="1"]').onclick = go;
    el.querySelector('#pa').onkeydown = ev => { if (ev.key === 'Enter') go(); };
  }, { width: 460 });
}

function recurringSheet(existing) {
  const ledger = getState().money;
  const cur = ledger.currencyCode;
  openSheet((el, close) => {
    const r = existing ? { ...existing } : { name: '', glyph: '↻', amountMinor: 0, type: 'EXPENSE', categoryId: '', accountId: ledger.accounts[0]?.id || '', periodicity: 'MONTHLY', nextDueMillis: Date.now(), active: true, autoPost: true };
    const draw = () => {
      const cats = ledger.categories.filter(c => c.type === r.type).sort(byOrder);
      if (!cats.some(c => c.id === r.categoryId)) r.categoryId = cats[0]?.id || '';
      el.innerHTML = `<h2>${existing ? 'Recurring' : 'New recurring'}</h2><div class="stack">
          <div class="row" style="gap:12px">${field('rn', 'Name (Netflix, rent, salary…)', r.name, 'autofocus maxlength="50"')}${field('ra', `Amount (${cur})`, inputMinor(r.amountMinor), 'inputmode="decimal"')}</div>
          <div class="chips"><button class="chip ${r.type === 'EXPENSE' ? 'on' : ''}" data-t="EXPENSE">Money out</button><button class="chip ${r.type === 'INCOME' ? 'on' : ''}" data-t="INCOME">Money in</button></div>
          <div class="eyebrow">HOW OFTEN</div>
          <div class="chips">${[['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['QUARTERLY', 'Every 3 months'], ['YEARLY', 'Yearly']].map(([k, l]) => `<button class="chip ${r.periodicity === k ? 'on' : ''}" data-p="${k}">${l}</button>`).join('')}</div>
          <div class="eyebrow">CATEGORY</div>
          <div class="chips">${cats.map(c => `<button class="chip ${c.id === r.categoryId ? 'on' : ''}" data-c="${esc(c.id)}">${esc(label(c))}</button>`).join('')}</div>
          <label class="m-field"><span>Next due</span><input type="date" class="field" id="rd" value="${toInput(r.nextDueMillis)}"></label>
          <div class="set-sub">The phone books it on the day it falls due - the laptop only keeps the list, so nothing is ever booked twice.</div>
        </div>
        <div class="actions">${existing ? '<button class="btn ghost" data-v="del" style="margin-right:auto">Delete</button>' : ''}<button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
      const keep = () => { r.name = el.querySelector('#rn').value; r.amountMinor = parseMinor(el.querySelector('#ra').value) || 0; r.nextDueMillis = fromInput(el.querySelector('#rd').value) || r.nextDueMillis; };
      el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { keep(); r.type = b.dataset.t; draw(); });
      el.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { keep(); r.periodicity = b.dataset.p; draw(); });
      el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { keep(); r.categoryId = b.dataset.c; draw(); });
      el.querySelector('[data-v="0"]').onclick = () => close();
      const del = el.querySelector('[data-v="del"]');
      if (del) del.onclick = () => { update(x => { x.money.recurring = x.money.recurring.filter(y => y.id !== existing.id); tombstone(x, 'money', `r:${existing.id}`); }); close(); };
      el.querySelector('[data-v="1"]').onclick = () => {
        keep();
        if (!r.name.trim()) return shake(el.querySelector('#rn'));
        if (!r.amountMinor) return shake(el.querySelector('#ra'));
        update(x => {
          const row = existing && x.money.recurring.find(y => y.id === existing.id);
          const data = { ...r, name: r.name.trim() };
          if (row) Object.assign(row, data); else x.money.recurring.push({ ...data, id: crypto.randomUUID() });
        });
        close();
      };
    };
    draw();
  }, { width: 620 });
}

function walletsSheet() {
  openSheet((el, close) => {
    const draw = () => {
      const ledger = getState().money;
      const cur = ledger.currencyCode;
      el.innerHTML = `<h2>Wallets</h2><div class="m-wallets">${[...ledger.accounts].sort(byOrder).map(a => `
          <div class="m-wallet"><div><b>${esc(label(a))}</b><div class="small muted">${money(accountBalance(ledger, a), cur)}${a.excludeFromTotal ? ' · kept out of the total' : ''}</div></div><button class="textbtn" data-w="${esc(a.id)}">EDIT</button></div>`).join('')}</div>
        <div class="actions"><button class="btn ghost" data-v="add" style="margin-right:auto">+ New wallet</button><button class="btn solid" data-v="0">Done</button></div>`;
      el.querySelector('[data-v="0"]').onclick = () => close();
      el.querySelector('[data-v="add"]').onclick = () => walletEdit(null, draw, el);
      el.querySelectorAll('[data-w]').forEach(b => b.onclick = () => walletEdit(getState().money.accounts.find(a => a.id === b.dataset.w), draw, el));
    };
    draw();
  }, { width: 560 });
}

function walletEdit(a, redraw, el) {
  const cur = getState().money.currencyCode;
  const w = a ? { ...a } : { name: '', glyph: '', openingBalanceMinor: 0, excludeFromTotal: false };
  el.innerHTML = `<h2>${a ? 'Wallet' : 'New wallet'}</h2><div class="stack">
      ${field('wn', 'Name', w.name, 'autofocus maxlength="40"')}
      ${field('wo', `What was in it when you started (${cur})`, inputMinor(w.openingBalanceMinor), 'inputmode="decimal"')}
      <label class="row press" style="cursor:pointer;gap:10px" id="wx"><span class="switch ${w.excludeFromTotal ? 'on' : ''}"></span><span class="small muted">Keep out of the total balance (savings you don't spend from)</span></label>
    </div>
    <div class="actions">${a && getState().money.accounts.length > 1 ? '<button class="btn ghost" data-v="del" style="margin-right:auto">Delete</button>' : ''}<button class="btn ghost" data-v="0">Back</button><button class="btn solid" data-v="1">Save</button></div>`;
  el.querySelector('#wx').onclick = () => { w.excludeFromTotal = !w.excludeFromTotal; el.querySelector('#wx .switch').classList.toggle('on', w.excludeFromTotal); };
  el.querySelector('[data-v="0"]').onclick = redraw;
  const del = el.querySelector('[data-v="del"]');
  if (del) del.onclick = () => { update(x => { x.money.accounts = x.money.accounts.filter(y => y.id !== a.id); tombstone(x, 'money', `a:${a.id}`); }); toast('Wallet removed'); redraw(); };
  el.querySelector('[data-v="1"]').onclick = () => {
    const name = el.querySelector('#wn').value.trim();
    if (!name) return shake(el.querySelector('#wn'));
    const data = { name, openingBalanceMinor: parseMinor(el.querySelector('#wo').value) || 0, excludeFromTotal: w.excludeFromTotal };
    update(x => {
      const row = a && x.money.accounts.find(y => y.id === a.id);
      if (row) Object.assign(row, data); else x.money.accounts.push({ id: crypto.randomUUID(), glyph: '', sortOrder: x.money.accounts.length, ...data });
    });
    redraw();
  };
}

function categoriesSheet() {
  openSheet((el, close) => {
    const draw = () => {
      const cats = getState().money.categories.sort(byOrder);
      const col = t => cats.filter(c => c.type === t).map(c => `<button class="chip" data-c="${esc(c.id)}">${esc(label(c))}${c.monthlyBudgetMinor ? ' ●' : ''}</button>`).join('');
      el.innerHTML = `<h2>Categories</h2><div class="eyebrow">MONEY OUT</div><div class="chips" style="margin:8px 0 16px">${col('EXPENSE')}<button class="chip" data-new="EXPENSE">+ New</button></div>
        <div class="eyebrow">MONEY IN</div><div class="chips" style="margin-top:8px">${col('INCOME')}<button class="chip" data-new="INCOME">+ New</button></div>
        <div class="actions"><button class="btn solid" data-v="0">Done</button></div>`;
      el.querySelector('[data-v="0"]').onclick = () => close();
      el.querySelectorAll('[data-c]').forEach(b => b.onclick = async () => { close(); await categorySheet(getState().money.categories.find(c => c.id === b.dataset.c)); categoriesSheet(); });
      el.querySelectorAll('[data-new]').forEach(b => b.onclick = async () => { close(); await categorySheet(null, b.dataset.new); categoriesSheet(); });
    };
    draw();
  }, { width: 640 });
}

function currencySheet() {
  const ledger = getState().money;
  openSheet((el, close) => {
    el.innerHTML = `<h2>Currency</h2><div class="chips">${['PLN', 'EUR', 'USD', 'GBP', 'CHF', 'CZK', 'SEK', 'NOK'].map(c => `<button class="chip ${c === ledger.currencyCode ? 'on' : ''}" data-cc="${c}">${c}</button>`).join('')}</div>
      ${field('cc', 'Or any symbol', ledger.currencyCode, 'maxlength="6"')}
      <div class="set-sub" style="margin-top:8px">Only the label changes - amounts are not converted.</div>
      <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
    el.querySelectorAll('[data-cc]').forEach(b => b.onclick = () => { el.querySelector('#cc').value = b.dataset.cc; });
    el.querySelector('[data-v="0"]').onclick = () => close();
    el.querySelector('[data-v="1"]').onclick = () => { const v = el.querySelector('#cc').value.trim(); if (!v) return; update(x => { x.money.currencyCode = v; }); close(); };
  }, { width: 520 });
}

function exportCsv() {
  const ledger = getState().money;
  const cat = id => ledger.categories.find(c => c.id === id)?.name || '';
  const acc = id => ledger.accounts.find(a => a.id === id)?.name || '';
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Type', 'Amount', 'Currency', 'Category', 'Wallet', 'Note', 'Kept out of stats'].join(',')]
    .concat([...ledger.transactions].sort((a, b) => a.dateMillis - b.dateMillis).map(t => [toInput(t.dateMillis), t.type, (t.amountMinor / 100).toFixed(2), ledger.currencyCode, q(cat(t.categoryId)), q(acc(t.accountId)), q(t.note), t.excludeFromStats ? 'yes' : ''].join(',')));
  const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `midas-${toInput(Date.now())}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('CSV saved - it opens in Excel');
}

function menu(anchor, el) {
  document.querySelector('.d-pop')?.remove();
  const m = document.createElement('div');
  m.className = 'd-pop';
  m.innerHTML = `<button class="dp-row" data-m="wallets">Wallets</button><button class="dp-row" data-m="cats">Categories & budgets</button><button class="dp-row" data-m="cur">Currency</button>
    <button class="dp-row" data-m="csv">Export CSV</button><button class="dp-row" data-m="clear">Clear filters</button><button class="dp-row danger" data-m="erase">Erase everything</button>`;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = `${Math.max(12, r.right - m.offsetWidth)}px`;
  m.style.top = `${r.bottom + 6}px`;
  const off = e => { if (!m.contains(e.target)) { m.remove(); removeEventListener('pointerdown', off, true); } };
  setTimeout(() => addEventListener('pointerdown', off, true), 0);
  m.querySelectorAll('[data-m]').forEach(b => b.onclick = async () => {
    m.remove(); removeEventListener('pointerdown', off, true);
    const k = b.dataset.m;
    if (k === 'wallets') walletsSheet();
    if (k === 'cats') categoriesSheet();
    if (k === 'cur') currencySheet();
    if (k === 'csv') exportCsv();
    if (k === 'clear') { query = ''; categoryFilter = null; update(() => {}); }
    if (k === 'erase' && await confirmSheet('Erase all money data?', 'Every transaction, goal and recurring payment - here and on your phone. Categories and wallets stay.', 'Erase')) {
      update(x => {
        x.money.transactions.forEach(t => tombstone(x, 'money', `t:${t.id}`));
        x.money.goals.forEach(g => tombstone(x, 'money', `g:${g.id}`));
        x.money.recurring.forEach(r2 => tombstone(x, 'money', `r:${r2.id}`));
        x.money.transactions = []; x.money.goals = []; x.money.recurring = [];
      });
      toast('Erased');
    }
  });
}

// ---------------------------------------------------------------- the page
export default {
  id: 'midas',
  tab: 'Midas',
  title: 'Midas',
  tagline: 'Everything he touched. Count yours.',
  render(el) {
    const s = getState();
    const ledger = s.money;
    const cur = ledger.currencyCode;
    // Free: the current week only - the phone's line (older weeks, Month, Year and All are Pro).
    if (!isPro() && (period !== 'WEEK' || offset < 0)) { period = 'WEEK'; offset = Math.max(0, offset); }
    const now = Date.now();
    const sum = summarise(ledger, period, offset, now);
    const bal = balance(ledger, now);
    const bs = buckets(ledger, period, sum.range, now);
    const series = balanceSeries(ledger, bs);
    const slices = categoryBreakdown(ledger, sum.rows, breakdownType);
    const sliceTotal = slices.reduce((a, x) => a + x.amount, 0);
    const budgets = budgetStatuses(ledger, now);
    const run = runway(ledger, now);
    const streak = noSpendStreak(ledger.transactions, now);
    const tip = insight(ledger, sum.rows, categoryBreakdown(ledger, sum.rows, 'EXPENSE'), cur);
    const recOut = recurringMonthly(ledger, 'EXPENSE'), recIn = recurringMonthly(ledger, 'INCOME');
    const proLook = document.documentElement.dataset.look === 'pro';
    const q = query.trim().toLowerCase();
    const visible = sum.rows
      .filter(t => !categoryFilter || t.categoryId === categoryFilter)
      .filter(t => !q || `${t.note} ${ledger.categories.find(c => c.id === t.categoryId)?.name || ''} ${(t.amountMinor / 100).toFixed(2)}`.toLowerCase().includes(q))
      .sort((a, b) => (b.dateMillis - a.dateMillis) || ((b.createdAt || 0) - (a.createdAt || 0)));
    const days = new Map();
    visible.forEach(t => { const k = sod(t.dateMillis); if (!days.has(k)) days.set(k, []); days.get(k).push(t); });
    const deltaLine = sum.expenseDelta == null ? '' : `${sum.expenseDelta > 0 ? '▲' : sum.expenseDelta < 0 ? '▼' : '='} ${Math.abs(sum.expenseDelta)}% spending vs the ${period === 'WEEK' ? 'week' : period === 'MONTH' ? 'month' : 'year'} before`;
    const tile = (k, v, cap) => `<div class="m-metric"><span class="eyebrow">${k}</span><b>${v}</b><span class="small muted">${cap}</span></div>`;
    const catName = id => { const c = ledger.categories.find(x => x.id === id); return c ? label(c) : 'Uncategorised'; };
    const accName = id => ledger.accounts.find(a => a.id === id)?.name || '—';

    el.innerHTML = `
      <div class="midas">
        <div class="m-top" data-rise>
          <div class="chips">${[['WEEK', 'Week'], ['MONTH', 'Month'], ['YEAR', 'Year'], ['ALL', 'All']].map(([k, l]) => `<button class="chip ${k === period ? 'on' : ''}" data-r="${k}">${l}${k !== 'WEEK' && !isPro() ? '<span class="pro-lock">PRO</span>' : ''}</button>`).join('')}</div>
          <div class="m-nav">${period !== 'ALL' ? `<button class="btn ghost" data-step="-1" aria-label="Earlier">‹</button>` : ''}<button class="eyebrow m-rlabel" data-act="pick" title="Pick a day">${esc(sum.range.label.toUpperCase())}</button>${period !== 'ALL' ? `<button class="btn ghost" data-step="1" ${offset >= 0 ? 'disabled' : ''} aria-label="Later">›</button>` : ''}</div>
          <div class="row"><button class="btn" data-act="out">− Expense</button><button class="btn solid" data-act="in">+ Income</button><button class="btn ghost" data-act="menu" title="Wallets, categories, currency, export">···</button></div>
        </div>
        <div class="m-grid">
          <div class="m-col">
            ${proLook ? `<div class="card pad" data-rise>${proPanel(ledger, sum, bs, cur, now)}</div>` : `
            <div class="card pad m-hero" data-rise>
              <div class="eyebrow">BALANCE</div>
              <div class="m-balance">${money(bal, cur)}</div>
              <div class="m-hero-row"><div><span class="eyebrow">IN</span><b class="in">${money(sum.income, cur, { compact: true })}</b></div><div><span class="eyebrow">OUT</span><b>${money(sum.expense, cur, { compact: true })}</b></div><div><span class="eyebrow">NET</span><b>${money(sum.net, cur, { sign: true, compact: true })}</b></div></div>
              ${deltaLine ? `<div class="small muted">${deltaLine}</div>` : ''}
            </div>
            ${bs.length >= 2 ? `<div class="card pad" data-rise><div class="row-between"><span class="eyebrow">BALANCE OVER THE PERIOD</span><span class="eyebrow">${money(series[series.length - 1], cur, { compact: true })}</span></div>${trendChart(bs.map((b, i) => ({ label: b.label, v: series[i] })), cur)}</div>
            <div class="card pad" data-rise><div class="row-between"><span class="eyebrow">MONEY IN AND OUT</span><span class="eyebrow"><i class="m-key in"></i>IN <i class="m-key"></i>OUT</span></div>${flowChart(bs, cur)}</div>` : ''}
            <div class="card pad" data-rise>
              <div class="row-between"><span class="eyebrow">WHERE IT ${breakdownType === 'EXPENSE' ? 'WENT' : 'CAME FROM'}</span>
                <div class="dg-seg"><button class="${breakdownType === 'EXPENSE' ? 'on' : ''}" data-bt="EXPENSE" style="width:auto;padding:0 12px;height:30px">OUT</button><button class="${breakdownType === 'INCOME' ? 'on' : ''}" data-bt="INCOME" style="width:auto;padding:0 12px;height:30px">IN</button></div></div>
              ${slices.length ? `<div class="m-cats">${slices.map(x => `<button class="m-catrow ${categoryFilter === x.category.id ? 'on' : ''}" data-cf="${esc(x.category.id)}"><span>${esc(label(x.category))}</span><span class="m-catbar"><i style="width:${x.share}%"></i></span><span class="small muted">${x.share}%</span><b>${money(x.amount, cur, { compact: true })}</b></button>`).join('')}</div><div class="small muted" style="margin-top:8px">Total ${money(sliceTotal, cur)} · click a category to filter the list</div>`
                : '<div class="muted small" style="padding:12px 0">Nothing recorded in this period.</div>'}
            </div>
            <div class="card pad" data-rise>
              <div class="eyebrow">THE NUMBERS</div>
              <div class="m-metrics">
                ${tile('SAVED', sum.savingsRate == null ? '—' : `${sum.savingsRate}%`, sum.savingsRate == null ? 'no income yet' : sum.savingsRate < 0 ? 'spent more than earned' : 'of income kept')}
                ${tile('PER DAY', money(sum.perDay, cur, { compact: true }), 'spent')}
                ${tile('RUNWAY', run == null ? '—' : run >= 99 ? '99+' : run.toFixed(1).replace('.', ','), run == null ? 'no spending yet' : 'months left')}
                ${tile('BURN', money(burnRate(ledger, now), cur, { compact: true }), 'a month')}
                ${tile('ON TRACK FOR', money(sum.projected, cur, { compact: true }), 'by period end')}
                ${tile('NO-SPEND', String(streak), `day${streak === 1 ? '' : 's'} in a row`)}
              </div>
              ${tip ? `<div class="m-insight">${esc(tip)}</div>` : ''}
            </div>`}
          </div>
          <div class="m-col">
            <div class="card pad" data-rise>
              <div class="row-between"><span class="eyebrow">BUDGETS · THIS MONTH</span><button class="textbtn" data-act="budget">SET</button></div>
              ${budgets.length ? budgets.map(b => `<div class="m-budget ${b.over ? 'over' : b.ahead ? 'ahead' : ''}"><div class="row-between"><span>${esc(label(b.category))}</span><span class="small">${money(b.spent, cur, { compact: true })} / ${money(b.budget, cur, { compact: true })}</span></div>
                  <div class="m-bbar"><i style="width:${Math.min(100, b.used)}%"></i><em style="left:${Math.min(100, b.pace)}%"></em></div>
                  <div class="small muted">${b.over ? `${money(-b.left, cur, { compact: true })} over` : `${money(b.left, cur, { compact: true })} left · ${money(b.safeDaily, cur, { compact: true })} a day is safe`}</div></div>`).join('')
                : '<div class="muted small">No budgets yet. Set a monthly ceiling for a category and watch it against the calendar.</div>'}
            </div>
            <div class="card pad" data-rise>
              <div class="row-between"><span class="eyebrow">GOALS</span><button class="textbtn" data-act="goal">+ NEW</button></div>
              ${ledger.goals.length ? ledger.goals.map(g => { const p = g.targetMinor ? Math.min(100, Math.round(g.savedMinor / g.targetMinor * 100)) : 0; return `<div class="m-goal"><button class="m-goal-top" data-g="${esc(g.id)}"><span>${esc(g.name)}</span><span class="small">${p}%</span></button>
                  <div class="m-bbar"><i style="width:${p}%"></i></div>
                  <div class="row-between"><span class="small muted">${money(g.savedMinor, cur, { compact: true })} of ${money(g.targetMinor, cur, { compact: true })}${g.deadlineMillis ? ` · by ${new Date(g.deadlineMillis).getDate()} ${MON[new Date(g.deadlineMillis).getMonth()]}` : ''}</span>${p >= 100 ? '<span class="small">Funded ●</span>' : `<button class="textbtn" data-put="${esc(g.id)}">PUT IN</button>`}</div></div>`; }).join('')
                : '<div class="muted small">Name something worth saving for and track what is already in it.</div>'}
            </div>
            <div class="card pad" data-rise>
              <div class="row-between"><span class="eyebrow">RECURRING</span><button class="textbtn" data-act="rec">+ NEW</button></div>
              ${ledger.recurring.length ? `<div class="small muted" style="margin-bottom:8px">${money(recOut, cur, { compact: true })} a month out${recIn ? ` · ${money(recIn, cur, { compact: true })} in` : ''}</div>` + ledger.recurring.map(r => `<button class="m-rec ${r.active ? '' : 'off'}" data-rc="${esc(r.id)}"><span>${esc(r.name)}</span><span class="small muted">${({ WEEKLY: 'weekly', MONTHLY: 'monthly', QUARTERLY: 'every 3 months', YEARLY: 'yearly' })[r.periodicity] || ''} · next ${new Date(r.nextDueMillis).getDate()} ${MON[new Date(r.nextDueMillis).getMonth()]}</span><b class="${r.type === 'INCOME' ? 'in' : ''}">${r.type === 'INCOME' ? '+' : '−'}${money(r.amountMinor, cur, { compact: true })}</b></button>`).join('')
                : '<div class="muted small">Rent, subscriptions, salary - what comes back every week or month.</div>'}
            </div>
            <div class="m-listhead" data-rise>
              <span class="eyebrow">${visible.length} TRANSACTION${visible.length === 1 ? '' : 'S'}</span>
              ${categoryFilter ? `<button class="chip on" data-act="clearcf">${esc(catName(categoryFilter))} ×</button>` : ''}
              <input class="field m-search" placeholder="Search notes, categories, amounts" value="${esc(query)}">
            </div>
            <div class="m-list" data-rise>
              ${days.size ? [...days.entries()].map(([day, rows]) => `<div class="m-day"><div class="row-between"><span class="eyebrow">${esc(new Date(day).toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short' }))}</span><span class="eyebrow">${money(rows.reduce((a, t) => a + signed(t), 0), cur, { sign: true, compact: true })}</span></div>
                ${rows.map(t => `<button class="m-row press" data-id="${esc(t.id)}"><span class="m-cat">${esc(catName(t.categoryId))}</span><span class="m-note">${esc(t.note || '')}${ledger.accounts.length > 1 ? ` <span class="muted small">· ${esc(accName(t.accountId))}</span>` : ''}${t.excludeFromStats ? ' <span class="muted small">· kept out</span>' : ''}</span><span class="m-amt ${t.type === 'INCOME' ? 'in' : 'out'}">${t.type === 'INCOME' ? '+' : '−'}${money(t.amountMinor, cur)}</span></button>`).join('')}</div>`).join('')
                : `<div class="empty">${categoryFilter || q ? 'Nothing matches. Clear the filter to see the whole period.' : 'No money moved in this period. Step back with ‹, or log the first expense or income.'}</div>`}
            </div>
          </div>
        </div>
      </div>`;

    const rerender = () => this.render(el);
    el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
      if (b.dataset.r !== 'WEEK' && !requirePro('Month, Year and All are part of Pro. Free keeps this week.')) return;
      period = b.dataset.r; offset = 0; rerender(); play('swish');
    });
    el.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
      const next = offset + (+b.dataset.step);
      if (next < 0 && !isPro() && !requirePro('Earlier weeks are part of Pro. Free keeps this week.')) return;
      offset = Math.min(0, next); rerender(); play('tap');
    });
    el.querySelector('[data-act="out"]').onclick = () => entrySheet('EXPENSE');
    el.querySelector('[data-act="in"]').onclick = () => entrySheet('INCOME');
    el.querySelector('[data-act="menu"]').onclick = e => menu(e.currentTarget, el);
    el.querySelector('[data-act="budget"]').onclick = budgetSheet;
    el.querySelector('[data-act="goal"]').onclick = () => goalSheet(null);
    el.querySelector('[data-act="rec"]').onclick = () => recurringSheet(null);
    el.querySelectorAll('[data-g]').forEach(b => b.onclick = () => goalSheet(ledger.goals.find(g => g.id === b.dataset.g)));
    el.querySelectorAll('[data-put]').forEach(b => b.onclick = () => putIntoGoal(ledger.goals.find(g => g.id === b.dataset.put)));
    el.querySelectorAll('[data-rc]').forEach(b => b.onclick = () => recurringSheet(ledger.recurring.find(r => r.id === b.dataset.rc)));
    el.querySelectorAll('[data-bt]').forEach(b => b.onclick = () => { breakdownType = b.dataset.bt; rerender(); });
    el.querySelectorAll('[data-cf]').forEach(b => b.onclick = () => { categoryFilter = categoryFilter === b.dataset.cf ? null : b.dataset.cf; rerender(); });
    const clr = el.querySelector('[data-act="clearcf"]');
    if (clr) clr.onclick = () => { categoryFilter = null; rerender(); };
    const search = el.querySelector('.m-search');
    search.oninput = () => { query = search.value; const pos = search.selectionStart; rerender(); const f = el.querySelector('.m-search'); f.focus(); f.setSelectionRange(pos, pos); };
    el.querySelectorAll('.m-row').forEach(b => {
      b.onclick = () => { const row = ledger.transactions.find(x => x.id === b.dataset.id); if (row) entrySheet(row.type, row); };
      b.oncontextmenu = e => { e.preventDefault(); const row = ledger.transactions.find(x => x.id === b.dataset.id); if (row) rowMenu(row, { x: e.clientX, y: e.clientY }); };
    });
    // The period label opens the month calendar: pick any day and the page jumps to the week /
    // month / year holding it (Free: this week only).
    el.querySelector('[data-act="pick"]').onclick = async () => {
      const nowMs = Date.now();
      const picked = await pickDay({ selected: period === 'ALL' || offset === 0 ? nowMs : sum.range.start, marks: moneyMarks(ledger), legend: '● spending   ○ income', quick: [['Today', nowMs], ['Yesterday', addDaysMs(sod(nowMs), -1)]] });
      if (picked == null) return;
      if (!isPro() && picked < rangeFor('WEEK', 0, nowMs).start) return requirePro('Free shows the last 7 days. Older weeks are Pro.');
      if (period === 'ALL') period = isPro() ? 'MONTH' : 'WEEK';
      let off = 0;
      while (off > -600 && rangeFor(period, off, nowMs).start > picked) off--;
      offset = off;
      rerender();
    };
  }
};
