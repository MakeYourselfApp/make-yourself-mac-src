// Aurelius - the journal. Text, photos, voice notes and round video notes from the webcam,
// newest at the bottom, date on the left and the entry on the right, like the phone.
import { Wave, analyserFor, analyserForStream } from '../../wave.js';
import { getState, update, uid, onAnyChange } from '../../store.js';
import { esc, fmtDate, toast, toastAction, confirmSheet, openSheet, popMenu, listSheet, promptSheet, MONTHS } from '../../ui.js';
import { isPro, requirePro, FREE } from '../../pro.js';
import { openScreen } from '../../screen.js';
import { openViewer } from '../../viewer.js';
import { openChatHistory } from '../chathistory.js';
import { block, page as newPage, T } from './ideas-model.js';
import { play } from '../../sound.js';
import { spin, popIn, motionOn } from '../../motion.js';
import * as keys from '../../shortcuts.js';
import { tombstone } from '../../sync.js';
import { plainMp4 } from '../../mp4fix.js';

let recorder = null;       // { rec, chunks, kind, stream, startedAt, timer }
let journalRoot = null, ctrlF = false;

/**
 * A video note's still: one frame picked "at random" from its id, so the phone
 * (DisciplineChatAdapter.posterAtMs - keep the two the same) shows the very same one.
 * Somewhere between 15% and 85% of its length.
 */
export function posterAt(id, ms) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return ms * (0.15 + 0.7 * ((h >>> 0) % 1000) / 1000);
}
// Notes recorded here before 1.0.81 were saved the way the camera sees (not mirrored) and flipped
// only on screen. Since then the mirror is in the file itself, as on the phone.
const BAKED_SINCE = 1792227000000;   // 2026-10-17 ~10:50 (Warsaw), when 1.0.81 started baking it in
const flipOld = m => m.createdAt < BAKED_SINCE && !String(getState().sync?.media?.[m.mediaUri] || 'l_').startsWith('p_');

const isImg = mime => (mime || '').startsWith('image/');
const isVid = mime => (mime || '').startsWith('video/');

/** Every picture and clip this laptop can open, message by message - what a tile opens into. */
function mediaOf(m) {
  if (m.mediaGroup?.length) return m.mediaGroup.map(g => ({ uri: g.uri, mime: g.mime }));
  if (m.mediaUri && (isImg(m.mediaMime) || (isVid(m.mediaMime) && m.kind !== 'video-note'))) return [{ uri: m.mediaUri, mime: m.mediaMime }];
  if (m.phoneMedia && /^https:/.test(m.phoneMedia.uri || '') && isImg(m.phoneMedia.mime)) return [{ uri: m.phoneMedia.uri, mime: m.phoneMedia.mime }];
  return [];
}
const allMedia = () => getState().messages.flatMap(mediaOf);

/** A photo of this laptop's as a small copy (main.js media://name?w=) - the viewer opens the full one. */
const small = uri => (/^media:\/\/[^?]+\.(jpe?g|png)$/i.test(uri || '') ? uri + '?w=720' : uri);

function tileHtml(g, i, msgId) {
  return isVid(g.mime)
    ? `<div class="j-tile vid press" data-view="${msgId}" data-i="${i}"><video data-src="${esc(g.uri)}#t=0.1" preload="none" muted></video><span class="j-tile-play">▶</span></div>`
    : `<img class="j-tile press" src="${esc(small(g.uri))}" loading="lazy" decoding="async" data-view="${msgId}" data-i="${i}" alt="">`;
}

function mediaHtml(m) {
  // Several photos / clips sent at once: one message, a grid of tiles (the phone's grouped media).
  if (m.mediaGroup?.length) {
    return `<div class="j-grid n${Math.min(m.mediaGroup.length, 4)}">${m.mediaGroup.map((g, i) => tileHtml(g, i, m.id)).join('')}</div>`;
  }
  // A photo, voice note or video recorded on the phone lives on the phone; its text syncs.
  if (m.phoneMedia) {
    const p = m.phoneMedia;
    if (/^https:/.test(p.uri || '') && (p.mime || '').startsWith('image/')) return `<img class="j-img press" src="${esc(p.uri)}" loading="lazy" decoding="async" data-view="${m.id}" data-i="0" alt="">`;
    const what = p.video || (p.mime || '').startsWith('video/') ? 'Video' : (p.mime || '').startsWith('audio/') || m.audioTitle ? 'Voice note' : p.count > 1 ? `${p.count} photos` : 'Photo';
    // loading = the file is in the cloud and on its way down (sync.js wantMedia).
    return `<div class="j-phone-media"><span class="dot"></span>${p.loading ? `Downloading ${what.toLowerCase()}…` : `${what} on your phone`}${m.audioTitle ? ` · ${esc(m.audioTitle)}` : ''}</div>`;
  }
  if (!m.mediaUri) return '';
  if (isImg(m.mediaMime)) return `<img class="j-img press" src="${esc(small(m.mediaUri))}" loading="lazy" decoding="async" data-view="${m.id}" data-i="0" alt="">`;
  if (m.kind === 'video-note') return `<div class="j-vnote press${flipOld(m) ? ' flip' : ''}" data-play="${m.id}"><video data-src="${esc(m.mediaUri)}" preload="none" playsinline></video><span class="j-dur">${esc(m.duration || '')}</span></div>`;
  if (isVid(m.mediaMime)) return `<div class="j-grid n1">${tileHtml({ uri: m.mediaUri, mime: m.mediaMime }, 0, m.id)}</div>`;
  if ((m.mediaMime || '').startsWith('audio/')) {
    // The phone's voice message: the small five-line meter, "Voice message" (or its title) and the
    // length; the meter moves with the sound while it plays and a scrub bar opens under it.
    // Double-click the name to rename it or give it a description (onAudioTitleClicked).
    return `<div class="j-audio" data-play="${m.id}">
      <div class="j-audio-row"><canvas class="j-wavec"></canvas><span class="j-audio-title">${esc(m.audioTitle || 'Voice message')}</span><span class="j-dur">${esc(m.duration || '')}</span></div>
      ${m.audioDescription ? `<div class="j-audio-desc">${esc(m.audioDescription)}</div>` : ''}
      <div class="j-scrub" aria-label="Seek"><span class="j-scrub-fill"></span><span class="j-scrub-knob"></span></div>
      <audio src="${esc(m.mediaUri)}" preload="${m.duration ? 'none' : 'metadata'}" crossorigin="anonymous"></audio></div>`;
  }
  return '';
}

const isAudioMsg = m => (m.mediaMime || '').startsWith('audio/') || (m.phoneMedia && (m.phoneMedia.mime || '').startsWith('audio/'));

function messageHtml(m) {
  // Nothing about the selection in here: a row is rebuilt only when its HTML changes (renderList),
  // and ticking a message must not reload its photo.
  return `<div class="j-msg ${m.isPinned ? 'pinned' : ''}" data-id="${m.id}">
      <span class="j-check"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><div class="j-time">${fmtDate(m.createdAt)}</div>
      <div class="j-body">${mediaHtml(m)}${m.text && !(isAudioMsg(m) && m.text === m.audioTitle) ? `<div class="j-text">${esc(m.text).replace(/\n/g, '<br>')}</div>` : ''}</div>
      <div class="j-actions"><button data-edit="${m.id}" title="Edit">EDIT</button><button data-pin="${m.id}" title="${m.isPinned ? 'Unpin' : 'Pin'}">${m.isPinned ? 'UNPIN' : 'PIN'}</button><button data-more="${m.id}" title="More">⋯</button></div>
    </div>`;
}

// ---------- Selection (the phone's hold-to-select + selection bar) ----------
let sel = null;          // Set of message ids while selecting, else null

function startSelect(root, id) { sel = new Set(id ? [id] : []); renderList(root, { scroll: false }); drawSelBar(root); }
function toggleSel(root, id) {
  if (!sel) return startSelect(root, id);
  if (sel.has(id)) sel.delete(id); else sel.add(id);
  if (!sel.size) return endSelect(root);
  root.querySelector(`.j-msg[data-id="${id}"]`)?.classList.toggle('selected', sel.has(id));
  drawSelBar(root);
}
function endSelect(root) { sel = null; renderList(root, { scroll: false }); drawSelBar(root); }
const selected = () => getState().messages.filter(m => sel?.has(m.id)); // chat order, not tap order

