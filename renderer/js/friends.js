// Friends on the laptop: the same feature as the phone's Friends page (ui/FriendsActivity.kt).
// What leaves this machine is ONE small document about the person's own day - first name, today's
// percentage, streak, the date - and only after they have made or entered a code. Never in Full
// Privacy Mode. Other people's scores come back through the `friends` Cloud Function.
import { callFriends, publishFriendScore, syncUser } from './cloud.js';
import { getState, subscribe } from './store.js';
import { makeDayInfo, currentStreak, dayKey } from './logic.js';
import { openSheet, esc, promptSheet, confirmSheet, toast } from './ui.js';
import { tf } from './i18n.js';
import { isPro } from './pro.js';

const KEY = 'friends_on';
const MIN_GAP = 60000;
let lastSig = '', lastAt = 0, cache = [], cacheAt = 0;
const listeners = new Set();

export const friendsOn = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const setOn = () => { try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } };
export const onFriends = fn => { listeners.add(fn); return () => listeners.delete(fn); };

function firstName(s) {
  const u = syncUser();
  const alt = (u && (u.displayName || (u.email || '').split('@')[0])) || '';
  return ((s.prefs.name || alt || '').trim().split(/\s+/)[0] || 'Friend').slice(0, 24);
}
export const scoreToday = f => (f.day === dayKey() ? f.pct : null);

/** Today's own percentage, the same number the Dashboard chart ends on. */
function myToday(s) { return Math.round(Math.max(0, Math.min(101, makeDayInfo(s)(new Date()).percentage))); }

async function publish() {
  if (!friendsOn() || !syncUser()) return;
  const s = getState();
  const pct = myToday(s), streak = currentStreak(s), name = firstName(s), day = dayKey();
  const sig = `${syncUser().uid}|${day}|${pct}|${streak}|${name}`;
  const now = Date.now();
  if (sig === lastSig || now - lastAt < MIN_GAP) return;
  lastAt = now;
  try { await publishFriendScore({ name, pct, streak, day, updatedAt: now }); lastSig = sig; }
  catch (e) { console.warn('friend score', e && e.message); }
}

export async function loadFriends(force = false) {
  // `force` (the page is open) always asks: friends made on the phone must show even before Friends is on here
  if (!syncUser() || (!force && !friendsOn())) { cache = []; return cache; }
  if (!force && Date.now() - cacheAt < 30000) return cache;
  try {
    cache = (await callFriends({ action: 'list' })).friends || []; cacheAt = Date.now();
    if (cache.length && !friendsOn()) { setOn(); publish(); }
  }
  catch (e) { console.warn('friends list', e && e.message); }
  listeners.forEach(fn => fn(cache));
  return cache;
}

/** The corner's one line: who is ahead today. */
/** What I call a friend: my nickname for them, else their name, else "Friend". */
export const who = f => (f && (f.nick || f.name)) || tf('Friend');
const nickOf = uid => { const f = (cache || []).find(x => x.uid === uid); return (f && f.nick) || ''; };
const noteWho = m => nickOf(m.from) || m.name || tf('Friend');
const todayPct = m => (Number.isFinite(m.pct) && m.day === dayKey() ? m.pct : null);

export function cornerLine(rows, mine) {
  if (!friendsOn() || !rows.length) return 'Add a friend';
  const scored = rows.map(f => [f, scoreToday(f)]).filter(x => x[1] !== null);
  if (!scored.length) return tf('%s: not yet', who(rows[0]));
  const top = scored.sort((a, b) => b[1] - a[1])[0];
  return mine >= top[1] ? tf('You lead  %d%%', mine) : `${who(top[0])}  ${top[1]}%`;
}
export const myPct = () => myToday(getState());

