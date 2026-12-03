// Midas and Spartan keep the PHONE's data model, field for field (MoneyLedger in
// discipline/money/MoneyModels.kt, SportLog in discipline/sport/SportModels.kt), because both sync
// row by row with the phone (sync.js kinds "money" and "sport"). Whatever the laptop does not show
// yet - goals, recurring items, sets, macros, water, sleep, weigh-ins - is kept untouched and goes
// back to the phone as it came. Same integer rule as the phone: money in minor units, kcal whole.

// ---------- Seeds (the phone's fixed ids, its English names) ----------
const CATEGORY_SEEDS = [
  ['cat_food', 'Food', 'EXPENSE'], ['cat_groceries', 'Groceries', 'EXPENSE'], ['cat_transport', 'Transport', 'EXPENSE'],
  ['cat_car', 'Car', 'EXPENSE'], ['cat_home', 'Home & rent', 'EXPENSE'], ['cat_bills', 'Bills', 'EXPENSE'],
  ['cat_health', 'Health', 'EXPENSE'], ['cat_sport', 'Sport', 'EXPENSE'], ['cat_shopping', 'Shopping', 'EXPENSE'],
  ['cat_fun', 'Fun', 'EXPENSE'], ['cat_travel', 'Travel', 'EXPENSE'], ['cat_education', 'Education', 'EXPENSE'],
  ['cat_subs', 'Subscriptions', 'EXPENSE'], ['cat_business', 'Business', 'EXPENSE'], ['cat_gifts', 'Gifts', 'EXPENSE'],
  ['cat_other_out', 'Other', 'EXPENSE'], ['cat_salary', 'Salary', 'INCOME'], ['cat_freelance', 'Freelance', 'INCOME'],
  ['cat_sales', 'Sales', 'INCOME'], ['cat_investments', 'Investments', 'INCOME'], ['cat_refund', 'Refund', 'INCOME'],
  ['cat_other_in', 'Other income', 'INCOME']
];
const ACCOUNT_SEEDS = [['acct_cash', 'Cash'], ['acct_bank', 'Bank']];
const DISCIPLINE_SEEDS = [
  ['sd_gym', 'Gym', 'STRENGTH', 60], ['sd_calisthenics', 'Calisthenics', 'STRENGTH', 80], ['sd_cycling', 'Cycling', 'ENDURANCE', 80],
  ['sd_running', 'Running', 'ENDURANCE', 98], ['sd_swimming', 'Swimming', 'ENDURANCE', 70], ['sd_stretching', 'Stretching', 'MOBILITY', 23],
  ['sd_walking', 'Walking', 'ENDURANCE', 35], ['sd_hiit', 'HIIT', 'STRENGTH', 80], ['sd_boxing', 'Boxing', 'STRENGTH', 90],
  ['sd_rowing', 'Rowing', 'ENDURANCE', 70], ['sd_football', 'Football', 'ENDURANCE', 70], ['sd_climbing', 'Climbing', 'STRENGTH', 80],
  ['sd_skiing', 'Skiing', 'ENDURANCE', 70], ['sd_yoga', 'Yoga', 'MOBILITY', 30]
];

export const MEALS = [['BREAKFAST', 'Breakfast'], ['LUNCH', 'Lunch'], ['DINNER', 'Dinner'], ['SNACK', 'Snacks']];

const newId = () => crypto.randomUUID();

export function newTransaction(fields) {
  const now = Date.now();
  return { id: newId(), amountMinor: 0, type: 'EXPENSE', categoryId: '', accountId: '', note: '', dateMillis: now, createdAt: now, excludeFromStats: false, ...fields };
}
export function newSession(fields) {
  const now = Date.now();
  return { id: newId(), disciplineId: '', title: '', dateMillis: now, durationSeconds: 0, distanceMeters: 0, sets: [], rpe: 0, note: '', caloriesKcal: 0,
    avgHeartRate: 0, source: '', externalId: '', createdAt: now, ...fields };
}
export function newFoodEntry(fields) {
  const now = Date.now();
  return { id: newId(), dateMillis: now, meal: mealFor(new Date(now)), name: '', grams: 0, kcal: 0, proteinDg: 0, carbsDg: 0, fatDg: 0, createdAt: now, ...fields };
}
export function newPlanItem(fields) {
  return { id: newId(), dayOfWeek: 2, disciplineId: '', title: '', targetSets: 0, targetReps: 0, targetMinutes: 0, targetMeters: 0, exerciseIds: [], note: '', sortOrder: 0, active: true, startMinute: -1, endMinute: -1, ...fields };
}

