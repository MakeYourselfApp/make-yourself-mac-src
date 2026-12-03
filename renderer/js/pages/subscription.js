// The phone's Subscription page (SubscriptionActivity) and Billing history (BillingHistoryActivity),
// on the laptop. Play sells Pro only on the phone, so the button here does not take money: it says
// where Pro is bought and opens the Play listing. Everything else - plan state, the pitch, the
// plans and prices, restore, FAQ, billing timeline - is the phone's page.
import { getState } from '../store.js';
import { esc, toast, fmtDate } from '../ui.js';
import { openScreen } from '../screen.js';
import { plan as proPlan, isPro, FREE_LINE, CLOUD_LIMITS } from '../pro.js';
import { cloudUser, signInWithGoogle } from '../cloud.js';
import { play } from '../sound.js';

const PLAY_LISTING = 'https://play.google.com/store/apps/details?id=com.disciplineapp';

// What each paid plan holds, side by side - the phone's paywall shows the same table. Max is Pro
// times three, and is bought on the phone like Pro.
const LIMIT_ROWS = [
  ['Cloud for photos and video', l => `${l.gb} GB`],
  ['Upload a day', l => `${l.dayGb} GB`],
  ['Cloud dictation a day', l => `${l.dictationDay} min`],
  ['Cloud dictation a month', l => `${l.dictationMonth} min`],
  ['Tasks kept in the cloud', l => l.tasks.toLocaleString('en-US').replace(',', ' ')]
];
const limitsTable = () => `<div class="sub-limits">
    <div class="sub-lim-row head"><span>LIMITS</span><span>PRO</span><span>MAX</span></div>
    ${LIMIT_ROWS.map(([name, f]) => `<div class="sub-lim-row"><span>${esc(name)}</span><span>${f(CLOUD_LIMITS.pro)}</span><span>${f(CLOUD_LIMITS.max)}</span></div>`).join('')}
    <div class="sub-ben-d">Max is Pro with three times the room. Like Pro, it is bought in the phone app.</div>
  </div>`;
const open = url => (window.desktop?.openExternal ? window.desktop.openExternal(url) : window.open(url, '_blank'));

const PLANS = [
  // No amounts here: the laptop cannot ask Google Play, and Play charges in the buyer's own currency.
  { key: 'yearly', name: 'Yearly', price: 'Price in Google Play', cadence: 'billed once a year', note: 'the lowest price per day', badge: 'BEST VALUE' },
  // the launch plan (phone BillingManager.BASE_LAUNCH): first month 1.99 USD / 8,99 zl, then half price for as long as you stay
  { key: 'monthly', name: 'Launch price', price: '$1.99 / 8,99 zł first month', cadence: 'then half price for as long as you stay', note: 'join before 1 April 2027' }
];
const BENEFITS = [
  ['One small price', 'Less than the apps you are trying to stop opening are making from you.'],
  ['The Pro instrument panel', '3D breakdowns, period comparisons, the 365-day grid.'],
  ['Full history', 'Every chart back to the day you installed it, not the last 7 days.'],
  ['It survives losing the phone', 'Streak, history, pages - restored on the new device in a minute.']
];
const MORE = [
  ['It watches the part, not the app', "YouTube stays. Shorts doesn't. Instagram stays. Reels doesn't."],
  ['The loopholes close too', 'Incognito, adult sites, the game you installed this morning.'],
  ['Focus Mode keeps the score', 'Every hour you sit down is banked for life, not wiped at midnight.'],
  ['It is not just a blocker', 'Ideas, Books, the chat, Midas - one app instead of five.']
];
const FAQ = [
  ['Will I be charged today?', 'Not from this laptop - Pro is bought in the phone app through Google Play, and Play shows the exact amount before you confirm. The launch price is charged on the day you join: the first month for $1.99 (8,99 zł), then half price every month for as long as you stay.'],
  ['What happens to my data if I stop?', 'Nothing is deleted - the app keeps every task, page and figure, and goes back to the free limits. The only thing that goes is the copy of your photos and video in the cloud, three days after Pro ends.'],
  ['Can I switch plans later?', 'Yes, from Google Play, and the remaining time is credited.']
];

const benefitRow = ([t, d]) => `<div class="sub-ben"><span>—</span><div><div class="sub-ben-t">${esc(t)}</div><div class="sub-ben-d">${esc(d)}</div></div></div>`;