function drawSelBar(root) {
  const bar = root.querySelector('.j-selbar'), journal = root.querySelector('.journal');
  const was = journal.classList.contains('selecting');
  if (was !== !!sel) {
    // The wave: each row waits a little longer the further it is from the one that was held.
    const rows = [...root.querySelectorAll('.j-list .j-msg')];
    const from = Math.max(0, rows.findIndex(n => n.classList.contains('selected')));
    const box = root.querySelector('.j-list').getBoundingClientRect();
    rows.forEach((n, i) => {
      const r = n.getBoundingClientRect();
      const seen = r.bottom > box.top && r.top < box.bottom;
      n.style.setProperty('--d', seen ? Math.min(Math.abs(i - from) * 32, 360) : 0);
    });
  }
  if (!sel) { journal.classList.remove('selecting'); return; }   // the bar slides away with its buttons still on it
  const old = +(bar.querySelector('.j-sel-count b')?.textContent || 0);
  bar.innerHTML = `<span class="j-sel-count"><b>${sel.size}</b> selected</span>
    <button class="chip press" data-s="cancel">Cancel</button>
    <span class="grow"></span>
    <button class="chip press" data-s="page">To page</button>
    <button class="chip press" data-s="copy">Copy</button>
    <button class="chip press" data-s="save">Save</button>
    <button class="chip press danger" data-s="delete">Delete</button>`;
  bar.querySelectorAll('[data-s]').forEach(b => b.onclick = () => selAction(root, b.dataset.s));
  if (!was) {
    // It takes the message bar's own place (laid over it), so nothing above it moves.
    const jb = root.querySelector('.j-bar');
    bar.style.top = '0px'; bar.style.bottom = 'auto'; bar.style.minHeight = `${jb.offsetHeight}px`;
    const zoom = bar.getBoundingClientRect().height / bar.offsetHeight || 1;   // the page zoom scales the rects
    bar.style.top = `${(jb.getBoundingClientRect().top - bar.getBoundingClientRect().top) / zoom + 18}px`;   // + its own resting 18px drop
    void bar.offsetWidth; journal.classList.add('selecting');
  }   // laid out first, so its buttons rise in
  else if (old !== sel.size) bar.querySelector('.j-sel-count b').animate([{ transform: `translateY(${old < sel.size ? 60 : -60}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
}

async function selAction(root, what) {
  const list = selected();
  if (what === 'cancel' || !list.length) return endSelect(root);
  if (what === 'page') return sendToPage(root, list);
  if (what === 'copy') {
    // The phone's Share: on the laptop the text goes to the clipboard, ready to paste anywhere.
    const text = list.map(m => m.text).filter(Boolean).join('\n\n');
    if (!text) return toast('Nothing to copy - pick messages with words in them');
    await navigator.clipboard.writeText(text);
    toast(list.length === 1 ? 'Copied' : `Copied ${list.length} messages`);
    return endSelect(root);
  }
  if (what === 'save') {
    const uris = list.flatMap(m => [m.mediaUri, ...(m.mediaGroup || []).map(g => g.uri)]).filter(u => /^media:/.test(u || ''));
    if (!uris.length) return toast('Nothing to save');
    const n = await window.desktop?.exportMedia(uris);
    if (n === -1 || n === undefined) return;
    toast(n === uris.length ? (n === 1 ? 'Saved to the folder' : `Saved ${n} files`) : `Saved ${n} of ${uris.length}`);
    return endSelect(root);
  }
  if (what === 'delete') {
    const n = list.length;
    if (!(await confirmSheet('Delete Messages', n === 1 ? 'Delete this message?' : `Delete ${n} messages?`))) return;
    const ids = new Set(list.map(m => m.id));
    update(x => { x.messages = x.messages.filter(y => !ids.has(y.id)); ids.forEach(id => tombstone(x, 'journal', id)); }, { silent: true });
    endSelect(root);
  }
}

// ---------- One message: menu, edit, delete ----------
function messageMenu(root, id, at) {
  const m = getState().messages.find(x => x.id === id);
  if (!m) return;
  popMenu(at, `<div class="dp-h">MESSAGE OPTIONS</div>
    <button class="dp-row" data-o="edit">${isAudioMsg(m) ? 'Rename or describe' : 'Edit'}</button>
    <button class="dp-row" data-o="page">Send to a page…</button>
    <button class="dp-row" data-o="select">Select</button>
    ${m.text ? '<button class="dp-row" data-o="copy">Copy text</button>' : ''}
    <button class="dp-row" data-o="pin">${m.isPinned ? 'Unpin' : 'Pin'}</button>
    <button class="dp-row danger" data-o="delete">Delete</button>`, (menu, close) => {
    menu.querySelectorAll('[data-o]').forEach(b => b.onclick = async () => {
      close();
      const o = b.dataset.o;
      if (o === 'edit') editMessage(root, m);
      if (o === 'page') sendToPage(root, [m]);
      if (o === 'select') startSelect(root, m.id);
      if (o === 'copy') { await navigator.clipboard.writeText(m.text); toast('Copied'); }
      if (o === 'pin') togglePin(root, m.id);
      if (o === 'delete') deleteMessage(root, m.id);
    });
  });
}

function togglePin(root, id) {
  const all = getState().messages, cur = all.find(y => y.id === id);
  if (!cur) return;
  // Any message can be pinned - words, photos, clips, voice. Free keeps five.
  if (!cur.isPinned && all.filter(y => y.isPinned).length >= FREE.pinnedMessages
    && !requirePro(`Free pins ${FREE.pinnedMessages} messages. Unpin one, or go Pro.`)) return;
  update(x => { const m = x.messages.find(y => y.id === id); if (m) m.isPinned = !m.isPinned; }, { silent: true });
  renderList(root, { scroll: false });
  play('pop');
}

// ---------- Pinned: one slim line of capsules, and a board with all of them ----------
/** What a pin shows: its openable pictures and clips, and a round video note as one more clip. */
function pinMedia(m) {
  const list = mediaOf(m);
  if (!list.length && m.kind === 'video-note' && m.mediaUri) return [{ uri: m.mediaUri, mime: m.mediaMime || 'video/mp4' }];
  return list;
}
function pinLabel(m) {
  if (isAudioMsg(m)) return `${m.audioTitle || 'Voice message'}${m.duration ? ' · ' + m.duration : ''}`;
  if (m.text) return m.text.replace(/\s+/g, ' ');
  if (m.kind === 'video-note') return `Video note${m.duration ? ' · ' + m.duration : ''}`;
  const media = mediaOf(m), p = m.phoneMedia, n = media.length || p?.count || 1;
  const vids = media.filter(g => isVid(g.mime)).length + (!media.length && (p?.video || isVid(p?.mime)) ? 1 : 0);
  if (n > 1) return `${n} ${vids === n ? 'videos' : vids ? 'photos and videos' : 'photos'}`;
  return vids ? 'Video' : 'Photo';
}
const pinThumb = g => isVid(g.mime)
  ? `<video src="${esc(g.uri)}#t=0.1" preload="metadata" muted playsinline></video>`
  : `<img src="${esc(small(g.uri))}" loading="lazy" decoding="async" alt="">`;
const WAVE_GLYPH = '<span class="jp-wave"><i></i><i></i><i></i><i></i><i></i></span>';

const PIN_WALK = 10;      // the capsule walks the ten newest; the page holds them all
let pinAt = -1;           // which pin the capsule stands on (0 = newest); -1 = not walked yet

function pinsHtml(pinned) {
  if (!pinned.length) return '';
  const newest = [...pinned].reverse(), walk = Math.min(newest.length, PIN_WALK);
  if (pinAt >= walk) pinAt = -1;
  const k = Math.max(0, pinAt), m = newest[k], media = pinMedia(m);
  const lead = media.length
    ? `<span class="jp-stack${m.kind === 'video-note' ? ' round' : ''}">${media.slice(0, 3).map(pinThumb).join('')}${media.length > 3 ? `<b>+${media.length - 3}</b>` : ''}</span>`
    : isAudioMsg(m) ? WAVE_GLYPH : '<i class="jp-pin"></i>';
  // Where he stands among the pins: one dot each (the lit one is this pin), or plain figures
  // once there are too many dots to read.
  const count = pinned.length <= 6
    ? `<span class="jp-dots">${newest.map((_, i) => `<i${i === k ? ' class="on"' : ''}></i>`).join('')}</span>`
    : `<span class="jp-fig">${k + 1}<i>/</i>${pinned.length}</span>`;
  return `<button class="jp-cap press" title="${esc(pinLabel(m).slice(0, 200))}&#10;Click: next pinned message · Hold: all of them">
      ${lead}<span class="jp-text" data-k="${k}">${esc(pinLabel(m).slice(0, 80))}</span>${count}
    </button>`;
}

function wirePins(root, pin) {
  const cap = pin.querySelector('.jp-cap');
  if (!cap) return;
  // ONE CAPSULE: a click goes to the newest pin, the next click to the one before it, and so on
  // round the ten newest. Press and hold (or right-click) opens the page with every pin.
  let hold = 0, held = false;
  cap.onpointerdown = e => {
    if (e.button !== 0) return;
    held = false;
    hold = setTimeout(() => { held = true; openPins(root); }, 380);
  };
  cap.onpointerup = cap.onpointerleave = () => clearTimeout(hold);
  cap.oncontextmenu = e => { e.preventDefault(); clearTimeout(hold); openPins(root); };
  cap.onclick = () => {
    if (held) return;
    const newest = getState().messages.filter(m => m.isPinned).reverse();
    if (!newest.length) return;
    pinAt = (pinAt + 1) % Math.min(newest.length, PIN_WALK);
    jumpTo(root, newest[pinAt].id);
    pin._html = null;
    renderList(root, { scroll: false });
    play('tap');
  };
}

/** Every pin on one page, newest first, set like the chat's photo grid. A click goes to the message. */
function openPins(root) {
  openScreen((el, close) => {
    const draw = () => {
      const pinned = getState().messages.filter(m => m.isPinned).reverse();
      const card = m => {
        const media = pinMedia(m);
        return `<div class="pp-card press" data-id="${m.id}">
            ${media.length ? `<div class="jp-mosaic n${Math.min(media.length, 4)}${m.kind === 'video-note' ? ' round' : ''}">${media.slice(0, 4).map(pinThumb).join('')}${media.length > 4 ? `<b>+${media.length - 4}</b>` : ''}</div>` : ''}
            ${isAudioMsg(m) ? WAVE_GLYPH : ''}
            <div class="pp-text${!media.length && !isAudioMsg(m) && pinLabel(m).length < 90 ? ' big' : ''}">${esc(pinLabel(m).slice(0, 400))}</div>
            <div class="pp-foot"><span>${fmtDate(m.createdAt)}</span><button data-unpin="${m.id}">UNPIN</button></div>
          </div>`;
      };
      el.innerHTML = `<div class="pp">
          <div class="pp-head"><h1 class="pp-title" data-close-title>Pinned</h1><span class="pp-count">${pinned.length}${isPro() ? '' : ` of ${FREE.pinnedMessages}`}</span></div>
          ${pinned.length ? `<div class="pp-grid">${pinned.map(card).join('')}</div>` : '<div class="pp-empty">Nothing pinned. Right-click a message and pin it.</div>'}
        </div>`;
      el.querySelector('[data-close-title]').onclick = close;
      el.querySelectorAll('.pp-card').forEach(c => c.onclick = e => {
        const u = e.target.closest('[data-unpin]');
        if (u) {
          update(x => { const m = x.messages.find(y => y.id === u.dataset.unpin); if (m) m.isPinned = false; }, { silent: true });
          renderList(root, { scroll: false });
          play('whoosh_back');
          return draw();
        }
        close();
        const pinned2 = getState().messages.filter(m => m.isPinned).reverse();
        const at = pinned2.findIndex(m => m.id === c.dataset.id);
        if (at >= 0 && at < PIN_WALK) { pinAt = at; root.querySelector('.j-pinned')._html = null; renderList(root, { scroll: false }); }
        setTimeout(() => jumpTo(root, c.dataset.id), 260);
      });
    };
    draw();
  });
}

/** Three clicks: gone at once, with a moment to take it back (the delete leaves for the phone after it). */
function deleteWithUndo(root, id) {
  const all = getState().messages, at = all.findIndex(m => m.id === id);
  if (at < 0) return;
  const copy = all[at];
  update(x => { x.messages = x.messages.filter(y => y.id !== id); }, { silent: true });
  renderList(root, { scroll: false });
  play('whoosh_back');
  let undone = false;
  toastAction('Deleted · Undo', () => {
    undone = true;
    update(x => { x.messages.splice(Math.min(at, x.messages.length), 0, copy); }, { silent: true });
    renderList(root, { scroll: false });
  });
  setTimeout(() => { if (!undone) update(x => tombstone(x, 'journal', id), { silent: true }); }, 5200);
}

async function deleteMessage(root, id) {
  if (!(await confirmSheet('Delete Message', 'Are you sure you want to delete this message?'))) return;
  update(x => { x.messages = x.messages.filter(y => y.id !== id); tombstone(x, 'journal', id); }, { silent: true });
  renderList(root, { scroll: false });
}

async function editMessage(root, m) {
  if (isAudioMsg(m)) {
    // Edit Voice Message: a name and a description, like the phone.
    const v = await openSheet((el, close) => {
      el.innerHTML = `<h2>Edit Voice Message</h2>
        <input class="field" id="vt" placeholder="Voice message name" value="${esc(m.audioTitle || m.text || 'Voice message')}" autofocus>
        <textarea class="field" id="vd" rows="3" placeholder="Description" style="margin-top:10px">${esc(m.audioDescription || '')}</textarea>
        <div class="actions"><button class="btn ghost" data-v="0">Cancel</button><button class="btn solid" data-v="1">Save</button></div>`;
      el.querySelector('[data-v="0"]').onclick = () => close(null);
      const save = () => close({ t: el.querySelector('#vt').value.trim(), d: el.querySelector('#vd').value.trim() });
      el.querySelector('[data-v="1"]').onclick = save;
      // Enter saves from either field; Shift+Enter is a new line in the description.
      el.querySelectorAll('#vt, #vd').forEach(f => f.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save(); }
      }));
    }, { width: 520 });
    if (!v) return;
    update(x => {
      const y = x.messages.find(q => q.id === m.id); if (!y) return;
      y.audioTitle = v.t || 'Voice message';
      y.audioDescription = v.d || null;
      y.text = y.audioTitle;
    }, { silent: true });
    return renderList(root, { scroll: false });
  }
  const t = await promptSheet('Edit Message', { value: m.text || '', placeholder: 'Edit message', multiline: true });
  if (t === null) return;
  const text = t.trim();
  if (!text && !m.mediaUri && !m.mediaGroup?.length && !m.phoneMedia) return;
  update(x => { const y = x.messages.find(q => q.id === m.id); if (y) y.text = text || null; }, { silent: true });
  renderList(root, { scroll: false });
}

/** Holding one tile of a message with several: that picture, all of them, or select the message. */
async function tileMenu(root, m, i) {
  const n = m.mediaGroup?.length || 1;
  if (n <= 1) return messageMenu(root, m.id, root.querySelector(`.j-msg[data-id="${m.id}"] [data-view]`));
  const k = await listSheet('This one, or all of them?', ['Delete only this one', `Delete all ${n}`, 'Select the message instead'], { danger: [0, 1] });
  if (k === 0) {
    update(x => {
      const y = x.messages.find(q => q.id === m.id); if (!y) return;
      const rest = y.mediaGroup.filter((_, j) => j !== i);
      if (!rest.length && !y.text) { x.messages = x.messages.filter(q => q.id !== m.id); tombstone(x, 'journal', m.id); return; }
      if (rest.length === 1) { y.mediaUri = rest[0].uri; y.mediaMime = rest[0].mime; delete y.mediaGroup; } else y.mediaGroup = rest;
    }, { silent: true });
    renderList(root, { scroll: false });
  }
  if (k === 1) { update(x => { x.messages = x.messages.filter(q => q.id !== m.id); tombstone(x, 'journal', m.id); }, { silent: true }); renderList(root, { scroll: false }); }
  if (k === 2) startSelect(root, m.id);
}

// ---------- Chat -> Daedalus page ----------
function ideaBlocksFor(m) {
  const out = [];
  const text = (m.text || '').trim();
  const audio = isAudioMsg(m);
  if (text && !audio) out.push(/^https?:\/\//.test(text) ? block(T.LINK, { url: text, text }) : block(T.TEXT, { text }));
  const add = (uri, mime, note) => {
    if (isImg(mime)) out.push(block(T.IMAGE, { mediaUri: uri }));
    else if ((mime || '').startsWith('audio/')) out.push(block(T.VOICE, { text: m.audioTitle || 'Voice message', mediaUri: uri, description: m.audioDescription || '' }));
    else if (isVid(mime)) {
      const d = new Date(m.createdAt);
      out.push(block(T.VIDEO, { mediaUri: uri, videoNote: !!note, text: `Video · ${d.getDate()} ${MONTHS[d.getMonth()].charAt(0) + MONTHS[d.getMonth()].slice(1).toLowerCase()}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }));
    }
  };
  if (m.mediaUri) add(m.mediaUri, m.mediaMime, m.kind === 'video-note');
  (m.mediaGroup || []).forEach(g => add(g.uri, g.mime, false));
  return out;
}