const friendly = e => {
  const m = String((e && e.message) || e);
  if (/not.?found|not valid/i.test(m)) return 'That code is not valid or has expired';
  if (/not allowed|already sent/i.test(m)) return tf('That message is not allowed');
  if (/wait for a reply/i.test(m)) return tf('Wait for a reply before sending more');
  if (/notes today/i.test(m)) return tf('Too many notes today');
  if (/wrong codes/i.test(m)) return tf('Too many wrong codes. Try again later.');
  if (/codes today|open invites/i.test(m)) return tf('Too many codes today');
  if (/full/i.test(m)) return 'The friend list is full';
  if (/sign in|unauth/i.test(m)) return 'Sign in first (Settings > Account)';
  return 'No connection. Try again.';
};

export function openFriends() {
  return openSheet((el, close) => {
    const draw = async () => {
      let rows = []; let err = ''; let msgs = [];
      try { rows = await loadFriends(true); } catch (e) { err = friendly(e); }
      try { msgs = (await callFriends({ action: 'inbox' })).messages || []; } catch { /* no inbox yet */ }
      const sorted = rows.slice().sort((a, b) => (scoreToday(b) ?? -1) - (scoreToday(a) ?? -1));
      el.innerHTML = `<div class="fr-wrap">
        <div class="fr-top"><button class="fr-back" data-act="close" aria-label="Back">←</button><h2>Friends</h2></div>
        <p class="muted fr-intro">Friends see your name, today's score and streak. Never your tasks, notes or money.</p>
        <div class="fr-bottom fr-topadd">
          <button class="fr-btn on fr-wide" data-act="code">Get my code</button><div class="friend-code" hidden></div>
          <div class="muted fr-small" style="margin:8px 2px 6px">One code, one person, works once for 48 hours. Or enter your friend's code:</div>
          <div class="fr-join"><input data-join maxlength="6" placeholder="${esc(tf('6-character code'))}" class="fr-input"><button class="fr-btn on fr-joinbtn" data-act="join">Join</button></div>
        </div>
        ${msgs.length ? `<div class="fr-h">NOTES FOR YOU</div><div class="fr-scroll fr-notes">${msgs.map(m => `<div class="fr-card"><div class="fr-note">${esc(m.text)}</div>
          <div class="fr-line"><span class="muted fr-small">${esc(tf('from %s', noteWho(m)) + (todayPct(m) !== null ? '  ·  ' + tf('%s today: %d%%', noteWho(m), todayPct(m)) : ''))}</span><span>${m.from ? `<button class="fr-btn on" data-reply="${esc(m.from)}" data-who="${esc(noteWho(m))}">Reply</button>` : ''}<button class="fr-btn" data-clear="${esc(m.id)}">Delete</button><button class="fr-btn" data-report="${esc(m.id)}" data-who="${esc(noteWho(m))}">Report</button></span></div></div>`).join('')}</div>` : ''}
        <div class="fr-h">YOUR FRIENDS</div>
        <div class="fr-scroll fr-list">${sorted.length ? sorted.map(f => {
          const sc = scoreToday(f);
          return `<div class="fr-card"><div class="row-between"><div><div class="fr-big fr-nick" data-nick="${esc(f.uid)}" title="${esc(tf('Nickname'))}">${esc(who(f))} <span class="muted" style="font-size:13px">edit</span></div><div class="muted fr-small">${esc((f.nick && f.name && f.name !== f.nick ? f.name + ' · ' : '') + tf('Streak: %d', f.streak))}</div></div>
            <div class="${sc === null ? 'muted fr-small' : 'fr-score'}">${sc === null ? 'no score yet' : sc + '%'}</div></div>
            <div class="friend-bar" style="margin:8px 0 10px"><i style="width:${sc === null ? 0 : Math.min(100, sc)}%"></i></div>
            <div class="fr-btns"><button class="fr-btn on" data-note="${esc(f.uid)}" data-who="${esc(who(f))}">Send a note</button><button class="fr-btn" data-remove="${esc(f.uid)}" data-who="${esc(who(f))}">Remove</button></div></div>`;
        }).join('') : `<div class="muted" style="padding:6px 2px">No friends yet.<br>Get a code above and send it to one person.</div>`}</div>
        ${err ? `<div class="muted fr-small">${esc(err)}</div>` : ''}
</div>`;
      const q = s => el.querySelector(s), qa = s => el.querySelectorAll(s);
      const again = () => openFriends();
      q('[data-act="close"]').onclick = () => close();
      q('[data-act="code"]').onclick = async () => {
        try {
          const r = await callFriends({ action: 'invite' }); setOn(); navigator.clipboard?.writeText(r.code).catch(() => {}); publish();
          const c = q('.friend-code'); c.hidden = false; c.textContent = r.code; toast('Code copied');
        } catch (e) { toast(friendly(e)); }
      };
      q('[data-act="join"]').onclick = async () => {
        const code = q('[data-join]').value.trim().toUpperCase();
        if (code.length !== 6) return toast('The code has 6 characters');
        try { await callFriends({ action: 'join', code }); setOn(); publish(); toast('Connected'); draw(); } catch (e) { toast(friendly(e)); }
      };
      qa('[data-clear]').forEach(b => b.onclick = async () => { try { await callFriends({ action: 'dismiss', id: b.dataset.clear }); draw(); } catch (e) { toast(friendly(e)); } });
      qa('[data-report]').forEach(b => b.onclick = async () => {
        const ok = await confirmSheet('Report this note?', tf('A copy goes to the developer of Make Yourself to check it. The note is deleted for you and %s is removed from your friends.', b.dataset.who), 'Report');
        if (ok) { try { await callFriends({ action: 'report', id: b.dataset.report }); toast('Reported'); } catch (e) { toast(friendly(e)); } }
        again();
      });
      // Free: one note an hour in all; Pro: one an hour per friend (2026-12-03, same as the phone).
      const FREE_KEY = 'friends_free_last_send', HOUR = 3600000;
      const freeWait = () => Math.max(1, Math.ceil((HOUR - (Date.now() - (+localStorage.getItem(FREE_KEY) || 0))) / 60000));
      const sendNote = async (to, title, answered) => {
        const pro = isPro();
        const text = await promptSheet(title, { value: '', placeholder: tf('Up to 80 characters'), ok: 'Send', body: pro ? 'One note per hour per friend.' : 'Free: one note an hour. Pro: one an hour to each friend.' });
        if (text && text.trim()) {
          if (!pro && Date.now() - (+localStorage.getItem(FREE_KEY) || 0) < HOUR) { toast(tf('Next note in %d min. Pro sends one to each friend every hour.', freeWait())); again(); return; }
          try {
            await callFriends({ action: 'send', to, text: text.trim().slice(0, 80) });
            if (!pro) localStorage.setItem(FREE_KEY, String(Date.now()));
            toast('Sent');
            // an answered note has done its job: it leaves the list
            if (answered) await callFriends({ action: 'dismiss', id: answered }).catch(() => {});
          } catch (e) {
            const m = String(e && e.message);
            toast(/free_limit|Free: one note/i.test(m) ? tf('Next note in %d min. Pro sends one to each friend every hour.', freeWait())
              : /wait before|too_soon|429/i.test(m) ? tf('One note an hour per friend') : friendly(e));
          }
        }
        again();
      };
      qa('[data-reply]').forEach(b => b.onclick = () => sendNote(b.dataset.reply, tf('Reply to %s', b.dataset.who), b.closest('.fr-card').querySelector('[data-clear]')?.dataset.clear));
      qa('[data-note]').forEach(b => b.onclick = () => sendNote(b.dataset.note, tf('Note to %s', b.dataset.who || tf('your friend'))));
      qa('[data-nick]').forEach(b => b.onclick = async () => {
        const f = rows.find(x => x.uid === b.dataset.nick) || {};
        const nick = await promptSheet(tf('Nickname'), { value: f.nick || '', placeholder: f.name || tf('Nickname'), ok: tf('Save'), body: tf('Only you see this name.') });
        if (nick === null || nick === undefined) return;
        try { await callFriends({ action: 'nick', uid: b.dataset.nick, nick: String(nick).trim().slice(0, 24) }); } catch (e) { toast(friendly(e)); }
        draw();
      });
      qa('[data-remove]').forEach(b => b.onclick = async () => {
        const ok = await confirmSheet(tf('Remove %s?', b.dataset.who), "You will stop seeing each other's score.", 'Remove');
        if (ok) { try { await callFriends({ action: 'remove', uid: b.dataset.remove }); } catch (e) { toast(friendly(e)); } }
        again();
      });
    };
    draw();
  }, { width: 480 });
}