function stateCard(pl) {
  if (!pl.pro) return '';
  const title = pl.source === 'tester' ? 'Pro · Tester' : pl.source === 'trial' ? 'Free trial' : pl.tier === 'max' ? `Max${pl.plan ? ' · ' + pl.plan.replace(/^Max /, '') : ''}` : pl.plan ? `Pro · ${pl.plan}` : 'Pro';
  const line = pl.source === 'tester' ? 'Granted for testing. No charge, no trial spent, no Play subscription behind it.'
    : pl.source === 'trial' ? `Ends ${fmtDate(pl.until, false)}. Nothing is charged before then.`
      : 'Active. Renewals and cancellation are handled in Google Play.';
  return `<div class="sub-card sub-active"><div class="eyebrow">YOUR PLAN</div><div class="sub-plan-t">${esc(title)}</div><div class="sub-ben-d">${esc(line)}</div></div>`;
}

export function openSubscription() {
  let chosen = getState().prefs.subPlan || 'yearly';
  openScreen((el, close) => {
    const draw = () => {
      const pl = proPlan();
      const signedIn = !!cloudUser();
      const p = PLANS.find(x => x.key === chosen) || PLANS[0];
      const cta = pl.pro ? "You're on Pro" : signedIn ? 'Get Pro in the phone app' : 'Sign in to bring your Pro here';
      const small = pl.pro ? 'Manage or cancel any time in Google Play'
        : signedIn ? `${p.name}, at the price Google Play shows in your currency · Bought in the phone app - it unlocks here by itself on this account`
          : 'Pro lives on your account: sign in with the same one as on your phone';
      el.innerHTML = `<div class="sub">
        <h1 class="page-title" data-close-title>Subscription</h1>
        ${stateCard(pl) || `<div class="sub-card"><div class="eyebrow">YOUR PLAN</div><div class="sub-plan-t">Free</div><div class="sub-ben-d">${esc(FREE_LINE)}</div></div>`}
        <h2 class="sub-head">Stop negotiating with yourself.</h2>
        <p class="sub-pitch">Pro removes every limit on the parts of this app that do the actual work.</p>
        <div class="sub-bens">${BENEFITS.map(benefitRow).join('')}</div>
        <button class="textbtn" data-act="more">See more</button>
        <div class="eyebrow">CHOOSE YOUR PLAN</div>
        <div class="sub-plans">${PLANS.map(x => `<button class="sub-planc press ${x.key === chosen ? 'on' : ''}" data-plan="${x.key}">
            <div class="row-between"><span class="sub-plan-n">${x.name}</span>${x.badge ? `<span class="sub-badge">${x.badge}</span>` : ''}</div>
            <div class="sub-price">${x.price}</div><div class="sub-ben-d">${x.cadence} · ${x.note}</div></button>`).join('')}</div>
        ${limitsTable()}
        <button class="btn solid sub-cta" data-act="cta" ${pl.pro ? 'disabled' : ''}>${cta}</button>
        <div class="sub-small">${esc(small)}</div>
        <div class="sub-note">If you cancel: the app saves everything and nothing is taken out of it. Your photos and video in the cloud are kept 3 more days, then deleted for good - the text of your journal, tasks and books stays.</div>
        <div class="row sub-links"><button class="textbtn" data-act="restore">Restore purchase</button><button class="textbtn" data-act="billing">Billing history</button>${pl.pro && pl.source === 'play' ? '<button class="textbtn" data-act="cancel">Cancel subscription</button>' : ''}</div>
        <div class="eyebrow">BEFORE YOU ASK</div>
        <div class="sub-faq">${FAQ.map(([q, a]) => `<div class="sub-q"><div>${esc(q)}</div><div class="sub-ben-d">${esc(a)}</div></div>`).join('')}</div>
        <button class="btn ghost sub-exit" data-act="exit">Not yet — I'll do it on hard mode</button>
        <div class="sub-ben-d center">Back to a week of history and no idea what the month looked like.</div>
      </div>`;
      el.querySelectorAll('[data-plan]').forEach(b => b.onclick = () => {
        chosen = b.dataset.plan;
        import('../store.js').then(m => m.update(s => { s.prefs.subPlan = chosen; }, { silent: true }));
        draw();
      });
      el.querySelector('[data-act="more"]').onclick = e => { el.querySelector('.sub-bens').insertAdjacentHTML('beforeend', MORE.map(benefitRow).join('')); e.target.remove(); };
      el.querySelector('[data-act="cta"]').onclick = async () => {
        if (!cloudUser()) {
          try { await signInWithGoogle(); play('shimmer'); } catch (e) { toast(e.message || 'Sign-in did not finish'); }
          return draw();
        }
        open(PLAY_LISTING);
        toast('Open Settings → Subscription in the phone app. Pro follows to this laptop by itself.', { ms: 4200 });
      };
      el.querySelector('[data-act="restore"]').onclick = () => {
        if (!cloudUser()) return toast('Sign in first - Pro lives on your account.');
        toast('Checking your account…');
        setTimeout(() => { draw(); toast(isPro() ? 'Subscription restored.' : 'No purchase found on this account.'); }, 1500);
      };
      el.querySelector('[data-act="billing"]').onclick = () => openBillingHistory();
      el.querySelector('[data-act="cancel"]')?.addEventListener('click', () => open('https://play.google.com/store/account/subscriptions'));
      el.querySelector('[data-act="exit"]').onclick = () => close();
    };
    draw();
  });
}