async function sendToPage(root, list) {
  const pages = getState().ideas;
  const labels = ['＋ New page', ...pages.map(p => p.title || 'Untitled')];
  const k = await listSheet(list.length === 1 ? 'Send to page' : `Send ${list.length} to page`, labels);
  if (k < 0) return;
  const blocks = list.flatMap(ideaBlocksFor);
  if (!blocks.length) return toast('Nothing to send');
  let title = '';
  update(x => {
    let p;
    if (k === 0) {
      const words = list.map(m => (m.text || '').trim()).find(Boolean);
      const d = new Date(list[0].createdAt);
      const t = words ? words.replace(/\s+/g, ' ') : `From Discipline · ${d.getDate()} ${MONTHS[d.getMonth()]}`;
      p = newPage({ title: t.length <= 42 ? t : t.slice(0, 42).trimEnd() + '…' });
      x.ideas.unshift(p);
    } else p = x.ideas.find(q => q.id === pages[k - 1].id);
    if (!p) return;
    p.blocks.push(...blocks);
    p.updatedAt = Date.now();
    title = p.title || 'Untitled';
  });
  if (sel) endSelect(root);
  toast(`Sent to "${title}"`);
  play('send');
}

// ---------- Search (the "+" sheet's Search, or Ctrl+F) ----------
let searchDay = null;     // ms of the day filtered to, or null
const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function dateWords(ms) {
  const d = new Date(ms), now = Date.now();
  const rel = sameDay(ms, now) ? 'Today' : sameDay(ms, now - 864e5) ? 'Yesterday' : '';
  return [rel, fmtDate(ms, false), `${d.getDate()} ${LONG_MONTHS[d.getMonth()]}`, `${d.getDate()} ${LONG_MONTHS[d.getMonth()]} ${d.getFullYear()}`].filter(Boolean);
}

