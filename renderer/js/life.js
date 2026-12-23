// LIFE SCORE - one number for five areas of life, over the last 7 days. Opened from the chip on the
// Statistic page. Free: plain bars. Pro: the five-corner figure, change against the week before and
// what to do next. The phone does not have it yet - keep these rules when it does.
import { getState } from './store.js';
import { esc } from './ui.js';
import { openScreen } from './screen.js';
import { radarChart } from './chart.js';
import { isPro, requirePro } from './pro.js';
import { makeDayInfo, addDays, startOfDay } from './logic.js';
import { planFor, planItemDone, trainingTasks, taskMatches } from './pages/five/sport-model.js';

const cap = v => Math.max(0, Math.min(100, Math.round(v)));

/** The five areas for the 7 days ending `back` days ago. pct is null for an area never used. */
export function lifeAreas(s, back = 0) {
  const end = addDays(new Date(), -back);
  const days = Array.from({ length: 7 }, (_, i) => addDays(end, -i));
  const from = startOfDay(days[6]), to = startOfDay(addDays(end, 1));
  const inside = t => t >= from && t < to;
  const daysWith = times => new Set(times.filter(inside).map(t => startOfDay(new Date(t)))).size;

  const info = makeDayInfo(s);
  const lived = days.map(info).filter(d => d.totalTasks > 0);
  const training = s.sport.sessions || [];
  const byTask = trainingTasks(s, s.sport);
  const trained = [...training.map(x => x.dateMillis), ...byTask.map(x => x[0])];
  let planned = 0, hit = 0;
  for (const d of days) for (const item of planFor(s.sport, d.getTime())) {
    if (planItemDone(s.sport, item, d.getTime()) || taskMatches(byTask, s.sport, item, d.getTime())) { planned++; hit++; }
    else if (startOfDay(d) !== startOfDay()) planned++;
  }
  const focus = s.focus.sessions || [];
  const reading = focus.filter(f => f.mode === 'Reading');
  const mind = [...(s.messages || []).map(m => m.createdAt), ...(s.ideas || []).map(p => p.updatedAt || p.createdAt), ...reading.map(f => f.endedAt)];
  const deep = focus.filter(f => f.mode !== 'Reading');
  const money = s.money.transactions || [];

  return [
    { name: 'Tasks', pct: s.tasks.length || lived.length ? cap(lived.reduce((a, d) => a + Math.min(100, d.percentage), 0) / (lived.length || 1)) : null,
      how: 'Average of your daily tasks and habits', next: 'Finish today\'s list.' },
    { name: 'Physical', pct: trained.length ? cap(planned ? hit / planned * 100 : daysWith(trained) / 3 * 100) : null,
      how: planned ? `${hit} of ${planned} planned trainings done` : 'Training days, goal 3 a week', next: 'Log one training in Spartan.' },
    { name: 'Mind', pct: mind.length ? cap(daysWith(mind) / 5 * 100) : null,
      how: 'Days with reading, journal or ideas, goal 5 a week', next: 'Read for 10 minutes or write one entry.' },
    { name: 'Focus', pct: deep.length ? cap(deep.filter(f => inside(f.endedAt)).reduce((a, f) => a + f.ms, 0) / (7 * 36e5) * 100) : null,
      how: 'Focus time, goal 1 hour a day', next: 'Start one focus session.' },
    { name: 'Money', pct: money.length ? cap(daysWith(money.map(t => t.dateMillis)) / 5 * 100) : null,
      how: 'Days you wrote your money down, goal 5 a week', next: 'Write down today\'s spending in Midas.' }
  ];
}

export function lifeScore(areas) {
  const used = areas.filter(a => a.pct != null);
  return used.length ? Math.round(used.reduce((n, a) => n + a.pct, 0) / used.length) : 0;
}

/** The five areas in one low card, on the Statistic page itself. Pro adds the small figure. */
export function lifeStrip(s) {
  const areas = lifeAreas(s);
  // Pro: the same spider web as the Default look's week chart, with five rings and a figure per corner
  const fig = isPro() ? radarChart({ values: areas.map(a => ({ label: `${a.name} ${a.pct == null ? '—' : a.pct + '%'}`, pct: a.pct || 0 })), size: 250, web: true }) : '';
  return `<button class="card life-strip press" data-act="life" data-rise title="How it is counted">
      <span class="ls-total"><b>${lifeScore(areas)}%</b><span>Life score · 7 days</span></span>${fig}
      ${areas.map(a => `<span class="ls-area"><b>${a.pct == null ? '—' : a.pct + '%'}</b><span>${esc(a.name)}</span><span class="bar-track"><i style="--w:${a.pct || 0}%"></i></span></span>`).join('')}
    </button>`;
}

export function openLife() {
  const s = getState();
  const now = lifeAreas(s), before = lifeAreas(s, 7);
  const score = lifeScore(now), pro = isPro();
  const weakest = now.filter(a => a.pct != null).sort((a, b) => a.pct - b.pct)[0];
  const change = (a, b) => (a == null || b == null || a === b ? '' : `${a > b ? '▲ +' : '▼ '}${a - b}`);
  const row = (a, i) => `<div class="life-row">
      <div class="row-between"><span>${esc(a.name)}</span><b>${a.pct == null ? '—' : a.pct + '%'}${pro ? ` <small>${change(a.pct, before[i].pct)}</small>` : ''}</b></div>
      <div class="bar-track"><i style="--w:${a.pct || 0}%"></i></div>
      ${pro ? `<div class="muted small">${esc(a.pct == null ? 'Not used yet, so it does not count.' : a.how)}</div>` : ''}
    </div>`;
  openScreen(el => {
    el.closest('.screen').classList.add('life-screen');
    el.innerHTML = `<div class="life ${pro ? 'pro' : ''}">
      <h1 class="page-title" data-close-title>Life score</h1>
      <div class="muted">Last 7 days</div>
      <div class="life-grid">
        ${pro
          ? `<div class="card draw life-fig">${radarChart({ values: now.map(a => ({ label: `${a.name} ${a.pct == null ? '—' : a.pct + '%'}`, pct: a.pct || 0 })), size: 300, web: true })}
              <div class="life-num">${score}%</div><div class="muted">${esc(change(score, lifeScore(before)) || 'level')} vs the week before</div></div>`
          : `<div class="life-fig"><div class="life-num">${score}%</div></div>`}
        <div class="card pad">${now.map(row).join('')}
          ${pro && weakest ? `<div class="life-next"><div class="eyebrow">NEXT STEP · ${esc(weakest.name.toUpperCase())}</div>${esc(weakest.next)}</div>` : ''}
          ${pro ? '' : '<button class="btn solid" data-pro style="width:100%;margin-top:14px">See the full chart with Pro</button>'}
        </div>
      </div>
    </div>`;
    el.querySelector('[data-pro]')?.addEventListener('click', () => requirePro('The full Life score chart is part of Pro.'));
  });
}