function profileDefaults() {
  return { sex: 'MALE', birthYear: 0, heightCm: 0, weightGrams: 0, activity: 'SEDENTARY', goal: 'MAINTAIN', customKcal: 0,
    proteinPercent: 30, carbsPercent: 40, fatPercent: 30, waterTargetMl: 2500, addWorkoutCalories: true };
}

// ---------- Shape repair + migration from the laptop's first, simplified model ----------
const OLD_CATEGORY = { Food: 'cat_food', Transport: 'cat_transport', Home: 'cat_home', Fun: 'cat_fun', Health: 'cat_health', Shopping: 'cat_shopping',
  Other: 'cat_other_out', Salary: 'cat_salary', Business: 'cat_freelance', Gift: 'cat_other_in' };
const OLD_SPORT = { Gym: 'sd_gym', Run: 'sd_running', Ride: 'sd_cycling', Swim: 'sd_swimming', Walk: 'sd_walking', Fight: 'sd_boxing', Other: 'sd_hiit' };
const OLD_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Makes s.money a phone MoneyLedger (moving old laptop entries over once). Idempotent. */
export function ensureMoney(s) {
  const m = s.money && typeof s.money === 'object' ? s.money : {};
  for (const k of ['transactions', 'categories', 'accounts', 'goals', 'recurring']) if (!Array.isArray(m[k])) m[k] = [];
  if (!m.currencyCode) m.currencyCode = m.currency || 'PLN';
  if (!m.schemaVersion) m.schemaVersion = 1;
  if (!m.categories.length) m.categories = CATEGORY_SEEDS.map(([id, name, type], i) => ({ id, name, glyph: '', type, monthlyBudgetMinor: 0, builtIn: true, sortOrder: i }));
  // Money put into investments is money OUT too: one Investments expense category, added once
  // (a flag, not a check, so deleting it keeps it deleted).
  if (s.prefs && !s.prefs.moneyInvestOut) {
    s.prefs.moneyInvestOut = true;
    if (!m.categories.some(c => c.type === 'EXPENSE' && /^invest/i.test(c.name))) m.categories.push({ id: 'cat_investments_out', name: 'Investments', glyph: '', type: 'EXPENSE', monthlyBudgetMinor: 0, builtIn: false, sortOrder: m.categories.length });
  }
  if (!m.accounts.length) m.accounts = ACCOUNT_SEEDS.map(([id, name], i) => ({ id, name, glyph: '', openingBalanceMinor: 0, sortOrder: i, excludeFromTotal: false }));
  if (Array.isArray(m.entries)) {
    for (const e of m.entries) {
      if (m.transactions.some(t => t.id === e.id)) continue;
      m.transactions.push(newTransaction({ id: e.id, amountMinor: e.amountMinor | 0, type: e.kind === 'in' ? 'INCOME' : 'EXPENSE',
        categoryId: OLD_CATEGORY[e.category] || (e.kind === 'in' ? 'cat_other_in' : 'cat_other_out'), accountId: m.accounts[0].id,
        note: e.note || '', dateMillis: e.at, createdAt: e.at }));
    }
  }
  delete m.entries; delete m.currency;
  s.money = m;
}

