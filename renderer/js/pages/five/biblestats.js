// The Bible home's two side columns: statistics as cards that fill the height, black and white.
// Left: how much is read. Right: where you are, the 66 books, the reading of the last 7 days.
import { getState } from '../../store.js';
import { esc } from '../../ui.js';
import { dateLocale } from '../../i18n.js';

// Approximate year per book, canon order, negative = BC (the phone's PrivateBible.years).
const YEARS = [-2000,-1446,-1445,-1420,-1406,-1400,-1200,-1100,-1050,-1000,-950,-800,-1000,-900,-500,-445,-480,-1900,-1000,-950,-935,-970,-740,-600,-586,-590,-560,-750,-800,-760,-840,-780,-720,-660,-610,-630,-520,-500,-430,28,28,28,30,40,57,55,56,50,60,61,60,51,51,63,66,63,60,65,50,63,65,90,90,90,65,95];
const ERAS = ['Creation and the patriarchs', 'Exodus and the wilderness', 'Conquest and the judges', 'The kingdom of David and Solomon', 'The divided kingdom and the prophets', 'Exile and return', 'Songs and wisdom', 'The life of Jesus', 'The early church', 'Letters to the churches', 'The vision of the end'];
const ERA_OF = [0,1,1,1,1,2,2,2,3,3,3,4,3,4,5,5,5,0,6,6,6,6,4,4,5,5,5,4,4,4,4,4,4,4,4,4,5,5,5,7,7,7,7,8,9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,9,10];
const year = y => y < 0 ? `c. ${-y} BC` : `c. AD ${y}`;
// the phone's line: BC takes 82% of it, the first century the rest
const x = y => 100 * (y < 0 ? (y + 2000) / 2000 * 0.82 : 0.82 + Math.min(1, y / 100) * 0.18);