function openSearch(root) {
  const o = root.querySelector('.j-search');
  searchDay = null;
  o.classList.add('on');
  o.innerHTML = `<div class="js-card">
      <div class="js-row"><input class="field js-in" placeholder="Search words — or pick a day below"><button class="chip press" data-js="close">Close</button></div>
      <div class="js-chips"><button class="chip press" data-js="pick">Pick a date</button><input type="date" class="js-date" tabindex="-1"><button class="chip press" data-js="today">Today</button><button class="chip press" data-js="yesterday">Yesterday</button><button class="chip press" data-js="clear" hidden>Clear date ✕</button></div>
      <div class="js-results"></div></div>`;
  const input = o.querySelector('.js-in');
  const run = () => runSearch(root);
  input.oninput = run;
  input.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); closeSearch(root); } };
  const setDay = d => { searchDay = d; run(); };
  const toggleDay = d => setDay(searchDay != null && sameDay(searchDay, d) ? null : d);
  const date = o.querySelector('.js-date');
  date.onchange = () => { if (date.value) { const [y, m, d] = date.value.split('-').map(Number); setDay(new Date(y, m - 1, d, 12).getTime()); } };
  o.querySelector('[data-js="pick"]').onclick = () => date.showPicker?.();
  o.querySelector('[data-js="today"]').onclick = () => toggleDay(Date.now());
  o.querySelector('[data-js="yesterday"]').onclick = () => toggleDay(Date.now() - 864e5);
  o.querySelector('[data-js="clear"]').onclick = () => setDay(null);
  o.querySelector('[data-js="close"]').onclick = () => closeSearch(root);
  o.onclick = e => { if (e.target === o) closeSearch(root); };
  run();
  setTimeout(() => input.focus(), 60);
}
function closeSearch(root) { root.querySelector('.j-search').classList.remove('on'); }

function runSearch(root) {
  const o = root.querySelector('.j-search');
  const q = o.querySelector('.js-in').value.trim().toLowerCase();
  const now = Date.now();
  const isT = searchDay != null && sameDay(searchDay, now), isY = searchDay != null && sameDay(searchDay, now - 864e5);
  const pick = o.querySelector('[data-js="pick"]');
  pick.textContent = searchDay != null && !isT && !isY ? fmtDate(searchDay, false) : 'Pick a date';
  pick.classList.toggle('on', searchDay != null && !isT && !isY);
  o.querySelector('[data-js="today"]').classList.toggle('on', isT);
  o.querySelector('[data-js="yesterday"]').classList.toggle('on', isY);
  o.querySelector('[data-js="clear"]').hidden = searchDay == null;
  const out = o.querySelector('.js-results');
  if (!q && searchDay == null) {
    out.innerHTML = `<div class="js-help"><b>HOW TO SEARCH</b>
      <p>• Type words — matches message text, voice-note titles and their descriptions.</p>
      <p>• Click Today, Yesterday or Pick a date to show only that day. Leave the text box empty and you get everything written that day.</p>
      <p>• A date can be typed instead: ${fmtDate(now, false)}, or ${new Date().getDate()} ${LONG_MONTHS[new Date().getMonth()]}, or Today.</p>
      <p>• Combine both — a word plus a day narrows to messages from that day only.</p>
      <p>• Click a result to jump straight to that message in the chat.</p></div>`;
    return;
  }
  const hits = getState().messages
    .filter(m => searchDay == null || sameDay(m.createdAt, searchDay))
    .filter(m => !q || [(m.text || ''), (m.audioTitle || ''), (m.audioDescription || ''), ...dateWords(m.createdAt)].some(s => s.toLowerCase().includes(q)))
    .reverse();
  const day = searchDay != null ? fmtDate(searchDay, false) : null;
  out.innerHTML = hits.length ? hits.map(m => `<button class="js-hit press" data-go="${m.id}"><span class="js-when">${fmtDate(m.createdAt)}</span><span class="js-what">${esc((m.text || m.audioTitle || (mediaOf(m).length ? 'Photo' : m.mediaUri ? 'Recording' : '')).slice(0, 160))}</span></button>`).join('')
    : `<div class="js-empty">${q && day ? `Nothing matching “${esc(q)}” on ${day}` : q ? `Nothing matching “${esc(q)}”` : day ? `Nothing written on ${day}` : 'No matches'}</div>`;
  out.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { closeSearch(root); jumpTo(root, b.dataset.go); });
}

/** Scrolls the chat to a message and washes it with light for a moment. */
function jumpTo(root, id) {
  let target = root.querySelector(`.j-list [data-id="${id}"]`);
  if (!target) {
    const msgs = getState().messages, at = msgs.findIndex(m => m.id === id);
    if (at < 0) return;
    shown = Math.max(shown, msgs.length - at + 10);
    renderList(root, { scroll: false });
    target = root.querySelector(`.j-list [data-id="${id}"]`);
    if (!target) return;
  }
  // Only the chat moves: scrollIntoView also pushed the whole page up and the title out of the window.
  const list = root.querySelector('.j-list'), lr = list.getBoundingClientRect(), tr = target.getBoundingClientRect();
  list.scrollTo({ top: list.scrollTop + (tr.top - lr.top) - (lr.height - tr.height) / 2, behavior: 'smooth' });
  target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash');
  popIn(target.querySelector('.j-body'));
}

// THE LIST IS KEPT, NOT REBUILT. Every change to the data used to throw all rows away and write
// them again - each photo decoded again, each clip opened again - and every row was drawn however
// long the journal was. Now: only the newest PAGE rows are drawn (older ones arrive as you scroll
// up), a row is replaced only when its own HTML changed, clips load when they come near the
// window, and the list has one set of listeners instead of several per row.
const PAGE = 40;
let shown = PAGE;

// THE TWO ENDS OF THE CHAT. A message leaving at the top or going under the bar goes soft and
// faint - its OWN blur and opacity, set here from where it stands. (The first version laid a
// backdrop-filter over a quarter of the page: every scrolled frame was blurred again, the chat
// stuttered and the letters under it seemed to swell and shrink.) Only the few rows inside the
// two zones are touched, and the blur moves in whole pixels so a row is not redrawn every frame.
function soften(list) {
  if (list._soft || !list._zone || !list._rows) return;
  list._soft = requestAnimationFrame(() => {
    list._soft = 0;
    const z = list._zone, lr = list.getBoundingClientRect();
    const hit = [];
    for (const { node } of list._rows.values()) {
      const r = node.getBoundingClientRect();
      if (r.bottom < lr.top - 40 || r.top > lr.bottom + 40) continue;
      // Measured near the edge that leaves LAST: a tall photo stays sharp while most of it is in
      // view and goes only when a strip of it is left.
      const lead = Math.min(r.height * 0.3, 60);
      const kTop = (lr.top + z.top - (r.bottom - lead)) / z.topLen;
      const kBot = ((r.top + lead) - (lr.bottom - z.bot)) / z.botLen;
      hit.push([node, Math.max(0, Math.min(1, Math.max(kTop, kBot)))]);
    }
    const now = new Set();
    for (const [node, k] of hit) {
      if (k < 0.03) continue;
      now.add(node);
      const b = Math.round(k * k * 9);
      const blur = b ? `blur(${b}px)` : '';
      if (node._blur !== blur) { node.style.filter = blur; node._blur = blur; }
      node.style.opacity = (1 - Math.pow(k, 1.5) * 0.94).toFixed(2);
    }
    for (const n of list._softened || []) if (!now.has(n)) { n.style.filter = ''; n.style.opacity = ''; n._blur = ''; }
    list._softened = now;
  });
}