// ---- reasons to come back: a note from a friend, and one invitation after a good day ----
const SEEN = 'friends_seen', INV = 'friends_invite';
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

async function checkNotes() {
  if (!friendsOn() || !syncUser()) return;
  let msgs = [];
  try { msgs = (await callFriends({ action: 'inbox' })).messages || []; } catch { return; }
  const seen = lsGet(SEEN, []);
  const fresh = msgs.filter(m => !seen.includes(m.id));
  if (!fresh.length) return;
  lsSet(SEEN, [...seen, ...fresh.map(m => m.id)].slice(-40));
  if (getState().prefs.notifications === false) return;
  const m = fresh[0];
  if (!cache.length) await loadFriends().catch(() => {});
  const name = noteWho(m), pct = todayPct(m);
  try {
    const n = new Notification(tf('%s sent you a note', name), { body: m.text + (pct !== null ? '\n' + tf('%s today: %d%%', name, pct) : ''), silent: false });
    n.onclick = () => { window.desktop?.show(); openFriends(); };
  } catch { /* notifications unavailable */ }
}

/** After a day of 80%+, for someone with no friends yet: at most 3 times, 3+ days apart, never after "Don't ask again". */
function maybeInvite() {
  if (friendsOn() || !syncUser() || document.hidden) return;
  const pct = myToday(getState());
  if (pct < 80 || document.querySelector('#sheet-layer.on')) return;
  const st = lsGet(INV, { n: 0, at: 0 });
  if (st.n >= 3 || Date.now() - st.at < 3 * 86400000) return;
  lsSet(INV, { n: st.n + 1, at: Date.now() });
  openSheet((el, close) => {
    el.innerHTML = `<h2>${esc(tf('%d%% today.', pct))}</h2>
      <p class="muted" style="margin:0">Good day. Want to see how a friend's day compares? You see only each other's name, score and streak.</p>
      <div class="actions"><button class="btn ghost" data-v="never">Don't ask again</button><button class="btn ghost" data-v="no">Not now</button><button class="btn solid" data-v="yes">Invite a friend</button></div>`;
    el.querySelectorAll('[data-v]').forEach(b => b.onclick = () => {
      if (b.dataset.v === 'never') lsSet(INV, { n: 3, at: Date.now() });
      close();
      if (b.dataset.v === 'yes') setTimeout(openFriends, 350);
    });
  }, { width: 460 });
}