const card = (label, body, cls = '', aside = '') => `<section class="bs-card ${cls}"><header><span>${label}</span><span>${aside}</span></header>${body}</section>`;
const tile = (big, label) => `<div class="bs-tile"><b>${big}</b><span>${label}</span></div>`;
const meter = (label, a, b) => `<div class="bs-meter"><div><span>${label}</span><span>${a} / ${b}</span></div><i><em style="width:${100 * a / (b || 1)}%"></em></i></div>`;
const hm = ms => { const m = Math.round(ms / 60000); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`; };

/** Reading time per day, the last 7 days, today last. */
function week() {
  const sessions = (getState().focus?.sessions || []).filter(f => f.mode === 'Reading');
  return Array.from({ length: 7 }, (_, k) => {
    const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - (6 - k));
    const to = new Date(from); to.setDate(to.getDate() + 1);
    return { day: 'SMTWTFS'[from.getDay()], ms: sessions.filter(f => f.endedAt >= +from && f.endedAt < +to).reduce((n, f) => n + f.ms, 0) };
  });
}

/** list = the 66 books in order, read(book) = chapters read, place = { code, ch } or null. */
export function bibleSides(list, read, place) {
  const sum = (a, f) => a.reduce((n, b) => n + f(b), 0);
  const total = sum(list, b => b.chapters), done = sum(list, read);
  const ot = list.filter(b => !b.nt), nt = list.filter(b => b.nt);
  const at = Math.max(0, list.findIndex(b => b.id === place?.code));
  const cur = list[at], next = list[at + 1];
  const share = 100 * done / total;
  const days = week(), most = Math.max(...days.map(d => d.ms), 1);
  const left = `
    ${card('PROGRESS', `<div class="bs-ring" style="--p:${share}"><div><b>${share < 10 ? share.toFixed(1) : Math.round(share)}%</b><span>READ</span></div></div>`, 'bs-grow')}
    <div class="bs-tiles">${tile(done, 'CHAPTERS READ')}${tile(total - done, 'CHAPTERS LEFT')}${tile(list.filter(b => read(b) >= b.chapters).length, 'BOOKS DONE')}${tile(list.filter(b => read(b) > 0 && read(b) < b.chapters).length, 'IN PROGRESS')}</div>
    ${card('TESTAMENTS', meter('Old', sum(ot, read), sum(ot, b => b.chapters)) + meter('New', sum(nt, read), sum(nt, b => b.chapters)) + meter(esc(cur.name), read(cur), cur.chapters))}`;
  const right = `
    ${card('YOU ARE HERE', `<div class="bs-era no-i18n">${esc(cur.name)}</div><div class="bs-note"><span>${ERAS[ERA_OF[at]]}</span> · <span>${year(YEARS[at])}</span></div>
      <div class="bs-line"><em style="width:${x(YEARS[at])}%"></em>${YEARS.map((y, i) => `<i title="${esc(list[i].name)}" style="left:${x(y)}%"></i>`).join('')}<u style="left:${x(YEARS[at])}%"></u></div>
      <div class="bs-ends"><span>2000 BC</span><span>AD 95</span></div>`, '', next ? `<span>NEXT</span>: <span class="no-i18n">${esc(next.name.toUpperCase())}</span>` : '')}
    ${card('THE 66 BOOKS', `<div class="bs-map no-i18n">${list.map((b, i) => `<i title="${esc(b.name)} · ${read(b)} / ${b.chapters}" class="${i === at ? 'now' : ''} ${read(b) >= b.chapters ? 'full' : ''}"><em style="height:${100 * read(b) / b.chapters}%"></em><span>${esc(b.name.replace(/ /g, '').slice(0, 3))}</span></i>`).join('')}</div>`, '', `${list.length - 1 - at} AHEAD`)}
    ${card('READING · 7 DAYS', `<div class="bs-week">${days.map(d => `<div title="${hm(d.ms)}"><i><em style="height:${100 * d.ms / most}%"></em></i><span>${d.day}</span></div>`).join('')}</div>`, 'bs-grow', hm(days.reduce((n, d) => n + d.ms, 0)))}`;
  return { left, right };
}

// BIBLE IN A YEAR: what is left when it starts, spread over 365 days. prefs.bibleYear = { start, base }.
const DAY = 86400000;
const midnight = t => new Date(t).setHours(0, 0, 0, 0);

/** The card, and today's chapters ({ book, ch }) behind its buttons. read(book) = chapters read, have(book) = their indexes. */
export function yearPlan(list, read, have) {
  const total = list.reduce((n, b) => n + b.chapters, 0), done = list.reduce((n, b) => n + read(b), 0);
  const plan = getState().prefs.bibleYear;
  if (!plan) return { today: [], html: `<section class="by"><header><span>BIBLE IN A YEAR</span><span>365 DAYS</span></header>
    <h3>${Math.ceil((total - done) / 365)}-${Math.ceil((total - done) / 365) + 1} chapters a day</h3><p>About a quarter of an hour. You finish the whole Bible in one year.</p>
    <button class="btn solid" data-by-start style="margin-top:14px">Start the plan</button></section>` };
  const day = Math.min(365, Math.round((midnight(Date.now()) - midnight(plan.start)) / DAY) + 1);
  const due = plan.base + Math.ceil(day * (total - plan.base) / 365);
  const open = Math.max(0, due - done);
  const today = [];
  for (const b of list) {
    const seen = new Set(have(b));
    for (let ch = 0; ch < b.chapters && today.length < Math.min(open, 8); ch++) if (!seen.has(ch)) today.push({ book: b, ch });
  }
  const ends = new Date(midnight(plan.start) + 364 * DAY).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
  return { today, html: `<section class="by"><header><span>BIBLE IN A YEAR</span><span>DAY ${day} OF 365</span></header>
    <h3>${open ? `${open} chapter${open > 1 ? 's' : ''} for today` : 'Done for today'}</h3><p><span>${done} of ${total} chapters</span> · <span>${ends}</span></p>
    <div class="by-bar"><i style="width:${100 * done / total}%"></i></div>
    ${today.length ? `<div class="by-today">${today.map((t, i) => `<button data-by="${i}">${esc(t.book.name)} ${t.ch + 1}</button>`).join('')}</div>` : ''}
    <button class="by-stop" data-by-stop>Stop the plan</button></section>` };
}