function wireRow(list, node) {
  node.querySelectorAll('.j-audio').forEach(wireVoice);
  node.querySelectorAll('.j-vnote video').forEach(v => {
    // The still: the same frame the phone shows. Back to it when the note has played.
    const pose = () => { if (isFinite(v.duration) && v.duration > 0) v.currentTime = posterAt(node.dataset.id, v.duration * 1000) / 1000; };
    v.addEventListener('loadedmetadata', pose, { once: true });
    v.onended = () => { v.parentElement.classList.remove('playing'); v._played = false; pose(); };
  });
  node.querySelectorAll('video[data-src]').forEach(v => list._near.observe(v));
}

function wireList(root, list) {
  const msg = id => getState().messages.find(x => x.id === id);
  list._rows = new Map();   // message id -> { html, node }
  list._stick = true;       // the user is at the bottom: stay there while pictures arrive
  list._near = new IntersectionObserver(entries => entries.forEach(e => {
    if (!e.isIntersecting) return;
    list._near.unobserve(e.target);
    e.target.preload = 'metadata';
    e.target.src = e.target.dataset.src;
  }), { root: list, rootMargin: '500px 0px' });
  list.addEventListener('scroll', () => {
    soften(list);
    list._stick = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    if (list.scrollTop < 500 && shown < getState().messages.length) {
      const h = list.scrollHeight, top = list.scrollTop;
      shown += PAGE;
      renderList(root, { scroll: false });
      list.scrollTop = top + (list.scrollHeight - h);
    }
  }, { passive: true });
  // A picture that arrives makes its row taller; at the bottom that must not push the newest out of view.
  const settle = () => { if (list._stick) list.scrollTop = list.scrollHeight; };
  list.addEventListener('load', settle, true);
  list.addEventListener('loadedmetadata', settle, true);
  // Right-click = the phone's long-press menu; Ctrl/Shift-click starts selecting; while selecting,
  // a click toggles a message.
  list.addEventListener('click', e => {
    if (list._eatClick) { e.preventDefault(); e.stopPropagation(); list._eatClick = false; return; }
    const row = e.target.closest('.j-msg');
    if (!row) return;
    const id = row.dataset.id;
    if (!e.target.closest('.j-actions, .j-scrub')) {
      if (sel) { e.preventDefault(); e.stopPropagation(); toggleSel(root, id); return; }
      if (e.ctrlKey || e.shiftKey) { e.preventDefault(); e.stopPropagation(); startSelect(root, id); return; }
    }
    const b = e.target.closest('[data-pin], [data-edit], [data-more]');
    if (b) {
      e.stopPropagation();
      if (b.dataset.pin) togglePin(root, id);
      else if (b.dataset.edit) { const m = msg(id); if (m) editMessage(root, m); }
      else messageMenu(root, id, b);
      return;
    }
    if (e.target.closest('.j-scrub')) return;
    // HIS GESTURES, on anything sent: one click does what the thing does (opens the picture,
    // plays the note), two open Message options, three delete. Each waits to see if more follow.
    e.stopPropagation();
    const target = e.target, at = { x: e.clientX, y: e.clientY };
    const single = () => {
      const t = target.closest('[data-view]');
      if (t) {
        const m = msg(id), items = m ? mediaOf(m) : [];
        if (items.length) {
          // the arrows walk every picture and clip in the chat, starting on the one clicked
          const all = allMedia(), cur = items[+t.dataset.i || 0], at = all.findIndex(x => x.uri === cur.uri);
          if (at >= 0) openViewer(all, at); else openViewer(items, +t.dataset.i || 0, { all });
        }
        return;
      }
      const v = target.closest('.j-vnote');
      if (v) {
        const video = v.querySelector('video');
        if (video.paused) { if (!video._played) { video._played = true; video.currentTime = 0; } video.play(); v.classList.add('playing'); } else { video.pause(); v.classList.remove('playing'); }
        return;
      }
      target.closest('.j-audio-row')?.onclick?.();
    };
    if (list._tapId !== id) { list._tapId = id; list._taps = 0; }
    list._taps++;
    clearTimeout(list._tapTimer);
    if (list._taps >= 3) { list._taps = 0; return deleteWithUndo(root, id); }
    list._tapTimer = setTimeout(() => {
      const n = list._taps;
      list._taps = 0;
      if (n === 2) { getSelection()?.removeAllRanges(); return messageMenu(root, id, at); }
      single();
    }, 260);
  }, true);
  // THE PHONE'S HOLD-TO-SELECT, with the mouse: hold the button on a message and it is selected;
  // keep holding and drag up or down and every message the pointer passes over joins it. After
  // that a click adds or removes one more (above). Moving before the hold lands = selecting text.
  let hold = null;   // { timer, x, y, id, drag: { anchor, base } }
  const rowsNow = () => [...list.querySelectorAll('.j-msg')];
  const paint = () => {
    for (const n of rowsNow()) {
      const on = !!sel?.has(n.dataset.id);
      n.classList.toggle('selected', on);
    }
    drawSelBar(root);
  };
  const dragTo = y => {
    const rows = rowsNow(), d = hold.drag;
    const at = rows.find(n => { const r = n.getBoundingClientRect(); return y >= r.top && y <= r.bottom; })
      || (y < list.getBoundingClientRect().top ? rows.find(n => n.getBoundingClientRect().bottom > list.getBoundingClientRect().top) : null);
    if (!at) return;
    const a = rows.findIndex(n => n.dataset.id === d.anchor), b = rows.indexOf(at);
    if (a < 0 || b < 0) return;
    sel = new Set(d.base);
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) sel.add(rows[i].dataset.id);
    paint();
  };
  list.addEventListener('pointerdown', e => {
    const row = e.target.closest('.j-msg');
    if (e.button !== 0 || !row || e.target.closest('.j-actions, .j-scrub, button, a, textarea, input')) return;
    const id = row.dataset.id;
    hold = { x: e.clientX, y: e.clientY, id, drag: null, timer: setTimeout(() => {
      if (!hold) return;
      getSelection()?.removeAllRanges();
      const base = new Set(sel || []);
      if (!sel) sel = new Set();
      sel.add(id);
      hold.drag = { anchor: id, base };
      list.classList.add('dragsel');
      paint();
      if (navigator.vibrate && navigator.userActivation?.hasBeenActive) navigator.vibrate(10);
      play('tap');
    }, 420) };
  });
  addEventListener('pointermove', e => {
    if (!hold) return;
    if (!hold.drag) { if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 8) { clearTimeout(hold.timer); hold = null; } return; }
    e.preventDefault();
    hold.lastY = e.clientY;
    dragTo(e.clientY);
    // Near the top or bottom edge the list scrolls on, so a long run can be gathered in one drag.
    const r = list.getBoundingClientRect();
    const edge = e.clientY < r.top + 50 ? -1 : e.clientY > r.bottom - 50 ? 1 : 0;
    if (edge && !hold.scroll) hold.scroll = setInterval(() => {
      if (!hold?.drag) return;
      const rr = list.getBoundingClientRect(), y = hold.lastY;
      const dir = y < rr.top + 50 ? -1 : y > rr.bottom - 50 ? 1 : 0;
      if (!dir) { clearInterval(hold.scroll); hold.scroll = 0; return; }
      list.scrollTop += dir * 14; dragTo(y);
    }, 16);
  });
  addEventListener('pointerup', () => {
    if (!hold) return;
    clearTimeout(hold.timer); clearInterval(hold.scroll);
    if (hold.drag) {
      list._eatClick = true;           // the click that ends a hold is not a tap
      setTimeout(() => { list._eatClick = false; }, 50);
      list.classList.remove('dragsel');
      if (!sel?.size) endSelect(root);
    }
    hold = null;
  });
  list.addEventListener('contextmenu', e => {
    const row = e.target.closest('.j-msg');
    if (!row) return;
    e.preventDefault();
    if (sel) return toggleSel(root, row.dataset.id);
    const t = e.target.closest('[data-view]'), m = t && msg(row.dataset.id);
    if (m) tileMenu(root, m, +t.dataset.i || 0);
    else messageMenu(root, row.dataset.id, { x: e.clientX, y: e.clientY });
  });
}