const BBEN = [
  ['Apps and sites blocking', 'Not in Free at all.'],
  ['Full history, not the last 7 days', 'Every chart, back to the day you started.'],
  ['The Pro look and its charts', 'Instrument panel, comparisons, 3D breakdowns.'],
  ['Cloud backup across devices', 'Lose the phone, keep the streak.']
];

/** The phone's billing timeline. The laptop never takes a payment, so its log holds plan changes. */
export function openBillingHistory() {
  openScreen((el, close) => {
    const pl = proPlan();
    const log = (getState().prefs.billingLog || []).slice().sort((a, b) => b.at - a.at);
    const status = e => /ended|lapsed/i.test(e) ? 'ENDED' : /started|active|pro/i.test(e) ? 'ACTIVE' : 'PLAN CHANGE';
    const planCap = pl.pro ? (pl.source === 'play' ? `${pl.plan || 'Active'} · managed in Google Play` : pl.source === 'tester' ? 'Tester access' : 'Free trial') : 'Free tier · limits apply';
    el.innerHTML = `<div class="sub">
      <h1 class="page-title" data-close-title>Billing history</h1>
      <p class="sub-pitch">Every charge and every plan change, in one place.</p>
      <div class="sub-sum">
        <div class="sub-card"><div class="eyebrow">TOTAL PAID</div><div class="sub-plan-t">—</div><div class="sub-ben-d">${log.length ? 'Receipts are held in Google Play' : 'No payments yet'}</div></div>
        <div class="sub-card"><div class="eyebrow">CURRENT PLAN</div><div class="sub-plan-t">${pl.pro ? (pl.tier === 'max' ? 'Max' : 'Pro') : 'Free'}</div><div class="sub-ben-d">${esc(planCap)}</div></div>
      </div>
      ${log.length ? `<div class="eyebrow">RECEIPTS</div><div class="sub-card bh-line">${log.map(r => `<div class="bh-row"><span class="bh-dot"></span><div class="grow">
          <div class="sub-ben-t">${esc(r.event)}</div><div class="sub-ben-d">${esc(fmtDate(r.at))}  ·  ${status(r.event)}</div></div><span class="bh-amt">—</span></div>`).join('')}</div>
        <button class="textbtn" data-act="orders">Your Google Play orders ↗</button>`
      : `<div class="sub-card"><div class="eyebrow">NOTHING HERE YET</div><div class="sub-plan-t">You have never paid us a cent.</div>
          <div class="sub-ben-d">Which also means you have been doing all of this on the version that holds you back. Here is what stops being held back:</div>
          <div class="sub-bens">${BBEN.map(benefitRow).join('')}</div>
          <button class="btn solid" data-act="pro">Show me what Pro unlocks</button>
          <div class="sub-ben-d">First month $1.99 (8,99 zł), then half price while you stay. Cancel in two clicks.</div></div>`}
      <button class="btn ghost sub-exit" data-act="exit">Enough admin — get back to work</button>
    </div>`;
    el.querySelector('[data-act="orders"]')?.addEventListener('click', () => open('https://play.google.com/store/account/orderhistory'));
    el.querySelector('[data-act="pro"]')?.addEventListener('click', () => { close(); openSubscription(); });
    el.querySelector('[data-act="exit"]').onclick = () => close();
  });
}
