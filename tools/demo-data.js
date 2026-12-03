// Writes a believable demo data file for screenshots and UI checks - never the user's data.
// Run: node tools/demo-data.js <folder>
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
if (!dir) throw new Error('usage: node tools/demo-data.js <folder>');
const day = 864e5, now = Date.now();
const sod = d => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
const key = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const created = sod(now) - 40 * day;
const habits = ['Read 20 pages', 'Deep work — 90 minutes', 'Gym', 'No sugar'].map((n, i) => ({ id: 'h' + i, name: n, description: '', category: 'OTHER', createdAt: created, isCompleted: false, completedAt: null, isRecurring: true, daysOfWeek: [1, 2, 3, 4, 5, 6, 7], taskType: 'HABIT', timerMs: [1800000, 5400000, 4260000, 0][i] }));
const tasks = [...habits,
  { id: 't1', name: 'Send the client proposal', description: '', category: 'OTHER', createdAt: now - 3600e3, isCompleted: false, completedAt: null, isRecurring: false, daysOfWeek: [], taskType: 'TASK', timerMs: 0 },
  { id: 't2', name: 'Call the bank', description: '', category: 'OTHER', createdAt: now - 7200e3, isCompleted: true, completedAt: now - 1800e3, isRecurring: false, daysOfWeek: [], taskType: 'TASK', timerMs: 0 },
  { id: 'u1', name: 'Dentist', description: '', category: 'OTHER', createdAt: sod(now) + 2 * day + 60000, isCompleted: false, completedAt: null, isRecurring: false, daysOfWeek: [], taskType: 'TASK' },
  { id: 'u2', name: 'Monthly review', description: '', category: 'OTHER', createdAt: sod(now) + 9 * day + 60000, isCompleted: false, completedAt: null, isRecurring: false, daysOfWeek: [], taskType: 'TASK' }];
const completions = [];
for (let i = 1; i <= 40; i++) {
  const t = sod(now) - i * day + 12 * 3600e3;
  habits.forEach((h, k) => { if (i < 19 || (i > 19 && (i + k) % 5)) completions.push({ id: 'c' + i + k, taskId: h.id, completionDate: key(t), completedAt: t }); });
}
habits.slice(0, 3).forEach((h, k) => completions.push({ id: 'ct' + k, taskId: h.id, completionDate: key(now), completedAt: now }));
const data = {
  version: 1, createdAt: created,
  prefs: { colorStyle: 'dark', animations: true, sounds: false, startWithWindows: false, closeToTray: true, chartRange: 'week', statRange: 'day', tasksFilter: 'all', showLeftOnly: false, lastPage: 'dashboard', streakVariant: 'man', reminders: false, quickCaptureShortcut: '' },
  tasks, completions, progress: [],
  messages: [
    { id: 'm1', text: 'Today i do 10000 pushups', createdAt: now - 12 * day, isPinned: true },
    { id: 'm2', text: 'Today i do 700 squads and a lot of pushups i like it, because i was surfing', createdAt: now - 11 * day, isPinned: false },
    { id: 'm3', text: 'Woke up at 5. No phone until the first hour of work was done.', createdAt: now - 2 * day, isPinned: false },
    { id: 'm4', text: 'Gym done. Legs are dead. Worth it.', createdAt: now - 3600e3, isPinned: false }],
  ideas: [
    { id: 'i1', title: 'App for laptop', body: 'Same design as the phone. Pages at the bottom. Animations everywhere.', createdAt: now - day, updatedAt: now - 3600e3, pinned: true },
    { id: 'i2', title: 'Morning routine v2', body: '5:00 wake up\nCold shower\nRead 20 pages\nDeep work block', createdAt: now - 5 * day, updatedAt: now - 4 * day, pinned: false }],
  books: [
    { id: 'b1', name: 'Meditations', author: 'Marcus Aurelius', imageUri: null, pagesRead: 254, timeInvestedMinutes: 612, isRead: false, isFavorite: true, createdAt: now - 30 * day },
    { id: 'b2', name: 'Atomic Habits', author: 'James Clear', imageUri: null, pagesRead: 320, timeInvestedMinutes: 540, isRead: true, isFavorite: false, createdAt: now - 60 * day },
    { id: 'b3', name: "Can't Hurt Me", author: 'David Goggins', imageUri: null, pagesRead: 88, timeInvestedMinutes: 140, isRead: false, isFavorite: false, createdAt: now - 5 * day }],
  money: { currency: 'PLN', entries: [
    { id: 'e1', kind: 'in', amountMinor: 850000, note: 'September', category: 'Salary', at: sod(now) - 19 * day },
    { id: 'e2', kind: 'out', amountMinor: 12950, note: 'Groceries', category: 'Food', at: sod(now) - 15 * day },
    { id: 'e3', kind: 'out', amountMinor: 210000, note: 'Rent', category: 'Home', at: sod(now) - 18 * day },
    { id: 'e4', kind: 'out', amountMinor: 4599, note: 'Fuel', category: 'Transport', at: now - 2 * day },
    { id: 'e5', kind: 'out', amountMinor: 2300, note: 'Coffee + lunch', category: 'Food', at: now - 3600e3 }] },
  sport: { targetKcal: 2500, plan: { Mon: ['Push day'], Tue: ['Run 5 km'], Wed: ['Pull day'], Thu: ['Mobility'], Fri: ['Legs'], Sat: ['Long ride'], Sun: [] },
    sessions: [{ id: 's1', type: 'Gym', minutes: 70, kcal: 420, note: 'Push day', at: now - 2 * 3600e3 }, { id: 's2', type: 'Run', minutes: 32, kcal: 380, note: '5 km', at: now - day }],
    food: [{ id: 'f1', name: 'Oats + banana', kcal: 520, at: now - 5 * 3600e3 }, { id: 'f2', name: 'Chicken, rice', kcal: 740, at: now - 2 * 3600e3 }] },
  focus: { sessions: [{ ms: 5400000, endedAt: now - 3 * day, mode: 'Deep Work' }, { ms: 3000000, endedAt: now - day, mode: 'Deep Work' }, { ms: 2700000, endedAt: now - 3600e3, mode: 'Study' }], modes: ['Deep Work', 'Study'], mode: 'Deep Work', running: null },
  savedQuotes: [], dream: { title: 'the Dolomites summit', deadline: sod(now) + 33 * day, imageUri: null }, motivation: { categoryIndex: 5, quoteIndex: 0 }, extraOnePercent: {}
};
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'make-yourself-data.json'), JSON.stringify(data));
console.log('demo data ->', dir);