function renderList(root, { scroll = true } = {}) {
  const s = getState();
  const list = root.querySelector('.j-list');
  if (!list._rows) wireList(root, list);
  const rows = list._rows;
  const pinHtml = pinsHtml(s.messages.filter(m => m.isPinned));
  const pin = root.querySelector('.j-pinned');
  if (pin._html !== pinHtml) {
    pin._html = pinHtml;
    pin.innerHTML = pinHtml;
    wirePins(root, pin);
    root._fit?.();
  }

  const vis = s.messages.slice(Math.max(0, s.messages.length - shown));
  if (!vis.length) {
    rows.clear();
    list.innerHTML = `<div class="j-empty"><div class="t1">Just write and watch your progress.</div><div class="muted">What did you do today? Type it below, or record a voice or video note.</div></div>`;
    return;
  }
  list.querySelector('.j-empty')?.remove();
  const keep = new Set();
  let prev = null;
  for (const m of vis) {
    const html = messageHtml(m);
    let r = rows.get(m.id);
    if (!r || r.html !== html) {
      const t = document.createElement('template');
      t.innerHTML = html.trim();
      const node = t.content.firstElementChild;
      wireRow(list, node);
      if (r) r.node.replaceWith(node);
      r = { html, node };
      rows.set(m.id, r);
    }
    const want = prev ? prev.nextElementSibling : list.firstElementChild;
    if (want !== r.node) list.insertBefore(r.node, want);
    const on = !!sel?.has(m.id);
    r.node.classList.toggle('selected', on);
    prev = r.node;
    keep.add(m.id);
  }
  for (const [id, r] of rows) if (!keep.has(id)) { r.node.remove(); rows.delete(id); }
  if (scroll) { list._stick = true; list.scrollTop = list.scrollHeight; }
  soften(list);
}

function send(root, extra = {}) {
  const input = root.querySelector('.j-input');
  const text = input.value.trim();
  if (!text && !extra.mediaUri && !extra.mediaGroup) return;
  update(x => { x.messages.push({ id: uid(), text: text || null, createdAt: Date.now(), isPinned: false, ...extra }); }, { silent: true });
  input.value = '';
  update(x => { x.prefs.chatDraft = ''; }, { silent: true });
  autosize(input);
  renderList(root);
  const last = root.querySelector('.j-list .j-msg:last-child');
  if (last && motionOn()) last.animate([
    { opacity: 0, transform: 'translate(40px, 30px) scale(.9)', filter: 'blur(6px)' },
    { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 520, easing: 'cubic-bezier(.16,1,.3,1)' });
  play('send');
}

/** Photos and clips as one message: one alone is an ordinary media message, two or more a grid. */
function sendMedia(root, picked) {
  if (!picked.length) return;
  if (picked.length === 1) return send(root, { mediaUri: picked[0].uri, mediaMime: picked[0].mime });
  send(root, { mediaGroup: picked.map(p => ({ uri: p.uri, mime: p.mime })) });
}

// ---------- Voice notes: play, meter, scrub (the phone's chat voice row) ----------
function wireVoice(a) {
  const audio = a.querySelector('audio');
  const wave = new Wave(a.querySelector('.j-wavec'), { compact: true });
  const scrub = a.querySelector('.j-scrub');
  const fill = a.querySelector('.j-scrub-fill');
  const knob = a.querySelector('.j-scrub-knob');
  const dur = a.querySelector('.j-dur');
  let total = dur.textContent;
  let raf = 0;
  // A note from the phone arrives without its length, and an old .webm recording does not know
  // its own (duration = Infinity) until the player has been sent to its end once.
  audio.onloadedmetadata = () => {
    if (audio.duration === Infinity) {
      audio.ondurationchange = () => {
        if (!isFinite(audio.duration)) return;
        audio.ondurationchange = null;
        audio.currentTime = 0;
        if (!total || total === '0:00') { total = fmtDur(audio.duration * 1000); dur.textContent = total; }
      };
      audio.currentTime = 1e9;
    } else if (audio.duration && (!total || total === '0:00')) { total = fmtDur(audio.duration * 1000); dur.textContent = total; }
  };
  const paint = () => {
    const k = audio.duration && isFinite(audio.duration) ? audio.currentTime / audio.duration : 0;
    fill.style.width = `${k * 100}%`;
    knob.style.left = `${k * 100}%`;
    if (!audio.paused) dur.textContent = fmtDur(audio.currentTime * 1000);
  };
  const loop = () => { paint(); raf = requestAnimationFrame(loop); };
  a.querySelector('.j-audio-row').onclick = () => {
    if (!audio.paused) return audio.pause();
    // One voice note at a time, as on the phone.
    document.querySelectorAll('.j-audio audio').forEach(x => { if (x !== audio) x.pause(); });
    wave.followAudio(audio);
    audio.play();
  };
  audio.onplay = () => { a.classList.add('playing', 'open'); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); };
  audio.onpause = () => { a.classList.remove('playing'); wave.stop(); cancelAnimationFrame(raf); paint(); };
  audio.onended = () => { a.classList.remove('playing', 'open'); wave.stop(); cancelAnimationFrame(raf); audio.currentTime = 0; dur.textContent = total; paint(); };
  // Seek on press (not after a drag threshold) and follow the pointer - MediaScrubberView.
  scrub.onpointerdown = e => {
    e.stopPropagation();
    scrub.setPointerCapture(e.pointerId);
    scrub.classList.add('drag');
    const seek = ev => {
      const r = scrub.getBoundingClientRect();
      const k = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      if (audio.duration && isFinite(audio.duration)) audio.currentTime = k * audio.duration;
      paint();
    };
    seek(e);
    scrub.onpointermove = seek;
    scrub.onpointerup = scrub.onpointercancel = () => { scrub.onpointermove = null; scrub.classList.remove('drag'); };
  };
}

function autosize(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 180) + 'px'; }

/** The phone's "+" sheet: photos and clips (several at once), or Search. */
function attach(root, anchor) {
  popMenu(anchor, `<button class="dp-row" data-a="media">Photos or videos…</button><button class="dp-row" data-a="search">Search</button><button class="dp-row" data-a="history">History</button>`, (m, close) => {
    m.querySelector('[data-a="media"]').onclick = async () => {
      close();
      if (!window.desktop) return toast('Photos work in the installed app');
      sendMedia(root, await window.desktop.pickMediaMulti());
    };
    m.querySelector('[data-a="search"]').onclick = () => { close(); openSearch(root); };
    // Every photo, clip, voice note and link of the chat on four shelves; a pick there comes
    // back here and lights the message up.
    m.querySelector('[data-a="history"]').onclick = () => { close(); openChatHistory({ onJump: id => jumpTo(root, id) }); };
  }, { above: true });
}

function fmtDur(ms) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

// What a note is recorded as. MP4 (H.264 + AAC) first: it is what the phone records and plays, and
// mp4fix.js gives it a real length. WebM only where this Chromium cannot write mp4.
const REC_TYPES = {
  video: ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus'],
  audio: ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus']
};

/**
 * Resolves when the microphone has delivered its first sound. A microphone can take seconds to
 * wake while the camera is already running; a recording started before that has picture from 0
 * and sound from second 1-4, and a player then rushes through the silent part ("the video speeds
 * up"). So the recorder starts only after this.
 */
async function micLive(stream) {
  const track = stream.getAudioTracks()[0];
  if (!track || typeof MediaStreamTrackProcessor === 'undefined') return;
  const probe = track.clone();
  try {
    const reader = new MediaStreamTrackProcessor({ track: probe }).readable.getReader();
    const first = await Promise.race([reader.read(), new Promise(res => setTimeout(() => res(null), 5000))]);
    first?.value?.close?.();
    reader.cancel().catch(() => {});
  } catch (_) { /* no probe: record anyway */ } finally { probe.stop(); }
}

// A voice note ended with Enter waits here for its name: Enter again sends it (two quick Enters
// send it at once under the default name), Esc throws it away.
let held = null;          // { note, placeholder }
let finishing = false;    // Enter was pressed, the file is still being written
let sendWhenHeld = false; // ...and Enter came again before it was

function clearRec(root, placeholder) {
  root.querySelector('.j-rec-status').textContent = '';
  if (placeholder) root.querySelector('.j-input').placeholder = placeholder;
}
function sendNote(root, note, placeholder, bare = false) {
  // What stands in the field is the note's name (send() takes it as the text; a voice note whose
  // text equals its title shows the title only - the phone's rule). For a video note it is the
  // caption under the circle. [bare]: sent without it, the words stay in the field.
  const input = root.querySelector('.j-input');
  const typed = input.value;
  if (bare) input.value = '';
  const name = note.kind === 'voice' && !bare ? typed.trim() : '';
  clearRec(root, placeholder);
  send(root, { ...note, ...(name ? { audioTitle: name } : {}) });
  if (bare) { input.value = typed; autosize(input); }
}
function sendHeld(root, bare = false) {
  const h = held;
  held = null;
  if (h) sendNote(root, h.note, h.placeholder, bare);
}

