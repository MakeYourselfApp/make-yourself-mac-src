// Accountability Mirror - the phone's AccountabilityMirrorActivity: the clean-time counter, your
// ugly photo or video in the frame, the list of your shit (crossed off with a strike and a
// message), and ESCAPE FROM TRUTH. Clicking the title shows what the mirror is. Kept on this
// laptop only, like the phone keeps it on the phone.
import { getState, update } from '../store.js';
import { esc, openSheet, confirmSheet, listSheet, toast } from '../ui.js';
import { openScreen } from '../screen.js';
import { play } from '../sound.js';
import { shake, motionOn } from '../motion.js';
import { openEvolution } from '../evolution/evolution.js';
import { isPro, requirePro } from '../pro.js';
import { currentLanguage, dateLocale } from '../i18n.js';

const EXPLAIN = "Accountability Mirror is a concept popularized by David Goggins. It means standing in front of a mirror and telling yourself the brutal truth about who you are, where you're failing, and what you're avoiding. No excuses, no lying. Just full responsibility.";
const CLEAN_EXPLAIN = 'The one number that only goes up. Pick the thing you are done with - drinking, betting, porn, scrolling, whatever it is - and start the clock. It keeps running while the app is closed, while the laptop is off, for as long as you hold. If you slip, press I BROKE IT: the counter goes back to zero, your best run is kept, and it counts again from zero when you press START THE COUNT. That is the whole point: it is cheap to start and expensive to lose.';
const REMOVED = 'You fucked up your own shit! Stay hard!';

const mirror = () => getState().mirror;

// ---------- CleanTime, line for line ----------
const elapsed = m => (m.clean.startedAt > 0 ? Math.max(0, Date.now() - m.clean.startedAt) : 0);
const best = m => Math.max(m.clean.bestMs || 0, elapsed(m));
function fmt(ms) {
  const t = Math.floor(Math.max(0, ms) / 1000);
  const d = Math.floor(t / 86400), h = Math.floor(t % 86400 / 3600), mi = Math.floor(t % 3600 / 60), s = t % 60;
  const p = n => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${p(h)}h ${p(mi)}m ${p(s)}s`;
  if (h > 0) return `${h}h ${p(mi)}m ${p(s)}s`;
  if (mi > 0) return `${mi}m ${p(s)}s`;
  return `${s}s`;
}
function fmtShort(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  const d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m % 60}m` : `${m % 60}m`;
}

function cleanHtml(m) {
  const running = m.clean.startedAt > 0;
  const b = best(m);
  const since = running ? new Date(m.clean.startedAt).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const caption = running ? `Clean since ${since}  ·  Best run: ${fmtShort(b)}` : b > 0 ? `Best run: ${fmtShort(b)}` : '';
  return `${running ? '<div class="eyebrow mc-eyebrow"><i class="live"></i>YOU HAVE BEEN FREE FOR</div>' : ''}
    <div class="mc-value" id="mc-value">${running ? fmt(elapsed(m)) : '0s'}</div>
    ${caption ? `<div class="muted small">${esc(caption)}</div>` : ''}
    <div class="mc-actions"><button class="textbtn" data-act="info">INFO</button><button class="textbtn mc-hist" data-act="history" title="Every time the count was broken (Pro)"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4v4h4M12 7.5V12l3 2"/></svg> HISTORY</button>
      ${running ? '<button class="btn" data-act="relapse">I BROKE IT</button>' : '<button class="btn solid" data-act="start">START THE COUNT</button>'}</div>`;
}

function frameHtml(m) {
  if (!m.mediaUri) return `<button class="mf-add" data-act="media"><span class="big-plus">+</span><span>Add your ugly photo or video</span><span class="small">The version of you that you never want to see again.</span></button>`;
  return m.video
    ? `<video src="${esc(m.mediaUri)}" autoplay loop muted playsinline data-sound="${m.audio ? 1 : 0}"></video>`
    : `<img src="${esc(m.mediaUri)}" alt="">`;
}

