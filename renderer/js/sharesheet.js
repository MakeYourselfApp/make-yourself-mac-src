// The "Share" sheet of a Daedalus page: pick a friend, pick Edit or View. Shares the page and
// everything inside it (sharing.js). Friends come from the Friends list; Free shares one page with
// one person, Pro ten pages with eight (the server decides - shares.js).
import { openSheet, esc, toast, confirmSheet } from './ui.js';
import { getState } from './store.js';
import { loadFriends, who } from './friends.js';
import { rootOf, shareWith, setRole, stopSharing, leaveShare, listShares, amOwner } from './sharing.js';
import { syncUser } from './cloud.js';

const say = e => {
  const m = String((e && e.message) || e), r = e && e.details && e.details.reason;
  if (r === 'limit_free' || /Sharing limit/.test(m)) return 'Free: 1 shared page with 1 person. Pro: 10 pages, 8 people.';
  if (r === 'not_friend') return 'Add them as a friend first (Friends).';
  if (/sign in|unauth/i.test(m)) return 'Sign in first (Settings > Account)';
  return 'No connection. Try again.';
};

export function openShareSheet(pageId) {
  const page = getState().ideas.find(p => p.id === pageId);
  if (!page) return;
  if (!syncUser()) { toast('Sign in first (Settings > Account)'); return; }
  const root = rootOf(page);
  const mineToShare = !page.shared || amOwner(page);
  openSheet((el, close) => {
    const draw = async () => {
      let friends = [], shares = [], err = '';
      try { [friends, shares] = await Promise.all([loadFriends(true), listShares()]); } catch (e) { err = say(e); }
      const sh = shares.find(x => x.rootId === root.id);
      const members = (sh && sh.members) || {};
      const me = syncUser().uid;
      const iOwn = !page.shared || amOwner(page);
      el.innerHTML = `<div class="fr-wrap">
        <div class="fr-top"><button class="fr-back" data-act="close" aria-label="Back">←</button><h2>Share</h2></div>
        <p class="muted fr-intro">${esc(root.title || 'Untitled')}${root.id !== page.id ? ' (the whole shared page)' : ''} · sub-pages come with it. Text only for now: photos and voice stay on the device that added them.</p>
        ${iOwn ? `<div class="fr-h">FRIENDS</div><div class="fr-scroll fr-list">${friends.length ? friends.map(f => {
          const role = members[f.uid] ? members[f.uid].role : '';
          return `<div class="fr-card"><div class="row-between"><div class="fr-big">${esc(who(f))}</div>
            <div class="fr-btns"><button class="fr-btn ${role === 'edit' ? 'on' : ''}" data-r="edit" data-u="${esc(f.uid)}">Can edit</button><button class="fr-btn ${role === 'view' ? 'on' : ''}" data-r="view" data-u="${esc(f.uid)}">Can view</button>${role ? `<button class="fr-btn" data-r="" data-u="${esc(f.uid)}">Remove</button>` : ''}</div></div></div>`;
        }).join('') : '<div class="muted" style="padding:6px 2px">No friends yet. Open Friends, get a code and send it to your partner.</div>'}</div>`
        : `<div class="fr-h">SHARED WITH YOU</div><div class="fr-card"><div class="muted fr-small">You ${sh && sh.role === 'view' ? 'can view' : 'can edit'} this page. Changes appear for everybody as they happen.</div>
          <div class="fr-btns" style="margin-top:10px"><button class="fr-btn" data-leave>Leave this page</button></div></div>`}
        ${iOwn && Object.keys(members).length > 1 ? '<div class="muted fr-small" style="margin-top:10px">Removing the last person ends the sharing. Everyone keeps their own copy.</div>' : ''}
        ${err ? `<div class="muted fr-small">${esc(err)}</div>` : ''}</div>`;
      el.querySelector('[data-act="close"]').onclick = () => close();
      el.querySelectorAll('[data-r]').forEach(b => b.onclick = async () => {
        const u = b.dataset.u, role = b.dataset.r;
        try {
          if (!role) await stopSharing(root.id, u);
          else if (members[u]) await setRole(root.id, u, role);
          else await shareWith(page, u, role);
          toast(role ? 'Shared' : 'Removed');
        } catch (e) { toast(say(e)); }
        draw();
      });
      const lv = el.querySelector('[data-leave]');
      if (lv) lv.onclick = async () => {
        if (!(await confirmSheet('Leave this page?', 'You keep a copy, but it stops updating.', 'Leave'))) return;
        try { await leaveShare(root.id); toast('Left'); close(); } catch (e) { toast(say(e)); }
      };
    };
    draw();
  });
}
