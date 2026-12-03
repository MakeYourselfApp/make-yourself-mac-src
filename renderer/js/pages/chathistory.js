// HISTORY - everything the journal holds besides plain words, in one place. The phone's
// ChatHistoryActivity (the chat's "shared media" page), opened from Aurelius' "+" menu.
//
// FOUR SHELVES, one per kind of thing the chat can hold: MEDIA (photos and clips, a grid),
// VIDEO NOTES (the round ones recorded in the chat), VOICE and LINKS, under the app's own
// segmented control - a white thumb that slides. Each shelf is newest first and split by month,
// because this page is for finding something old.
//
// It reads the chat and changes nothing. A photo or clip opens in the viewer, with the arrows
// walking its whole shelf. A VOICE NOTE PLAYS WHERE IT LIES: its mark is the chat's own five-line
// meter and a click wakes it. The arrow on a voice note, a click on a link and a right-click on
// any picture go BACK TO THE CHAT at that message, which lights up the way a search hit does.
import { getState } from '../store.js';
import { esc, toast } from '../ui.js';
import { openScreen } from '../screen.js';
import { openViewer } from '../viewer.js';
import { Wave, analyserFor } from '../wave.js';
import { play } from '../sound.js';
import { motionOn } from '../motion.js';

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = n => String(n).padStart(2, '0');
const monthOf = ms => { const d = new Date(ms); return `${LONG_MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const dayOf = ms => { const d = new Date(ms); return `${d.getDate()} ${SHORT[d.getMonth()]}, ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const isImg = mime => (mime || '').startsWith('image/');
const isVid = mime => (mime || '').startsWith('video/');
const isAud = mime => (mime || '').startsWith('audio/');
/** A file this laptop can actually open: its own recording, or one that came down from the cloud. */
const playable = uri => /^(media:|https:|blob:)/.test(uri || '');

/** The four shelves, newest first. */
function load() {
  const media = [], notes = [], voice = [], links = [];
  const messages = [...getState().messages].sort((a, b) => b.createdAt - a.createdAt);
  for (const m of messages) {
    const files = m.mediaGroup?.length ? m.mediaGroup.map(g => ({ uri: g.uri, mime: g.mime, round: !!g.isRecordedInAppVideo }))
      : m.mediaUri ? [{ uri: m.mediaUri, mime: m.mediaMime || '', round: m.kind === 'video-note' || !!m.isRecordedInAppVideo }]
        : m.phoneMedia?.uri ? [{ uri: m.phoneMedia.uri, mime: m.phoneMedia.mime || '', round: !!m.phoneMedia.video && m.kind === 'video-note' }] : [];
    for (const f of files) {
      if (!playable(f.uri)) continue;
      const e = { id: m.id, at: m.createdAt, uri: f.uri, mime: f.mime };
      if (isAud(f.mime)) voice.push({ ...e, title: m.audioTitle || m.text || 'Voice message', note: m.audioDescription || '', duration: m.duration || '' });
      else if (isVid(f.mime) && f.round) notes.push(e);
      else if (isImg(f.mime) || isVid(f.mime)) media.push(e);
    }
    for (const hit of (m.text || '').match(URL_RE) || []) links.push({ id: m.id, at: m.createdAt, title: hit.replace(/[.,);]+$/, ''), note: m.text });
  }
  return [
    { label: 'Media', kind: 'tile', empty: 'No photos or videos yet.', items: media },
    { label: 'Video notes', kind: 'round', empty: 'No video notes yet. Click the round button in the chat to record one.', items: notes },
    { label: 'Voice', kind: 'voice', empty: 'No voice notes yet.', items: voice },
    { label: 'Links', kind: 'link', empty: 'No links yet.', items: links }
  ];
}

/** The items of a shelf with a heading in front of every new month. */
function byMonth(items, row) {
  let last = '', out = '', open = false;
  items.forEach((e, i) => {
    const month = monthOf(e.at);
    if (month !== last) { out += `${open ? '</div>' : ''}<div class="ch-month">${esc(month)}</div><div class="ch-group">`; open = true; last = month; }
    out += row(e, i);
  });
  return out + (open ? '</div>' : '');
}