// ---------- The Mirror's own password ----------
// The app lock guards the whole app; this guards the one page nobody else should read on a laptop
// that is already open - the list and the photo. Kept as a salted PBKDF2 hash in s.mirror.lock.
// No recovery code: a forgotten password is answered by wiping what it protected.
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function kdf(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 150000 }, key, 256));
}
const locked = () => !!mirror().lock?.hash || mirror().lock?.kind === 'hello';
const helloLock = () => mirror().lock?.kind === 'hello';
const rightPassword = async pw => { const l = mirror().lock; return !!l?.hash && (await kdf(pw, l.salt)) === l.hash; };

/** Asks for the password on the lock's own page. Resolves true once it is right, false on cancel. */
async function askPassword({ forgot = true } = {}) {
  // Windows Hello: the fingerprint, the face or the Windows PIN - Windows asks, we only hear yes/no.
  if (helloLock()) {
    const ok = await window.desktop?.helloVerify?.('Open the Accountability Mirror');
    if (!ok) toast('Not verified - the Mirror stays shut');
    return !!ok;
  }
  const { askSecret } = await import('../lockpage.js');
  const r = await askSecret({
    title: 'Accountability Mirror', body: 'This page has its own password.', primary: 'OPEN',
    link: forgot ? 'Forgot password?' : undefined, verify: rightPassword
  });
  if (r !== 'link') return r === true;
  // FORGOT IT: whoever can unlock Windows itself (finger, face, Windows PIN) owns this laptop -
  // that proves it is you, and a new password is set with nothing lost. There is NO wipe option:
  // one wrong click must never delete the list and the picture.
  if (!(await window.desktop?.helloAvailable?.().catch(() => false))) {
    await confirmSheet('Set up Windows Hello first', 'The password can only be reset by proving it is you with Windows Hello - your fingerprint, your face or your Windows PIN. Turn it on in Windows Settings → Accounts → Sign-in options, then come back here.', 'OK');
    return false;
  }
  // First a choice you can see - then Windows asks.
  const go = await openSheet((el, close) => {
    el.innerHTML = `<div class="eyebrow">ACCOUNTABILITY MIRROR</div><h2>Forgot the password?</h2>
      <p class="muted">Prove it is you the way you unlock Windows, then set a new password. Your list and your picture stay.</p>
      <div class="mp-lockopts"><button class="mp-lockopt" data-k="hello"><b>Fingerprint, face or Windows PIN</b><span>Windows Hello asks for a moment - the app steps aside and comes back.</span></button></div>
      <div class="actions"><button class="btn ghost" data-k="">Cancel</button></div>`;
    el.querySelectorAll('[data-k]').forEach(x => x.onclick = () => close(x.dataset.k === 'hello'));
  }, { width: 500 });
  if (!go) return false;
  if (!(await window.desktop.helloVerify('Reset the Accountability Mirror password'))) { toast('Not verified - nothing changed'); return false; }
  update(x => { x.mirror.lock = null; }, { silent: true });
  await setPasswordSheet();
  return true;
}

async function setPasswordSheet() {
  const { chooseSecret } = await import('../lockpage.js');
  const password = await chooseSecret({
    eyebrow: 'ACCOUNTABILITY MIRROR', min: 4,
    body: 'At least 4 characters. It is asked every time the Mirror is opened - forget it, and the list and the photo have to be wiped to get back in.'
  });
  if (password == null) return false;
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await kdf(password, salt);
  update(x => { x.mirror.lock = { hash, salt }; }, { silent: true });
  toast('Mirror password saved');
  return true;
}