/** Friends follow the ACCOUNT: friends made on the phone switch Friends on here too (one `list` call a day, nothing published). */
async function adopt() {
  if (friendsOn() || !syncUser()) return;
  const day = dayKey();
  // per account, and only a question that was ANSWERED counts: sign-in or the net may be late
  const mark = `${syncUser().uid}|${day}`;
  if (lsGet('friends_adopt2', '') === mark) return;
  try {
    const rows = (await callFriends({ action: 'list' })).friends || [];
    lsSet('friends_adopt2', mark);
    if (rows.length) { setOn(); publish(); loadFriends(true); }
  } catch { /* offline: asked again in two minutes */ }
}

export function startFriends() {
  subscribe(() => { publish(); });
  setTimeout(() => { adopt(); publish(); loadFriends(); checkNotes(); }, 4000);
  setTimeout(adopt, 20000);                                    // sign-in can take longer than 4 s
  setInterval(() => { adopt(); publish(); loadFriends(); }, 120000);
  setInterval(checkNotes, 3 * 60 * 1000);               // no push on Windows: a note shows within ~3 min
  // the invitation waits for the intro and for any open sheet, and is checked now and then
  setTimeout(maybeInvite, 45000);
  setInterval(maybeInvite, 30 * 60 * 1000);
}