/** The camera as the phone saves it: mirrored INTO the picture, not flipped on screen afterwards. */
// Frame by frame off the camera itself (not off the screen: a window that is not being drawn
// gives no frames, and a canvas loop then records one still picture).
function mirroredVideo(stream) {
  const src = stream.getVideoTracks()[0].clone();
  const s = src.getSettings();
  const w = s.width || 720, h = s.height || 720;
  const oc = new OffscreenCanvas(w, h);
  const g = oc.getContext('2d');
  g.translate(w, 0); g.scale(-1, 1);
  const gen = new MediaStreamTrackGenerator({ kind: 'video' });
  new MediaStreamTrackProcessor({ track: src }).readable.pipeThrough(new TransformStream({
    transform(frame, out) {
      g.drawImage(frame, 0, 0, w, h);
      const flipped = new VideoFrame(oc, { timestamp: frame.timestamp, duration: frame.duration ?? undefined });
      frame.close();
      out.enqueue(flipped);
    }
  })).pipeTo(gen.writable).catch(() => {});
  return { track: gen, stop: () => { src.stop(); gen.stop(); } };
}

/**
 * The microphone as it goes into the file: silent for its first moment and faded in over 150 ms.
 * A microphone's noise suppression needs a moment to learn the room - until then it hisses, the
 * "psz" at the start of every laptop voice note - and a hard start clicks.
 */
//
// Measured on his notes from 13.10: the first ~0.8 s, before he speaks, is room hiss at about
// -55 dB that the microphone's suppression has not learned yet. So on top of the fade there is a
// NOISE GATE: the file stays silent until the level says somebody is speaking (-42 dB), opens in
// 15 ms, and closes again only after 350 ms below the line, so words and short pauses stay whole.
const GATE_OPEN_DB = -42, GATE_HOLD_MS = 350;
function cleanAudio(stream) {
  const ac = new AudioContext();
  const src = ac.createMediaStreamSource(stream);
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0, ac.currentTime);
  const meter = ac.createAnalyser();
  meter.fftSize = 512;
  const buf = new Float32Array(meter.fftSize);
  src.connect(meter);
  let open = false, lastLoud = 0;
  const tick = setInterval(() => {
    meter.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const db = 10 * Math.log10(sum / buf.length + 1e-12);
    const now = performance.now();
    if (db > GATE_OPEN_DB) lastLoud = now;
    const want = now - lastLoud < GATE_HOLD_MS;
    if (want !== open) {
      open = want;
      gain.gain.cancelScheduledValues(ac.currentTime);
      gain.gain.setTargetAtTime(open ? 1 : 0, ac.currentTime, open ? 0.005 : 0.06);
    }
  }, 10);
  const dst = ac.createMediaStreamDestination();
  src.connect(gain).connect(dst);
  return { tracks: dst.stream.getAudioTracks(), stop: () => { clearInterval(tick); ac.close().catch(() => {}); } };
}