/** How the Mirror opens: fingerprint or face (Windows Hello), its own password, or nothing. */
async function managePassword(redraw) {
  const hello = await window.desktop?.helloAvailable?.().catch(() => false);
  const cur = helloLock() ? 'hello' : mirror().lock?.hash ? 'password' : 'none';
  const pick = await openSheet((el, close) => {
    const opt = (k, t, sub, off) => `<button class="mp-lockopt ${k === cur ? 'on' : ''}" data-k="${k}" ${off ? 'disabled' : ''}><b>${t}</b><span>${sub}</span></button>`;
    el.innerHTML = `<div class="eyebrow">ACCOUNTABILITY MIRROR</div><h2>Lock this page</h2><div class="mp-lockopts">
      ${opt('hello', 'Fingerprint or face', hello ? 'Windows Hello - your finger, your face or your Windows PIN.' : 'Windows Hello is not set up on this laptop (Settings → Accounts → Sign-in options).', !hello)}
      ${opt('password', 'Password', 'Its own password, asked every time. Forget it and the list and photo are wiped.')}
      ${opt('none', 'No lock', 'Anyone at this laptop can open it.')}</div>`;
    el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => close(b.dataset.k));
  }, { width: 520 });
  if (!pick || pick === cur && pick !== 'password') return;
  if (locked() && !(await askPassword({ forgot: false }))) return;
  if (pick === 'hello') {
    if (!(await window.desktop.helloVerify('Lock the Mirror with Windows Hello'))) return toast('Not verified - nothing changed');
    update(x => { x.mirror.lock = { kind: 'hello' }; }, { silent: true }); toast('The Mirror now opens with your fingerprint or face');
  } else if (pick === 'password') await setPasswordSheet();
  else { update(x => { x.mirror.lock = null; }, { silent: true }); toast('Mirror lock removed'); }
  redraw();
}

export async function openMirror() {
  if (locked() && !(await askPassword())) return;
  showMirror();
}