/** Makes s.sport a phone SportLog (moving old laptop sessions, food and plan over once). Idempotent. */
export function ensureSport(s) {
  const o = s.sport && typeof s.sport === 'object' ? s.sport : {};
  const old = { sessions: Array.isArray(o.sessions) && o.sessions.some(x => 'minutes' in x) ? o.sessions : null,
    food: Array.isArray(o.food) ? o.food : null, plan: o.plan && !Array.isArray(o.plan) ? o.plan : null, targetKcal: o.targetKcal };
  const l = o;
  if (old.sessions) l.sessions = [];
  if (old.plan) l.plan = [];
  for (const k of ['disciplines', 'exercises', 'plan', 'sessions', 'foods', 'foodEntries', 'weighIns', 'sleep']) if (!Array.isArray(l[k])) l[k] = [];
  if (!l.waterByDay || typeof l.waterByDay !== 'object') l.waterByDay = {};
  l.profile = { ...profileDefaults(), ...(l.profile || {}) };
  if (!l.schemaVersion) l.schemaVersion = 1;
  if (!l.disciplines.length) l.disciplines = DISCIPLINE_SEEDS.map(([id, name, kind, met], i) => ({ id, name, glyph: '', kind, metTenths: met, builtIn: true, sortOrder: i, iconPath: '' }));
  for (const x of old.sessions || []) {
    l.sessions.push(newSession({ id: x.id, disciplineId: OLD_SPORT[x.type] || 'sd_gym', title: x.note || '', dateMillis: x.at, createdAt: x.at,
      durationSeconds: (x.minutes | 0) * 60, caloriesKcal: x.kcal | 0 }));
  }
  for (const f of old.food || []) l.foodEntries.push(newFoodEntry({ id: f.id, name: f.name, kcal: f.kcal | 0, dateMillis: f.at, createdAt: f.at, meal: mealFor(new Date(f.at)) }));
  if (old.plan) {
    let order = 0;
    OLD_DAYS.forEach((d, i) => (old.plan[d] || []).forEach(title => l.plan.push(newPlanItem({ dayOfWeek: calendarDow(i), disciplineId: 'sd_gym', title, sortOrder: order++ }))));
  }
  if (old.targetKcal && old.targetKcal !== 2500 && !l.profile.customKcal) l.profile.customKcal = old.targetKcal;
  delete l.food; delete l.targetKcal;
  s.sport = l;
}

// ---------- Calendar ----------
/** Laptop weekday index (0 = Monday) -> java.util.Calendar day (1 = Sunday ... 7 = Saturday). */
export const calendarDow = i => ((i + 1) % 7) + 1;
export const pad2 = n => String(n).padStart(2, '0');
/** SportFormat.dayKey: yyyyMMdd - the key of the phone's waterByDay. */
export const sportDayKey = (ms = Date.now()) => { const d = new Date(ms); return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`; };

export function mealFor(d) {
  const h = d.getHours();
  return h < 11 ? 'BREAKFAST' : h < 16 ? 'LUNCH' : h < 21 ? 'DINNER' : 'SNACK';
}

// ---------- SportMath, line for line ----------
const ACTIVITY = { SEDENTARY: 1200, LIGHT: 1375, MODERATE: 1550, HIGH: 1725 };
const GOAL = { LOSE: -550, LEAN: -275, MAINTAIN: 0, GAIN_SLOW: 275, GAIN: 550 };

export function targetKcal(p, now = new Date()) {
  if (p.customKcal > 0) return p.customKcal;
  if (!(p.heightCm > 0 && p.weightGrams > 0 && p.birthYear > 0)) return 0;
  const age = Math.min(120, Math.max(0, now.getFullYear() - p.birthYear));
  const bmr = Math.max(0, Math.trunc(10 * (p.weightGrams / 1000) + 6.25 * p.heightCm - 5 * age + (p.sex === 'MALE' ? 5 : -161)));
  if (!bmr) return 0;
  const maintenance = Math.trunc(bmr * (ACTIVITY[p.activity] || 1200) / 1000);
  return Math.max(1200, maintenance + (GOAL[p.goal] || 0));
}

export function sessionKcal(session, log) {
  if (session.caloriesKcal > 0) return session.caloriesKcal;
  const d = log.disciplines.find(x => x.id === session.disciplineId);
  const w = log.profile.weightGrams;
  if (!d || !(w > 0) || !(session.durationSeconds > 0) || !(d.metTenths > 0)) return 0;
  return Math.max(0, Math.trunc(d.metTenths / 10 * 3.5 * (w / 1000) / 200 * (session.durationSeconds / 60)));
}