let starting = false;
async function toggleRecord(root, kind) {
  if (held) return sendHeld(root);
  // Clicking the camera again ends a video note and waits for its (optional) caption.
  if (recorder) return stopRecord(root, recorder.kind === kind, recorder.kind === kind && kind === 'video');
  if (starting) return;
  starting = true;
  const status = root.querySelector('.j-rec-status');
  status.textContent = 'Starting…';
  try {
    // autoGainControl OFF: measured on his own note, it lifted the room hiss before the first word
    // from -53 dB to -20 dB - the "psz". The level is fine without it (his speech sits at -26..-36).
    const mic = { echoCancellation: true, noiseSuppression: true, autoGainControl: false };
    const stream = await navigator.mediaDevices.getUserMedia(kind === 'video'
      ? { audio: mic, video: { width: 720, height: 720, facingMode: 'user' } } : { audio: mic });
    await micLive(stream);
    // Let the noise suppression settle before anything is kept (see cleanAudio).
    await new Promise(res => setTimeout(res, 450));
    const audio = cleanAudio(stream);
    let mirror = null;
    if (kind === 'video') {
      const cam = root.querySelector('.j-cam');
      cam.srcObject = stream;
      await cam.play().catch(() => {});
      mirror = mirroredVideo(stream);
    }
    const recStream = new MediaStream([...(mirror ? [mirror.track] : []), ...audio.tracks]);
    const mime = REC_TYPES[kind].find(t => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(recStream, mime ? { mimeType: mime } : undefined);
    const r = recorder = { rec, chunks: [], kind, stream, startedAt: Date.now(), mp4: /mp4/.test(rec.mimeType || mime || ''),
      cleanup: () => { audio.stop(); mirror?.stop(); } };
    // The last chunk arrives after stop, when `recorder` is already null - hold our own copy.
    rec.ondataavailable = e => e.data.size && r.chunks.push(e.data);
    rec.start(250);
    const bar = root.querySelector('.j-bar');
    bar.classList.add('recording', kind);
    if (kind === 'audio') {
      // The phone's recording overlay: the big five-line meter, listening to the microphone.
      // In the chat, above the bar, in red (he asked for this back - the full-window overlay went).
      const meter = root.querySelector('.j-rec-meter');
      meter.classList.add('on');
      r.meter = new Wave(meter.querySelector('canvas'));
      try { r.meter.follow(analyserForStream(stream)); } catch (_) { r.meter.start(); }
      status.innerHTML = '<i class="j-rec-dot"></i><b>RECORDING</b><time>0:00</time><span>Type its name · Enter sends · Esc cancels</span>';
      // The field names the note while it records: Enter sends it under that name.
      const input = root.querySelector('.j-input');
      r.placeholder = input.placeholder;
      input.placeholder = 'Name this voice note...';
      input.focus();
    }
    if (kind === 'video') { popIn(root.querySelector('.j-cam-wrap')); root.querySelector('.j-input').focus(); }
    recorder.timer = setInterval(() => {
      const t = fmtDur(Date.now() - r.startedAt);
      if (kind === 'audio') status.querySelector('time').textContent = t;
      else status.textContent = `Recording video ${t} - click again or Enter to finish, Esc to cancel`;
    }, 200);
    play('pop');
  } catch (e) {
    toast(kind === 'video' ? 'No camera or microphone access' : 'No microphone access');
  } finally { starting = false; if (!recorder) status.textContent = ''; }
}

function stopRecord(root, keep = true, hold = false) {
  const r = recorder;
  recorder = null;
  clearInterval(r.timer);
  const bar = root.querySelector('.j-bar');
  bar.classList.remove('recording', 'video', 'audio');
  if (!(hold && keep)) clearRec(root, r.placeholder);
  if (r.meter) { r.meter.stop(); root.querySelector('.j-rec-meter').classList.remove('on'); }
  const cam = root.querySelector('.j-cam');
  if (cam) cam.srcObject = null;
  r.rec.onstop = async () => {
    r.stream.getTracks().forEach(tr => tr.stop());
    r.cleanup?.();
    const ms = Date.now() - r.startedAt;
    if (!keep || ms < 700) { finishing = sendWhenHeld = false; return clearRec(root, r.placeholder); }
    const box = r.mp4 ? 'mp4' : 'webm';
    const type = `${r.kind}/${box}`;
    let bytes = new Uint8Array(await new Blob(r.chunks).arrayBuffer());
    let length = ms;
    // The recorder's mp4 does not say how long it is - rewrite it as a plain one (mp4fix.js).
    const plain = r.mp4 ? plainMp4(bytes) : null;
    if (plain) { bytes = plain.file; length = plain.seconds * 1000; }
    let uri;
    if (window.desktop) uri = await window.desktop.saveMedia(bytes, r.mp4 ? (r.kind === 'video' ? '.mp4' : '.m4a') : '.webm');
    else uri = URL.createObjectURL(new Blob([bytes], { type }));
    const note = { mediaUri: uri, mediaMime: type, kind: r.kind === 'video' ? 'video-note' : 'voice', duration: fmtDur(length) };
    const again = sendWhenHeld;
    finishing = sendWhenHeld = false;
    if (hold && !again) {
      const video = r.kind === 'video';
      held = { note, placeholder: r.placeholder };
      const input = root.querySelector('.j-input');
      if (video) { held.placeholder = input.placeholder; input.placeholder = 'Add a caption (optional)...'; }
      root.querySelector('.j-rec-status').innerHTML = `<i class="j-rec-dot done"></i><b class="done">RECORDED</b><time>${fmtDur(length)}</time><span>${video
        ? 'Caption · Enter sends · Shift+Enter new line · Esc deletes' : 'Type its name · Enter sends · Esc deletes'}</span>`;
      input.focus();
      return;
    }
    sendNote(root, note, r.placeholder);
  };
  r.rec.stop();
}

export default {
  id: 'aurelius',
  tab: 'Aurelius',
  title: 'Aurelius',
  tagline: 'He wrote only to himself. So do you.',
  render(el) {
    if (!el.querySelector('.journal')) {
      shown = PAGE;
      el.innerHTML = `
        <div class="journal">
          <div class="j-pinned"></div>
          <div class="j-wrap" data-rise><div class="j-list"></div><i class="j-pb top"><b></b><b></b><b></b></i><i class="j-pb bot"><b></b><b></b><b></b></i><i class="j-fade top"></i><i class="j-fade bot"></i></div>
          <div class="j-cam-wrap"><video class="j-cam" muted playsinline></video></div>
          <div class="j-rec-meter"><canvas></canvas></div>
          <div class="j-rec-status"></div>
          <div class="j-selbar"></div>
          <div class="j-search"></div>
          <div class="j-bar" data-rise>
            <button class="j-plus" data-act="attach" title="Photos, videos, search, history" aria-label="Add"><i></i></button>
            <textarea class="j-input" rows="1" placeholder="Capture your journey..."></textarea>
            <button class="j-rec-video" data-act="video" title="Record a video note"><span></span></button>
            <button class="j-rec-audio" data-act="audio" title="Record a voice note">${Array.from({ length: 7 }, (_, i) => `<i style="height:${[40, 70, 100, 60, 90, 55, 35][i]}%"></i>`).join('')}</button>
            <button class="j-send" data-act="send">SEND</button>
          </div>
        </div>`;
      const input = el.querySelector('.j-input');
      input.addEventListener('input', () => { autosize(input); update(x => { x.prefs.chatDraft = input.value; }, { silent: true }); });
      // the unsent text, from here or from the phone; never under the hands that are typing
      const showDraft = () => { const d = getState().prefs.chatDraft || ''; if (input.value !== d && document.activeElement !== input) { input.value = d; autosize(input); } };
      showDraft();
      const offDraft = onAnyChange(() => { if (!input.isConnected) return offDraft(); showDraft(); });
      input.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        // Shift+Enter is always a new line - also in a video note's caption (Enter on an empty one sends it bare).
        if (e.shiftKey) return;
        e.preventDefault();
        // A name already typed while recording: Enter sends the note straight away.
        if (recorder?.kind === 'audio') { finishing = true; sendWhenHeld = !!input.value.trim(); stopRecord(el, true, true); }
        else if (recorder?.kind === 'video') { finishing = true; sendWhenHeld = !!input.value.trim(); stopRecord(el, true, true); }
        else if (held) sendHeld(el);
        else if (finishing) sendWhenHeld = true;
        else send(el);
      });
      el.querySelector('[data-act="send"]').onclick = () => (held ? sendHeld(el) : send(el));
      el.querySelector('[data-act="attach"]').onclick = (e) => { spin(e.currentTarget); attach(el, e.currentTarget); };
      el.querySelector('[data-act="video"]').onclick = () => toggleRecord(el, 'video');
      el.querySelector('[data-act="audio"]').onclick = () => toggleRecord(el, 'audio');
      el.addEventListener('keydown', e => {
        if (e.key === 'Escape' && recorder) stopRecord(el, false);
        else if (e.key === 'Escape' && held) { const h = held; held = null; clearRec(el, h.placeholder); toast(h.note.kind === 'video-note' ? 'Video note deleted' : 'Voice note deleted'); }
        else if (e.key === 'Escape' && sel) { e.stopPropagation(); endSelect(el); }
      });
      // Ctrl+F on Aurelius opens the search.
      journalRoot = el;
      if (!ctrlF) {
        ctrlF = true;
        addEventListener('keydown', e => {
          const r = journalRoot;
          if (!keys.is(e, 'search') || !r?.isConnected || !r.querySelector('.journal') || !r.closest('.page.target')) return;
          if (document.querySelector('.screen.show') || document.getElementById('sheet-layer').classList.contains('on')) return;
          keys.take(e); openSearch(r);
        });
      }
      // Drop a photo straight onto the journal.
      el.addEventListener('dragover', e => e.preventDefault());
      el.addEventListener('drop', async e => {
        e.preventDefault();
        const files = [...e.dataTransfer.files].filter(x => /^(image|video)\//.test(x.type)).slice(0, 10);
        if (!files.length || !window.desktop) return;
        const picked = [];
        for (const f of files) picked.push({ uri: await window.desktop.saveMedia(new Uint8Array(await f.arrayBuffer()), '.' + (f.name.split('.').pop() || 'jpg')), mime: f.type });
        sendMedia(el, picked);
      });
      // The chat lies UNDER the title, the tabs and the bar (css: the two fades). How tall those
      // are is measured, not assumed - the title wraps on a narrow page, the field grows as you type.
      const five = el.closest('.five'), journal = el.querySelector('.journal'), bar = el.querySelector('.j-bar');
      const fit = () => {
        if (!five || !journal.isConnected) return;
        // From the top edge of the PAGE (right under the title bar), not of the Five's own box.
        const tabs = five.querySelector('.five-tabs'), page = el.closest('.page') || five;
        const top = Math.round(tabs.getBoundingClientRect().bottom - page.getBoundingClientRect().top + 22);
        five.style.setProperty('--five-top', top + 'px');
        // The pin capsule stands ON the tabs' line, to their right, at their height - one row,
        // so no strip of the chat is left showing between the two (he saw half a date there).
        // When the page is too narrow for that it hangs flush under the tabs instead.
        let box = journal;   // the box the capsule is placed in: the nearest positioned one
        while (box.parentElement && getComputedStyle(box).position === 'static') box = box.parentElement;
        // Where things are LAID OUT, not where the entrance animation has them this frame
        // (measured by rect, the capsule landed a finger too low whenever the page was still rising).
        const laid = n => { let x = 0, y = 0; for (; n; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; } return { x, y }; };
        const t = laid(tabs), b = laid(box);
        const tx = t.x - b.x, ty = t.y - b.y, tw = tabs.offsetWidth, th = tabs.offsetHeight;
        // Tenth pass: the capsule always hangs UNDER the tabs, as wide as they are - beside them it
        // lay over his videos and voice notes. The two stand on one pane of glass (css: the tabs'
        // ::before), so the gap between them shows no half date.
        journal.dataset.pins = 'under';
        journal.style.setProperty('--pin-top', Math.round(ty + th + 6) + 'px');
        journal.style.setProperty('--pin-left', Math.round(tx) + 'px');
        journal.style.setProperty('--pin-w', tw + 'px');
        journal.style.setProperty('--bar-h', bar.offsetHeight + 'px');
        const list = el.querySelector('.j-list');
        // Each end is ONE TWELFTH of the page (his measure): at the top from the window's edge
        // down, at the bottom the same strip above the bar - a quarter of the page was murk.
        const edge = Math.round(Math.max(44, Math.min(96, page.clientHeight / 12)));
        // The top end reaches to the foot of the title and no further: sharp letters crossing the
        // word "Aurelius" were unreadable, so a message is gone by the time it is behind it. The
        // tabs under it stand on their own glass.
        const head = Math.round(five.querySelector('.five-head').getBoundingClientRect().bottom - page.getBoundingClientRect().top) + 8;
        // (third time he asked for it shorter: it now ends two thirds of the way down the title)
        // (ninth pass: he saw pieces of dates and lines between the tabs and the pins. Nothing
        // passes behind the title, the tabs or the pins any more - a message is gone within a
        // short strip UNDER that row, and the head stands on clean ground.)
        const PIN_H = 44;
        const hung = journal.querySelector('.j-pinned').childElementCount ? PIN_H + 6 : 0;
        journal.style.setProperty('--pin-pad', hung + 'px');
        five.style.setProperty('--pin-slab', hung + 'px');
        // The top end is the short one from the top edge again (two thirds of the title).
        const topEdge = 28, botEdge = Math.round(edge * 0.72);
        journal.style.setProperty('--edge-top', topEdge + 'px');
        journal.style.setProperty('--edge', botEdge + 'px');
        list._zone = { top: 0, topLen: topEdge, bot: bar.offsetHeight + botEdge, botLen: botEdge + bar.offsetHeight * 0.5 };
        soften(list);
      };
      el._fit = fit;   // renderList calls it when the pin capsule comes or goes
      setTimeout(fit, 900);   // and once more when the page has finished rising
      const ro = new ResizeObserver(fit);
      ro.observe(bar);
      if (five) { ro.observe(five); ro.observe(five.querySelector('.five-head')); }
      fit();
      renderList(el);
      setTimeout(() => input.focus(), 400);
    } else {
      renderList(el, { scroll: false });
    }
  }
};