function showMirror() {
  let tick = null;
  openScreen((el, close) => {
    let explained = false;
    const draw = () => {
      const m = mirror();
      el.innerHTML = `${isPro() ? '<button class="btn mp-evo" data-act="evo" title="Progress photos, cut into a film">EVOLVE</button>' : ''}<div class="mirror-page">
        <div class="mp-explain ${explained ? 'on' : ''}">${esc(EXPLAIN)}</div>
        <h1 class="mp-title press" data-act="title">ACCOUNTABILITY MIRROR</h1>
        <div class="mp-grid">
          <div class="mp-col">
            <div class="mp-frame ${m.mediaUri ? 'has' : ''}" data-rise style="--ar:${m.mediaUri && m.ratio ? Math.max(0.3, Math.min(3.2, m.ratio)) : 0.75}">${frameHtml(m)}</div>
            ${m.mediaUri ? `<div class="row-between mp-frame-ctl">
                ${m.video ? `<button class="textbtn" data-act="audio">Audio ${m.audio ? 'on' : 'off'}</button>` : '<span></span>'}
                <button class="textbtn" data-act="media">Change it</button>
                <button class="textbtn" data-act="delmedia">Delete ${m.video ? 'video' : 'photo'}</button></div>` : ''}
          </div>
          <div class="mp-col">
            <div class="card pad mp-clean" data-rise>${cleanHtml(m)}</div>
            <div class="card pad mp-shit" data-rise>
              <div class="row-between"><div class="eyebrow">YOUR SHIT</div><button class="btn solid mp-add" data-act="add">+ Add</button></div>
              <div class="mp-list">${m.items.length ? m.items.map((t, i) => `<button class="mp-item" data-i="${i}"><span class="sign">-</span><span class="txt">${esc(t)}</span></button>`).join('') : '<div class="muted small">What are you avoiding? Write it down. Seeing it is the first hit.</div>'}</div>
            </div>
          </div>
        </div>
        <div class="mp-foot">
          <button class="mp-lockpill ${locked() ? 'on' : ''}" data-act="lock">${helloLock() ? 'LOCK · FINGERPRINT / FACE' : m.lock?.hash ? 'LOCK · PASSWORD' : 'LOCK · OFF'}</button>
          <button class="btn big solid mp-escape" data-act="escape">ESCAPE FROM TRUTH</button>
        </div></div>`;

      // The frame takes the shape of the photo or video - 3:4, 9:16, 16:9, 2.39:1 - nothing is cut.
      const media = el.querySelector('.mp-frame img, .mp-frame video');
      if (media) {
        const fit = () => { const w = media.naturalWidth || media.videoWidth, h = media.naturalHeight || media.videoHeight; if (!w || !h) return; const r = Math.round(w / h * 1000) / 1000;
          el.querySelector('.mp-frame').style.setProperty('--ar', Math.max(0.3, Math.min(3.2, r))); if (Math.abs((mirror().ratio || 0) - r) > 0.01) update(x => { x.mirror.ratio = r; }, { silent: true }); };
        media.addEventListener(media.tagName === 'VIDEO' ? 'loadedmetadata' : 'load', fit); if (media.complete || media.readyState >= 1) fit();
      }
      const act = (k, fn) => el.querySelectorAll(`[data-act="${k}"]`).forEach(b => { b.onclick = fn; });
      act('title', () => { explained = !explained; el.querySelector('.mp-explain').classList.toggle('on', explained); play('swish'); });
      act('escape', close);
      act('evo', () => { play('tap'); openEvolution({ back: showMirror }); });
      act('lock', () => managePassword(draw));
      act('info', () => openSheet((sh, c) => {
        sh.innerHTML = `<div class="eyebrow">YOU HAVE BEEN FREE FOR</div><p class="mp-info">${esc(CLEAN_EXPLAIN)}</p><div class="actions"><button class="btn solid">Close</button></div>`;
        sh.querySelector('button').onclick = () => c();
      }, { width: 560 }));
      act('start', () => { update(x => { if (!(x.mirror.clean.startedAt > 0)) x.mirror.clean.startedAt = Date.now(); }, { silent: true }); play('check'); draw(); });
      act('relapse', async () => {
        const run = fmt(elapsed(mirror()));
        if (!(await confirmSheet('Reset the count to zero?', `You reached ${run}. This puts the counter back to zero. Your best run is kept, and the count starts again from zero when you press START THE COUNT. Honest is the only way this number is worth anything.`, 'Yes, back to zero'))) return;
        update(x => {
          const c = x.mirror.clean;
          c.bestMs = Math.max(c.bestMs || 0, elapsed(x.mirror));
          c.relapses = (c.relapses || 0) + 1;
          // the break history (Pro): run start -> the moment it was broken, synced as cleanHistory
          if (c.startedAt > 0) x.prefs.cleanHistory = { ...(x.prefs.cleanHistory || {}), [c.startedAt]: Date.now() };
          c.startedAt = 0;
        });
        draw();
        shake(el.querySelector('#mc-value'));
      });
      act('history', () => {
        if (!requirePro('The break history is part of Pro.')) return;
        // newest first: [run start, broken at]
        const h = Object.entries(getState().prefs.cleanHistory || {}).map(([x, y]) => [+x, +y]).filter(([x, y]) => y > x).sort((p, q) => q[1] - p[1]);
        const runs = h.map(([x, y]) => y - x), longest = Math.max(1, ...runs, elapsed(mirror()));
        const avg = runs.length ? runs.reduce((p, q) => p + q, 0) / runs.length : 0;
        const loc = dateLocale();
        const d = t => new Date(t).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' });
        const tm = t => new Date(t).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
        const now = mirror().clean.startedAt > 0
          ? `<div class="mh-row now" style="--i:0"><div class="mh-when"><b>Now</b><span><i>since</i> ${esc(d(mirror().clean.startedAt))}</span></div><div class="mh-bar"><i style="--w:${(elapsed(mirror()) / longest * 100).toFixed(1)}%"></i></div><div class="mh-run">${esc(fmtShort(elapsed(mirror())))}</div></div>` : '';
        openSheet((sh, c) => {
          sh.innerHTML = `<div class="mh">
            <div class="eyebrow">BROKEN STREAKS</div>
            <div class="mh-stats">
              <div><b>${runs.length}</b><span>${runs.length === 1 ? 'break' : 'breaks'}</span></div>
              <div><b>${esc(runs.length ? fmtShort(Math.max(...runs)) : '-')}</b><span>longest run</span></div>
              <div><b>${esc(runs.length ? fmtShort(avg) : '-')}</b><span>average run</span></div>
            </div>
            <div class="mh-list">${now}${h.length ? h.map(([x, y], i) => `<div class="mh-row" style="--i:${i + 1}">
                <div class="mh-when"><b>${esc(d(y))}</b><span>${esc(tm(y))} · <i>clean since</i> ${esc(d(x))}</span></div>
                <div class="mh-bar"><i style="--w:${((y - x) / longest * 100).toFixed(1)}%"></i></div>
                <div class="mh-run">${esc(fmtShort(y - x))}</div></div>`).join('') : '<div class="mh-empty">No broken streak yet.<br>Keep it that way.</div>'}</div>
            <div class="actions"><button class="btn solid">Close</button></div></div>`;
          sh.querySelector('.actions button').onclick = () => c();
        }, { width: 620 });
      });
      act('media', async () => {
        if (!window.desktop) return toast('Photos work in the installed app');
        const r = await window.desktop.pickMedia();
        if (r) { update(x => { x.mirror.mediaUri = r.uri; x.mirror.video = !!r.video; x.mirror.ratio = null; }, { silent: true }); draw(); }
      });
      act('delmedia', async () => {
        if (await confirmSheet('Delete photo?', 'The frame goes back to empty.')) { update(x => { x.mirror.mediaUri = null; x.mirror.video = false; }, { silent: true }); draw(); }
      });
      act('audio', () => { update(x => { x.mirror.audio = !x.mirror.audio; }, { silent: true }); draw(); });
      act('add', () => openSheet((sh, c) => {
        sh.innerHTML = `<h2>Add your shit</h2><input class="field" id="mi" autofocus maxlength="160" placeholder="What you are avoiding">
          <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">CREATE</button></div>`;
        const make = () => {
          const v = sh.querySelector('#mi').value.trim();
          if (v) { update(x => { x.mirror.items.push(v); }, { silent: true }); play('tap'); }
          c(); draw();
        };
        sh.querySelector('[data-v="1"]').onclick = make;
        sh.querySelector('[data-v="0"]').onclick = () => c();
        sh.querySelector('#mi').onkeydown = e => { if (e.key === 'Enter') make(); };
      }, { width: 520 }));
      el.querySelectorAll('.mp-item').forEach(row => row.onclick = () => crossOff(row, draw));
    };
    draw();
    tick = setInterval(() => {
      const v = el.querySelector('#mc-value');
      if (!v || !v.isConnected) return clearInterval(tick);
      if (mirror().clean.startedAt > 0) v.textContent = fmt(elapsed(mirror()));
    }, 1000);
  }, { onClose: () => clearInterval(tick) });
}

/** The phone's permanentlyRemove: a hit, a strike, the message for three seconds, then the fold. */
function crossOff(row, redraw) {
  if (row.classList.contains('gone')) return;
  row.classList.add('gone');
  const txt = row.querySelector('.txt');
  const text = txt.textContent;
  row.querySelector('.sign').textContent = '+';
  txt.classList.add('struck');
  play('check');
  const finish = () => {
    update(x => { const i = x.mirror.items.indexOf(text); if (i >= 0) x.mirror.items.splice(i, 1); }, { silent: true });
    redraw();
  };
  setTimeout(() => {
    txt.classList.remove('struck');
    txt.textContent = REMOVED;
    txt.classList.add('msg');
    setTimeout(() => {
      if (!motionOn()) return finish();
      row.style.height = row.offsetHeight + 'px';
      row.getBoundingClientRect();
      row.classList.add('fold');
      setTimeout(finish, 320);
    }, 3000);
  }, motionOn() ? 420 : 0);
}