/** onJump(messageId) runs after the page has closed - the chat scrolls to that message. */
export function openChatHistory({ onJump, shelf = null } = {}) {
  const shelves = load();
  let current = shelf ?? Math.max(0, shelves.findIndex(s => s.items.length));
  let playing = null;      // { audio, wave, row }
  let closeScreen = () => {};

  const stopVoice = () => {
    if (!playing) return;
    playing.audio.pause(); playing.wave.stop(); playing.row.classList.remove('playing');
    playing.row.querySelector('.ch-fill').style.width = '0';
    cancelAnimationFrame(playing.raf);
    playing = null;
  };
  const back = id => { stopVoice(); closeScreen(); setTimeout(() => onJump?.(id), 60); };

  closeScreen = openScreen((el, close) => {
    el.closest('.screen').classList.add('ch-screen');
    const total = shelves.reduce((n, s) => n + s.items.length, 0);
    const oldest = Math.min(...shelves.flatMap(s => s.items.map(e => e.at)));
    const since = total ? (() => { const d = new Date(oldest); return `${d.getDate()} ${SHORT[d.getMonth()]} ${d.getFullYear()}`; })() : '';
    el.innerHTML = `<div class="ch">
      <div class="ch-head" data-rise><h1 data-close-title>History</h1><div class="ch-sub">${total ? `${total} ${total === 1 ? 'item' : 'items'} · since ${since}` : 'Nothing here yet'}</div></div>
      <div class="ch-seg" data-rise><i class="ch-thumb"></i>${shelves.map((s, i) => `<button data-shelf="${i}">${esc(s.label)}${s.items.length ? `<span>${s.items.length}</span>` : ''}</button>`).join('')}</div>
      <div class="ch-shelf" data-rise><div class="ch-track">${shelves.map(() => '<div class="ch-pane"></div>').join('')}</div></div></div>`;
    const seg = el.querySelector('.ch-seg'), thumb = el.querySelector('.ch-thumb'), track = el.querySelector('.ch-track');
    const panes = [...track.children], built = [];

    // THE SHELVES ARE PAGES ON ONE TRACK, like the app's own pages: all four stand side by side,
    // each built once, and a switch only slides the track. Nothing is rebuilt while it moves.
    function ensure(i) { if (!built[i]) { built[i] = true; build(panes[i], shelves[i]); } }
    function show(i, animate = true) {
      stopVoice();
      current = i;
      ensure(i);
      thumb.style.width = `${100 / shelves.length}%`;
      thumb.style.transform = `translateX(${i * 100}%)`;
      seg.querySelectorAll('[data-shelf]').forEach((b, k) => b.classList.toggle('on', k === i));
      panes.forEach((p, k) => { p.inert = k !== i; });
      const move = animate && motionOn();
      track.style.transition = move ? '' : 'none';
      track.style.transform = `translateX(${-i * 100}%)`;
      if (move) play('tap');
    }

    // A clip is only fetched (for its first frame) once its tile has scrolled into view.
    const lazy = new IntersectionObserver(hits => hits.forEach(h => {
      if (!h.isIntersecting) return;
      lazy.unobserve(h.target);
      h.target.src = h.target.dataset.src;
    }), { rootMargin: '300px' });

    function build(pane, s) {
      if (!s.items.length) pane.innerHTML = `<div class="ch-empty">${esc(s.empty)}</div>`;
      else if (s.kind === 'tile' || s.kind === 'round') {
        pane.innerHTML = `<div class="ch-tiles ${s.kind}">${byMonth(s.items, (e, k) => `<button class="ch-tile press" data-i="${k}" title="${esc(dayOf(e.at))} · right-click: show in chat">${isVid(e.mime)
          ? `<video data-src="${esc(e.uri)}#t=0.1" preload="metadata" muted></video>${s.kind === 'round' ? '' : '<span class="ch-play">▶</span>'}` : `<img src="${esc(e.uri)}" loading="lazy" decoding="async" alt="">`}</button>`)}</div>`;
        pane.querySelectorAll('video').forEach(v => lazy.observe(v));
        pane.querySelectorAll('.ch-tile').forEach(t => {
          const k = +t.dataset.i;
          // Back from the viewer returns to this shelf, not to the chat.
          t.onclick = () => openViewer(s.items.map(e => ({ uri: e.uri, mime: e.mime })), k, { back: () => openChatHistory({ onJump, shelf: current }) });
          t.oncontextmenu = ev => { ev.preventDefault(); back(s.items[k].id); };
        });
      } else if (s.kind === 'voice') {
        pane.innerHTML = `<div class="ch-rows">${byMonth(s.items, (e, k) => `<div class="ch-row ch-voice" data-i="${k}">
          <button class="ch-row-main press"><canvas class="ch-wave"></canvas><span class="ch-words"><b>${esc(e.title)}</b>${e.note ? `<small>${esc(e.note)}</small>` : ''}</span><span class="ch-when">${esc(e.duration ? `${e.duration} · ` : '')}${esc(dayOf(e.at))}</span></button>
          <button class="ch-go press" title="Show in chat">→</button><i class="ch-fill"></i><audio src="${esc(e.uri)}" preload="none" crossorigin="anonymous"></audio></div>`)}</div>`;
        pane.querySelectorAll('.ch-voice').forEach(row => {
          const e = s.items[+row.dataset.i];
          const audio = row.querySelector('audio'), wave = new Wave(row.querySelector('.ch-wave'), { compact: true });
          row.querySelector('.ch-go').onclick = () => back(e.id);
          row.querySelector('.ch-row-main').onclick = () => {
            if (playing?.row === row) return stopVoice();
            stopVoice();
            wave.followAudio(audio);
            audio.currentTime = 0;
            audio.play().catch(() => { stopVoice(); toast('This recording cannot be played here'); });
            row.classList.add('playing');
            const me = playing = { audio, wave, row, raf: 0 };
            const fill = row.querySelector('.ch-fill');
            const tick = () => { if (playing !== me) return; fill.style.width = `${audio.duration && isFinite(audio.duration) ? audio.currentTime / audio.duration * 100 : 0}%`; me.raf = requestAnimationFrame(tick); };
            me.raf = requestAnimationFrame(tick);
            audio.onended = () => { if (playing === me) stopVoice(); };
          };
        });
      } else {
        pane.innerHTML = `<div class="ch-rows">${byMonth(s.items, (e, k) => `<div class="ch-row" data-i="${k}">
          <button class="ch-row-main press" title="Show in chat"><span class="ch-words"><b>${esc(e.title)}</b>${e.note && e.note !== e.title ? `<small>${esc(e.note.slice(0, 160))}</small>` : ''}</span><span class="ch-when">${esc(dayOf(e.at))}</span></button>
          <button class="ch-go press" title="Open in the browser">↗</button></div>`)}</div>`;
        pane.querySelectorAll('.ch-row').forEach(row => {
          const e = s.items[+row.dataset.i];
          row.querySelector('.ch-row-main').onclick = () => back(e.id);
          row.querySelector('.ch-go').onclick = () => { const url = /^https?:/i.test(e.title) ? e.title : `https://${e.title}`; window.open(url, '_blank'); };
        });
      }
    }
    // Resting the pointer on a shelf's name opens it (Settings > Behavior "Open pages on hover").
    seg.querySelectorAll('[data-shelf]').forEach(b => {
      const i = +b.dataset.shelf;
      let dwell = 0;
      b.onclick = () => { clearTimeout(dwell); if (i !== current) show(i); };
      b.onpointerenter = () => {
        if (getState().prefs.navHover === false || i === current) return;
        clearTimeout(dwell);
        dwell = setTimeout(() => { if (i !== current) show(i); }, 90);
      };
      b.onpointerleave = () => clearTimeout(dwell);
    });
    // A two-finger sweep sideways walks the shelves too (one shelf per sweep).
    let swept = 0, sweptAt = 0;
    el.addEventListener('wheel', ev => {
      if (Math.abs(ev.deltaX) <= Math.abs(ev.deltaY)) return;
      ev.preventDefault();
      const now = Date.now();
      if (now - sweptAt < 500) return;
      swept += getState().prefs.swipeClassic ? -ev.deltaX : ev.deltaX;
      if (Math.abs(swept) < 60) return;
      const to = current + Math.sign(swept);
      swept = 0;
      if (to < 0 || to >= shelves.length) return;
      sweptAt = now;
      show(to);
    }, { passive: false });
    // ← / → walk the shelves, like a finger crossing the four sectors on the phone.
    el.tabIndex = -1;
    el.onkeydown = ev => {
      if (ev.key === 'ArrowRight' && current < shelves.length - 1) show(current + 1);
      if (ev.key === 'ArrowLeft' && current > 0) show(current - 1);
    };
    show(current, false);
    // The other shelves are built one by one once the page has opened, before anyone asks for them.
    shelves.forEach((_s, i) => setTimeout(() => { if (track.isConnected) ensure(i); }, 600 + i * 120));
    setTimeout(() => el.focus({ preventScroll: true }), 80);
  }, { onClose: stopVoice });
}
