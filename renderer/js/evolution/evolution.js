// EVOLUTION - the hub, the camera and the film. The phone's EvolutionActivity,
// EvolutionCaptureActivity and EvolutionFilmActivity for the laptop. Reached from the
// Accountability Mirror's top-right corner; Back returns there.
//
// With no photos yet it is the pitch and the setup in one screen: what this is, how often, when to
// be reminded, and the button for photo 1. After that it is the collection: the day count, THEN |
// NOW with a handle you drag, the film, today's photo, the next milestone, and every photo.
// Dark by design in every colour style, like the phone.
//
// The laptop takes its photo with the webcam. There is no gravity sensor here, so the phone's level
// is not drawn; the guide, the ghost of your last photo, the self-timer and Space as the shutter are.
import { openScreen } from '../screen.js';
import { openSheet, confirmSheet, toast, esc, hmBox } from '../ui.js';
import { requirePro, isPro } from '../pro.js';
import { play } from '../sound.js';
import { guardMedia } from '../mediaguard.js';
import { motionOn, impact, popIn } from '../motion.js';
import * as S from './store.js';
import * as cloud from './cloud.js';
import { compute as computeAchievements } from './achievements.js';
import { Film, Frames } from './film.js';
import { exportFilm, Cancelled } from './export.js';
import * as R from './results.js';

const PRO_REASON = 'Evolve is part of Pro.';

/**
 * A full-window black page over the hub - settings, the result editor, the weight log (the
 * phone's EvolutionPage). Set in the APP'S type: regular weight, sentence case, a large plain
 * heading and hairlines between sections, like App Preferences - no bold capitals with wide
 * letter-spacing (the user rejected those on the phone).
 */
function page(title, build) {
  let enter = null;
  const L = layer('evo-page', e => { if (e.type === 'keydown' && e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA') enter?.(); });
  L.el.innerHTML = `<button class="evo-icon evo-page-x" aria-label="Close">✕</button><div class="evo-page-col"><h1>${esc(title)}</h1><div class="evo-page-body"></div></div>`;
  L.el.querySelector('.evo-page-x').onclick = L.close;
  const body = L.el.querySelector('.evo-page-body');
  const draw = () => build(body, L.close, fn => { enter = fn; });
  draw();
  if (motionOn()) [L.el.querySelector('h1'), ...body.children].forEach((c, i) => c.animate(
    [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: i * 22, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }));
  return { ...L, redraw: draw };
}
const pchip = (label, on, attrs = '') => `<button class="evo-pchip ${on ? 'on' : ''}" ${attrs}>${esc(label)}</button>`;

// ---------- Layers over the screen (camera, film, one photo) ----------
/** A full-window black layer above the Evolution screen. Esc closes it; keys stay inside it. */
function layer(cls, onKey) {
  const el = document.createElement('div');
  el.className = `evo-layer ${cls}`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const keys = e => {
    if (document.getElementById('sheet-layer').classList.contains('on')) return;
    if (e.ctrlKey) return;                                             // zoom keys stay the app's
    const top = [...document.querySelectorAll('.evo-layer')].pop();
    if (top !== el) return;
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && e.key === 'Escape') { e.preventDefault(); close(); return; }
    onKey?.(e);
  };
  addEventListener('keydown', keys, true);
  addEventListener('keyup', keys, true);
  let closed = false;
  const hooks = [];
  function close() {
    if (closed) return;
    closed = true;
    removeEventListener('keydown', keys, true);
    removeEventListener('keyup', keys, true);
    hooks.forEach(fn => fn());
    el.classList.remove('show');
    setTimeout(() => { el.remove(); guardMedia(); }, 260);
    guardMedia();
  }
  return { el, close, onClose: fn => hooks.push(fn) };
}

const chip = (label, on, attrs = '') => `<button class="evo-chip ${on ? 'on' : ''}" ${attrs}>${esc(label)}</button>`;

// ---------- The hub ----------
export function openEvolution({ back } = {}) {
  let el = null;
  let justSaved = false;
  let compareTarget = 0;
  let artStop = null;
  let resultsExpanded = false;
  const unPhotos = S.onPhotos(() => { if (el?.isConnected) render(); });

  openScreen((inner) => {
    el = inner;
    inner.closest('.screen').classList.add('evo-screen');
    el.innerHTML = '<div class="evo-loading">EVOLVE</div>';
    S.refresh().then(() => {
      // A new laptop, a reinstall: whatever is in the cloud and not here comes down.
      cloud.sync().then(n => { if (n > 0 && el.isConnected) render(); });
    });
  }, { back, onClose: () => { unPhotos(); artStop?.(); } });

  function render() {
    artStop?.(); artStop = null;
    if (!S.all().length) renderIntro(); else renderCollection();
  }

  // ---- Intro ----
  function renderIntro() {
    const pro = isPro();
    const c = S.cadence();
    el.innerHTML = `<div class="evo evo-intro">
      <div class="evo-intro-art"><canvas></canvas></div>
      <div class="evo-intro-copy" data-rise>
        <div class="evo-eyebrow">EVOLVE ${pro ? '' : '<span class="evo-pro">PRO</span>'}</div>
        <h1 class="evo-headline">One photo.<br>Every day.<br>Proof you can't argue with.</h1>
        <p class="evo-body">The app asks you for one photo on your rhythm. In a month, three months, a year, it cuts them into a film of you changing, with the strongest things you did in between.</p>
        <div class="evo-points">${[
          ['THE SAME SPOT, EVERY TIME', 'A guide and a ghost of your last photo keep you in the same place in the frame.'],
          ['A FILM AT EVERY MILESTONE', '1 week, 1 month, 3 months, a year, and every year after. Save it, share it.'],
          ['YOURS ALONE', 'Kept on this laptop and in a private cloud folder only your account can open - the same one your phone uses, so both see every photo.']
        ].map(([t, b], i) => `<div class="evo-point"><span class="n">0${i + 1}</span><div><b>${t}</b><p>${esc(b)}</p></div></div>`).join('')}</div>
        <div class="evo-label">HOW OFTEN?</div>
        <div class="evo-chips evo-cadence">${S.CADENCES.map(k => chip(S.CADENCE_LABEL[k].toUpperCase(), k === c, `data-cad="${k}"`)).join('')}</div>
        <div class="evo-note">${esc(S.CADENCE_NOTE[c])}</div>
        <div class="evo-go"><label class="evo-remind"><span class="evo-label">REMIND ME AT</span><input class="hm-box" inputmode="numeric" maxlength="5" placeholder="20:00" value="${S.timeText(S.E().reminderMinutes)}"></label>
        <button class="evo-btn solid big" data-act="start">${pro ? 'TAKE PHOTO 1' : 'UNLOCK WITH PRO'}</button></div>
        <div class="evo-private">Private to your account. Backed up to your own cloud folder.</div>
      </div></div>`;
    el.querySelectorAll('[data-cad]').forEach(b => b.onclick = () => { S.setCadence(b.dataset.cad); play('tap'); renderIntro(); });
    const rin = el.querySelector('.evo-remind input'); hmBox(rin, null);
    rin.oninput = e => {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) return;
      const [h, m] = e.target.value.split(':').map(Number);
      if (Number.isFinite(h)) S.set(x => { x.reminderMinutes = h * 60 + (m || 0); x.reminderOn = true; });
    };
    el.querySelector('[data-act="start"]').onclick = () => {
      play('tap');
      if (!requirePro(PRO_REASON)) return;
      if (!S.E().setUp) S.setCadence(S.cadence());
      openCamera();
    };
    artStop = introArt(el.querySelector('.evo-intro-art canvas'));
  }

  // ---- Collection ----
  function renderCollection() {
    const photos = S.all();
    const first = photos[0];
    const day = S.today();
    const streak = S.streak();
    const summary = [`Since ${S.dateText(first.takenAt)}`, S.photosText(photos.length)];
    if (streak >= 2) summary.push(`streak ${streak}`);
    const milestone = S.unseenMilestone();
    const due = S.isDue();
    const canPlay = photos.length >= 2;
    const next = S.nextMilestone();
    const opts = compareOptions();
    if (!opts.some(o => o.index === compareTarget)) compareTarget = 0;
    // The card shows the two newest results; the rest are one click away.
    const allResults = [...R.results()].reverse();
    const shown = resultsExpanded ? allResults : allResults.slice(0, 2);
    const weight = R.weightMode() === 'off' ? null : R.weightState(first.takenAt);

    el.innerHTML = `<div class="evo evo-hub">
      <div class="evo-left" data-rise>
        <div class="evo-cmp" style="--split:50%">
          <img class="after" alt=""><img class="before" alt="">
          <div class="line"><i></i></div>
          <span class="tag l"></span><span class="tag r"></span>
          <span class="hint"></span>
        </div>
        <div class="evo-chips evo-cmp-chips">${opts.map(o => chip(o.label.toUpperCase(), o.index === compareTarget, `data-cmp="${o.index}"`)).join('')}</div>
      </div>
      <div class="evo-right" data-rise>
        <div class="row-between"><div class="evo-eyebrow">EVOLVE</div><button class="evo-icon" data-act="settings" title="Settings">⋮</button></div>
        <div class="evo-day">Day ${day}</div>
        <div class="evo-summary">${esc(summary.join('  ·  '))}</div>
        ${milestone ? `<button class="evo-milestone" data-act="play"><div><div class="e">YOUR FILM IS READY</div><div class="t">${esc(S.spanText(milestone))} of you</div></div><span class="w">WATCH</span></button>` : ''}
        <button class="evo-btn big ${canPlay && !due ? 'solid' : ''} ${canPlay ? '' : 'dim'}" data-act="play">${canPlay ? `▶&nbsp; PLAY YOUR FILM · ${esc(S.spanText(S.spanDays()).toUpperCase())}` : 'YOUR FILM STARTS AT PHOTO 2'}</button>
        <button class="evo-btn big ${due ? 'solid' : ''}" data-act="take">${due ? `TAKE PHOTO · DAY ${day}` : `PHOTO TAKEN · NEXT ${S.nextPhotoText(S.daysUntilDue()).toUpperCase()}`}</button>
        ${next ? `<div class="evo-next">
          <div class="row-between"><div><div class="evo-label">NEXT FILM</div><div class="evo-next-t">${esc(S.spanText(next.days))}</div></div><div class="evo-next-in">in ${next.inDays} ${next.inDays === 1 ? 'day' : 'days'}</div></div>
          ${milestoneBar(S.spanDays())}
        </div>` : ''}
        <div class="evo-card evo-results">
          <div class="row-between"><div class="evo-label">YOUR RESULTS</div><button class="evo-chip" data-act="add-result">+ ADD A RESULT</button></div>
          ${allResults.length ? shown.map(r => { const long = r.value.length > 12; return `<button class="evo-result ${long ? 'long' : ''} ${resultsExpanded ? 'open' : ''}" data-rid="${r.id}"><b>${esc(r.value || r.label)}</b>${r.value && r.label ? `<span>${esc(r.label)}</span>` : ''}<i>›</i></button>`; }).join('')
            : '<div class="evo-hint">They open the proof part of your film.</div>'}
          ${allResults.length > 2 ? `<button class="evo-more" data-act="all-results">${resultsExpanded ? 'SHOW LESS' : `SHOW ALL ${allResults.length}`}</button>` : ''}
        </div>
        ${weight ? `<button class="evo-card evo-weight" data-act="weight"><span class="evo-label">BODY WEIGHT</span><b>${weight.latest != null ? esc(R.kgText(weight.latest)) : '—'}</b><span class="d">${weight.delta != null ? esc(`${weight.delta > 0 ? '+' : ''}${R.kgText(weight.delta)} since day 1`) : weight.latest != null ? esc(S.dateText(weight.latestAt)) : ''}</span><span class="evo-chip ${weight.due ? 'on' : ''}">LOG</span></button>` : ''}
        <div class="row-between evo-grid-head"><div class="evo-label">ALL PHOTOS</div><div class="evo-count">${photos.length}</div></div>
        <div class="evo-grid">${[...photos].reverse().map(p => `<button class="evo-cell" data-name="${p.name}"><img loading="lazy" decoding="async" src="${S.thumbSrc(p)}" alt=""><span>Day ${S.dayNumber(first, p)}</span></button>`).join('')}</div>
      </div></div>`;

    el.querySelectorAll('[data-act="play"]').forEach(b => b.onclick = playFilm);
    el.querySelector('[data-act="take"]').onclick = () => { if (requirePro(PRO_REASON)) openCamera(); };
    el.querySelector('[data-act="settings"]').onclick = openSettings;
    el.querySelector('[data-act="add-result"]').onclick = () => { play('tap'); editResult(null); };
    el.querySelectorAll('[data-rid]').forEach(b => b.onclick = () => editResult(R.results().find(r => String(r.id) === b.dataset.rid)));
    const more = el.querySelector('[data-act="all-results"]');
    if (more) more.onclick = () => { play('tap'); resultsExpanded = !resultsExpanded; renderCollection(); };
    const w = el.querySelector('[data-act="weight"]');
    if (w) w.onclick = () => { play('tap'); logWeightPage(weight.latest); };
    el.querySelectorAll('[data-cmp]').forEach(b => b.onclick = () => { compareTarget = +b.dataset.cmp; play('tap'); renderCollection(); });
    el.querySelectorAll('.evo-cell').forEach(b => b.onclick = () => openViewer(b.dataset.name));
    wireCompare(el.querySelector('.evo-cmp'), opts.length > 0);

    if (justSaved) {
      justSaved = false;
      requestAnimationFrame(() => {
        impact(el.querySelector('.evo-day'));
        if (milestone) { play('shimmer'); popIn(el.querySelector('.evo-milestone')); }
      });
    }
  }

  /** The THEN options that exist: day 1, a year ago, a month ago, a week ago, the previous photo. */
  function compareOptions() {
    const photos = S.all();
    if (photos.length < 2) return [];
    const last = photos.length - 1;
    const now = photos[last].takenAt;
    const out = [{ label: 'Day 1', index: 0 }];
    const closestTo = daysAgo => {
      const target = S.addDays(now, -daysAgo);
      let best = 0;
      photos.forEach((p, i) => { if (Math.abs(p.takenAt - target) < Math.abs(photos[best].takenAt - target)) best = i; });
      const off = Math.abs(S.daysBetween(photos[best].takenAt, target));
      return best !== last && best !== 0 && off <= Math.floor(daysAgo / 6) + 1 ? best : null;
    };
    [[365, 'A year ago'], [30, 'A month ago'], [7, 'A week ago']].forEach(([d, label]) => { const i = closestTo(d); if (i != null) out.push({ label, index: i }); });
    if (photos.length >= 3) out.push({ label: 'Last photo', index: last - 1 });
    return out.filter((o, i) => out.findIndex(x => x.index === o.index) === i);
  }

  /** THEN | NOW: the same pixel column shows the old shoulder and the new one. Drag or click. */
  function wireCompare(box, canCompare) {
    const photos = S.all();
    const first = photos[0], after = photos[photos.length - 1];
    const before = canCompare ? photos[Math.min(compareTarget, photos.length - 2)] : null;
    box.querySelector('.after').src = S.src(after);
    box.querySelector('.tag.r').textContent = `Day ${S.dayNumber(first, after)}`;
    const hint = box.querySelector('.hint');
    if (!before) {
      box.classList.add('single');
      hint.textContent = 'Tomorrow this becomes a comparison.';
      return;
    }
    box.querySelector('.before').src = S.src(before);
    box.querySelector('.tag.l').textContent = `Day ${S.dayNumber(first, before)}`;
    hint.textContent = 'Drag to compare';
    const setSplit = f => box.style.setProperty('--split', `${(Math.min(1, Math.max(0, f)) * 100).toFixed(2)}%`);
    let dragging = false, sweep = null;
    const at = e => { const r = box.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
    box.onpointerdown = e => {
      dragging = true; box.setPointerCapture(e.pointerId);
      cancelAnimationFrame(sweep); hint.classList.add('gone');
      setSplit(at(e));
    };
    box.onpointermove = e => { if (dragging) setSplit(at(e)); };
    box.onpointerup = box.onpointercancel = () => { dragging = false; };
    // A little back-and-forth so the handle announces itself.
    if (motionOn()) {
      const keys = [0.5, 0.78, 0.22, 0.5], start = performance.now() + 350, dur = 1400;
      const step = now => {
        const p = (now - start) / dur;
        if (p >= 1 || !box.isConnected) return setSplit(0.5);
        if (p > 0) {
          const seg = Math.min(2, Math.floor(p * 3)), f = p * 3 - seg, e = f * f * (3 - 2 * f);
          setSplit(keys[seg] + (keys[seg + 1] - keys[seg]) * e);
        }
        sweep = requestAnimationFrame(step);
      };
      sweep = requestAnimationFrame(step);
    }
  }

  // ---- Your results: add or edit one, on a page of its own ----
  function editResult(existing) {
    const P = page(existing ? 'Your result' : 'What did you do?', (b, close, onEnter) => {
      b.innerHTML = `<p class="evo-pnote">Something you achieved since day 1. Write as much as you want - it opens the proof part of your film.</p>
        <label class="evo-plabel">Result</label><textarea class="evo-pfield" rows="1" data-f="value" placeholder="-12 kg · 5 km · First marathon">${esc(existing?.value || '')}</textarea>
        <label class="evo-plabel">What it is</label><textarea class="evo-pfield" rows="1" data-f="label" placeholder="Deadlift · my first race · the job I wanted">${esc(existing?.label || '')}</textarea>
        <button class="evo-pbtn solid" data-act="save">Save</button>${existing ? '<button class="evo-pdanger" data-act="del">Delete</button>' : ''}`;
      const value = b.querySelector('[data-f="value"]'), label = b.querySelector('[data-f="label"]');
      const grow = t => { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 220)}px`; };
      [value, label].forEach(t => { t.oninput = () => grow(t); grow(t); });
      const save = () => {
        R.putResult({ id: existing?.id, value: value.value, label: label.value });
        play('check');
        close();
        render();
      };
      b.querySelector('[data-act="save"]').onclick = save;
      const del = b.querySelector('[data-act="del"]');
      if (del) del.onclick = () => { R.removeResult(existing.id); close(); render(); };
      setTimeout(() => { if (!existing) value.focus(); }, 80);
    });
    return P;
  }

  // ---- Body weight: today's reading ----
  function logWeightPage(latest) {
    page('Today\'s weight', (b, close, onEnter) => {
      b.innerHTML = `<p class="evo-pnote">One reading a day. It lands in Spartan too.</p>
        <label class="evo-plabel">Kilograms</label><input class="evo-pfield big" inputmode="decimal" placeholder="${latest != null ? (latest / 1000).toFixed(1) : '80.0'}">
        <div class="evo-perror"></div><button class="evo-pbtn solid" data-act="save">Save</button>`;
      const input = b.querySelector('input');
      const save = () => {
        const grams = R.parseKg(input.value);
        if (grams == null) { b.querySelector('.evo-perror').textContent = 'Type a weight in kg, like 82.4'; return; }
        R.logWeight(grams);
        play('check');
        close();
        render();
      };
      b.querySelector('[data-act="save"]').onclick = save;
      onEnter(save);
      setTimeout(() => input.focus(), 80);
    });
  }

  // ---- Settings: set like App Preferences, and sized to fit one screen ----
  function openSettings() {
    let bytes = 0;
    const P = page('Settings', (b, close) => {
      const e = S.E(), total = S.all().length;
      const cloudLine = {
        free: 'With Pro, every photo is backed up to your private cloud.',
        'signed-out': 'Sign in with the same account as on your phone and every photo is backed up to your private cloud - and the phone\'s photos come here.',
        syncing: 'Backing up…',
        error: 'The last backup did not finish. It tries again every time you open Evolve.',
        pending: `${cloud.uploadedCount()} of ${total} photos backed up. The rest go up the next time you are online.`,
        ok: `All ${total} photos backed up · ${(e.remoteBytes / 1048576).toFixed(1)} MB. Your phone and this laptop share them.`
      }[cloud.state()];
      b.innerHTML = `
        <section class="evo-psec"><div class="evo-plabel">How often?</div><div class="evo-prow">${S.CADENCES.map(k => pchip(S.CADENCE_LABEL[k], k === S.cadence(), `data-cad="${k}"`)).join('')}</div></section>
        <section class="evo-psec"><div class="evo-plabel">Reminder</div><div class="evo-prow">${pchip(e.reminderOn ? 'On' : 'Off', e.reminderOn, 'data-act="rem"')}<input class="hm-box evo-ptime" inputmode="numeric" maxlength="5" placeholder="20:00" value="${S.timeText(e.reminderMinutes)}"></div></section>
        <section class="evo-psec"><div class="evo-plabel">Body weight · optional</div><div class="evo-prow">${[['off', 'Off'], ['daily', 'Every day'], ['weekly', 'Every week']].map(([k, l]) => pchip(l, k === R.weightMode(), `data-wm="${k}"`)).join('')}</div></section>
        <section class="evo-psec"><div class="evo-plabel">Storage</div><p class="evo-pnote">${total} photos · ${(bytes / 1048576).toFixed(1)} MB on this laptop.<br>${esc(cloudLine)}</p>
          <div class="evo-prow">${cloud.available() ? '<button class="evo-pbtn" data-act="sync">Back up now</button>' : ''}${total ? '<button class="evo-pbtn" data-act="export">Save all photos to a folder</button>' : ''}</div></section>
        ${total ? '<button class="evo-pdanger" data-act="wipe">Delete all photos</button>' : ''}`;
      b.querySelectorAll('[data-cad]').forEach(x => x.onclick = () => { S.setCadence(x.dataset.cad); play('tap'); P.redraw(); render(); });
      b.querySelector('[data-act="rem"]').onclick = () => { S.set(x => { x.reminderOn = !x.reminderOn; }); play('tap'); P.redraw(); };
      hmBox(b.querySelector('.evo-ptime'), null);
      b.querySelector('.evo-ptime').oninput = ev => {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(ev.target.value)) return;
        const [h, m] = ev.target.value.split(':').map(Number);
        if (Number.isFinite(h)) S.set(x => { x.reminderMinutes = h * 60 + (m || 0); x.reminderOn = true; });
        P.redraw();
      };
      b.querySelectorAll('[data-wm]').forEach(x => x.onclick = () => { R.setWeightMode(x.dataset.wm); play('tap'); P.redraw(); render(); });
      const syncBtn = b.querySelector('[data-act="sync"]');
      if (syncBtn) syncBtn.onclick = () => { const p = cloud.sync(); P.redraw(); p.then(() => { if (b.isConnected) P.redraw(); render(); }); };
      const exp = b.querySelector('[data-act="export"]');
      if (exp) exp.onclick = async () => {
        const n = await window.desktop.evo.exportAll();
        if (n >= 0) toast(`${n} photos saved.`);
      };
      const wipe = b.querySelector('[data-act="wipe"]');
      if (wipe) wipe.onclick = async () => {
        close();
        if (!(await confirmSheet('Delete every photo?', `All ${total} photos and every film made from them. There is no undo.`))) return;
        await cloud.deleteAllRemote();
        for (const p of [...S.all()]) await S.remove(p, { refreshAfter: false });
        S.set(x => { x.seenMilestone = 0; x.uploaded = []; });
        await S.refresh();
        cloud.sync();
      };
    });
    window.desktop?.evo?.bytesUsed().then(n => { bytes = n; if (P.el.isConnected) P.redraw(); });
  }

  // ---- One photo ----
  function openViewer(name) {
    let i = S.all().findIndex(p => p.name === name);
    if (i < 0) return;
    const L = layer('evo-viewer', e => {
      if (e.type !== 'keydown') return;
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'Delete') del();
    });
    const draw = () => {
      const photos = S.all(), p = photos[i];
      L.el.innerHTML = `<img src="${S.src(p)}" alt="">
        <div class="evo-v-info"><div class="d">Day ${S.dayNumber(photos[0], p)}</div><div class="t">${esc(S.dateText(p.takenAt))}</div></div>
        <button class="evo-v-nav l" data-d="-1" ${i === 0 ? 'disabled' : ''}>‹</button><button class="evo-v-nav r" data-d="1" ${i === photos.length - 1 ? 'disabled' : ''}>›</button>
        <div class="evo-v-bar"><button class="evo-btn" data-act="del">DELETE</button><button class="evo-btn solid" data-act="close">CLOSE</button></div>`;
      L.el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => step(+b.dataset.d));
      L.el.querySelector('[data-act="close"]').onclick = L.close;
      L.el.querySelector('[data-act="del"]').onclick = del;
    };
    const step = d => { const n = i + d; if (n >= 0 && n < S.all().length) { i = n; draw(); } };
    async function del() {
      if (!(await confirmSheet('Delete this photo?', 'It leaves a gap in your film. There is no undo.'))) return;
      await S.remove(S.all()[i]);
      cloud.sync();
      if (!S.all().length) return L.close();
      i = Math.min(i, S.all().length - 1);
      draw();
    }
    draw();
  }

  // ---- The camera ----
  function openCamera() {
    capture({
      onSaved: () => { justSaved = true; render(); cloud.sync(); }
    });
  }

  // ---- The film ----
  function playFilm() {
    if (!requirePro(PRO_REASON)) return;
    if (S.all().length < 2) return toast('Your film needs at least two photos.');
    play('focus_open');
    openFilm(() => { if (el?.isConnected) render(); });
  }
}

/** The next-film track: one dot per milestone, filled up to where the collection has reached. */
function milestoneBar(span) {
  const marks = span < 365 ? [7, 30, 90, 180, 365] : [365, 730, 1095, 1825, 3650];
  let x = 0;
  for (let i = 0; i < marks.length; i++) {
    if (span >= marks[i]) { x = i / (marks.length - 1); continue; }
    const prev = i === 0 ? 0 : marks[i - 1];
    const f = Math.min(1, Math.max(0, (span - prev) / (marks[i] - prev)));
    x = (Math.max(0, i - 1) + (i === 0 ? 0 : f)) / (marks.length - 1);
    break;
  }
  return `<div class="evo-bar"><div class="track"></div><div class="fill" style="width:${(x * 100).toFixed(1)}%"></div>
    ${marks.map((m, i) => `<div class="mark ${span >= m ? 'on' : ''}" style="left:${(i / (marks.length - 1) * 100).toFixed(2)}%"><i></i><span>${S.shortSpan(m)}</span></div>`).join('')}</div>`;
}

/** The intro's picture of the idea: a figure changing while a day counter runs 1 -> 365. */
function introArt(canvas) {
  const g = canvas.getContext('2d');
  let raf = 0, t0 = performance.now();
  const smooth = x => x * x * (3 - 2 * x);
  const figure = (w, h, p, fill) => {
    const cx = w / 2, headR = w * 0.085, headY = h * 0.36;
    g.fillStyle = fill;
    g.beginPath(); g.arc(cx, headY, headR, 0, Math.PI * 2); g.fill();
    const neckY = headY + headR * 1.35, shoulder = w * (0.25 + 0.09 * p), waist = w * (0.21 - 0.045 * p);
    const shoulderY = neckY + h * 0.04, waistY = h * 0.86;
    g.beginPath();
    g.moveTo(cx - w * 0.05, neckY); g.lineTo(cx + w * 0.05, neckY);
    g.bezierCurveTo(cx + shoulder * 0.8, neckY + h * 0.005, cx + shoulder, shoulderY - h * 0.01, cx + shoulder, shoulderY + h * 0.05);
    g.bezierCurveTo(cx + shoulder * 0.98, shoulderY + h * 0.16, cx + waist, waistY - h * 0.16, cx + waist, waistY);
    g.lineTo(cx - waist, waistY);
    g.bezierCurveTo(cx - waist, waistY - h * 0.16, cx - shoulder * 0.98, shoulderY + h * 0.16, cx - shoulder, shoulderY + h * 0.05);
    g.bezierCurveTo(cx - shoulder, shoulderY - h * 0.01, cx - shoulder * 0.8, neckY + h * 0.005, cx - w * 0.05, neckY);
    g.closePath(); g.fill();
  };
  const frame = now => {
    if (!canvas.isConnected) return;
    const dpr = devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const d = W / 300;
    const t = motionOn() ? ((now - t0) % 4200) / 4200 : 1;
    // 0..0.8 of the loop is the year passing, the rest holds on day 365.
    const p = smooth(Math.min(1, t / 0.8)), fade = t > 0.94 ? 1 - (t - 0.94) / 0.06 : 1;
    g.strokeStyle = 'rgba(255,255,255,.27)'; g.lineWidth = d;
    g.beginPath(); g.roundRect(d, d, W - 2 * d, H - 2 * d, 18 * d); g.stroke();
    const m = 10 * d, len = 14 * d;
    g.strokeStyle = '#fff'; g.lineWidth = 1.6 * d; g.lineCap = 'round';
    g.beginPath();
    g.moveTo(m, m + len); g.lineTo(m, m); g.lineTo(m + len, m);
    g.moveTo(W - m - len, m); g.lineTo(W - m, m); g.lineTo(W - m, m + len);
    g.moveTo(m, H - m - len); g.lineTo(m, H - m); g.lineTo(m + len, H - m);
    g.moveTo(W - m - len, H - m); g.lineTo(W - m, H - m); g.lineTo(W - m, H - m - len);
    g.stroke();
    figure(W, H, 0, 'rgba(255,255,255,.18)');              // day 1, left behind as a ghost
    figure(W, H, p, `rgba(255,255,255,${0.92 * fade})`);
    g.fillStyle = `rgba(255,255,255,${fade})`;
    g.font = `700 ${9 * d}px "Make Yourself Sans", sans-serif`; g.letterSpacing = `${0.22 * 9 * d}px`;
    g.fillText('DAY', 18 * d, 30 * d);
    g.font = `700 ${26 * d}px "Make Yourself Sans", sans-serif`; g.letterSpacing = '0px';
    g.fillText(String(1 + Math.floor(364 * p)), 16 * d, 56 * d);
    g.strokeStyle = 'rgba(255,255,255,.24)'; g.lineWidth = 2 * d;
    g.beginPath(); g.moveTo(18 * d, H - 20 * d); g.lineTo(W - 18 * d, H - 20 * d); g.stroke();
    g.strokeStyle = `rgba(255,255,255,${fade})`;
    g.beginPath(); g.moveTo(18 * d, H - 20 * d); g.lineTo(18 * d + (W - 36 * d) * p, H - 20 * d); g.stroke();
    if (motionOn()) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

// ======================================================================================
// THE CAMERA - everything on it exists to make today's photo line up with every other one.
// ======================================================================================
const GUIDE_SVG = {
  face: `<ellipse cx="150" cy="160" rx="60" ry="80.4" class="d"/>
    <path d="M57 150.4H85M215 150.4H243" /><text x="248" y="153.5">EYES</text>
    <path class="d" d="M6 396C12 336 66 322 112.8 263.7L117 256M294 396C288 336 234 322 187.2 263.7L183 256"/>
    <path d="M150 12V28M150 372V388"/>`,
  body: `<ellipse cx="150" cy="49" rx="16.4" ry="21" class="d"/>
    ${[[28, 42, 'HEAD'], [90, 72, 'SHOULDERS'], [212, 57, 'HIPS'], [374, 60, 'FEET']].map(([y, half, l]) =>
      `<path class="d" d="M${150 - half} ${y}H${150 + half}"/><path d="M${150 - half} ${y - 4}V${y + 4}M${150 + half} ${y - 4}V${y + 4}"/><text x="${Math.min(150 + half + 6, 232)}" y="${y + 3}">${l}</text>`).join('')}
    <path class="d" d="M150 70V374"/>`,
  grid: `<path class="f" d="M100 0V400M200 0V400M0 133.3H300M0 266.7H300"/><path class="d" d="M150 0V400"/>`,
  off: ''
};
const CORNERS = '<path class="b" d="M10 28V10H28M272 10H290V28M10 372V390H28M272 390H290V372"/>';

function capture({ onSaved }) {
  const photos = S.all();
  const prev = photos[photos.length - 1] || null;
  const first = photos[0] || null;
  const prevLabel = prev && first ? `Day ${S.dayNumber(first, prev)}` : '';
  const day = first ? S.daysBetween(first.takenAt, Date.now()) + 1 : 1;
  const replacing = !!S.photoInCurrentSlot();
  let stream = null, devices = [], reviewCanvas = null, reviewUrl = null, counting = null, busy = false, holding = false;

  const L = layer('evo-cap', e => {
    const k = e.code;
    if (e.type === 'keyup') { if (k === 'KeyC' && holding) showPrev(false); return; }
    if (e.repeat) return;
    if (k === 'Space' || k === 'Enter' || k === 'NumpadEnter') { e.preventDefault(); reviewCanvas ? (k === 'Space' ? null : keep()) : shutter(); }
    if (reviewCanvas && (k === 'Backspace' || k === 'KeyR')) leaveReview();
    if (reviewCanvas && k === 'KeyC') showPrev(true);
  });
  L.onClose(() => { stop(); clearInterval(counting?.timer); if (reviewUrl) URL.revokeObjectURL(reviewUrl); });

  L.el.innerHTML = `
    <div class="evo-cap-top">
      <button class="evo-icon" data-act="close" aria-label="Close">✕</button>
      <div class="evo-cap-title"><div class="evo-eyebrow">${replacing ? "REPLACES THIS PERIOD'S PHOTO" : 'PHOTO DAY'}</div><div class="t">Day ${day}</div></div>
      <span class="evo-icon-spacer"></span>
    </div>
    <div class="evo-cap-frame">
      <video autoplay muted playsinline></video>
      ${prev ? `<img class="ghost" src="${S.src(prev)}" alt="">` : ''}
      <svg class="guide" viewBox="0 0 300 400" preserveAspectRatio="none"></svg>
      <img class="shot" alt="">
      <div class="count"></div>
      <div class="flash"></div>
      <button class="perm" hidden></button>
      <span class="hint"></span>
    </div>
    <div class="evo-chips evo-cap-chips">
      <button class="evo-chip" data-act="guide"></button><button class="evo-chip" data-act="ghost"></button><button class="evo-chip" data-act="timer"></button>
    </div>
    <div class="evo-cap-bar shoot">
      <button class="evo-last" data-act="close" title="Back to Evolve">${prev ? `<img src="${S.thumbSrc(prev)}" alt="">` : ''}</button>
      <button class="evo-shutter" data-act="shutter" title="Take photo (Space)"><svg viewBox="0 0 80 80"><circle class="ring" cx="40" cy="40" r="36"/><circle class="arc" cx="40" cy="40" r="36"/><circle class="disc" cx="40" cy="40" r="30"/></svg></button>
      <button class="evo-icon" data-act="flip" title="Switch camera">⟳</button>
    </div>
    <div class="evo-cap-bar review" hidden>
      <button class="evo-btn big" data-act="retake">RETAKE</button>
      <button class="evo-btn big solid" data-act="keep">${replacing ? 'REPLACE' : 'KEEP IT'}</button>
    </div>`;

  const $ = s => L.el.querySelector(s);
  const video = $('video'), frame = $('.evo-cap-frame'), hint = $('.hint'), review = $('.shot');
  L.el.querySelectorAll('[data-act="close"]').forEach(b => b.onclick = L.close);
  $('[data-act="shutter"]').onclick = shutter;
  $('[data-act="retake"]').onclick = leaveReview;
  $('[data-act="keep"]').onclick = keep;
  $('[data-act="flip"]').onclick = () => {
    if (devices.length < 2) return;
    const i = devices.findIndex(d => d.deviceId === S.E().camera);
    S.set(e => { e.camera = devices[(i + 1) % devices.length].deviceId; });
    start();
  };
  $('[data-act="guide"]').onclick = () => { S.set(e => { e.guide = S.GUIDES[(S.GUIDES.indexOf(e.guide) + 1) % S.GUIDES.length]; }); play('tap'); chips(); };
  $('[data-act="ghost"]').onclick = () => { if (!prev) return; S.set(e => { e.ghost = !e.ghost; }); play('tap'); chips(); };
  $('[data-act="timer"]').onclick = () => { S.set(e => { e.timer = e.timer === 0 ? 3 : e.timer === 3 ? 10 : 0; }); play('tap'); chips(); };
  // Press and hold the frame while reviewing: the previous photo flips in until you let go.
  frame.onpointerdown = () => { if (reviewCanvas && prev) showPrev(true); };
  frame.onpointerup = frame.onpointerleave = frame.onpointercancel = () => { if (holding) showPrev(false); };

  function chips() {
    const e = S.E();
    const guide = S.GUIDES.includes(e.guide) ? e.guide : 'face';
    $('[data-act="guide"]').textContent = `GUIDE · ${guide.toUpperCase()}`;
    const ghostOn = e.ghost && !!prev;
    const g = $('[data-act="ghost"]');
    g.textContent = `GHOST · ${e.ghost ? 'ON' : 'OFF'}`;
    g.classList.toggle('on', ghostOn);
    g.classList.toggle('dim', !prev);
    const t = $('[data-act="timer"]');
    t.textContent = e.timer ? `TIMER · ${e.timer}S` : 'TIMER · OFF';
    t.classList.toggle('on', e.timer > 0);
    $('.guide').innerHTML = CORNERS + GUIDE_SVG[guide];
    const ghost = $('.ghost');
    if (ghost) ghost.hidden = !ghostOn || !!reviewCanvas;
    if (!reviewCanvas && !counting) hint.textContent = ghostOn ? 'Line up with your ghost.' : 'Look into the camera. Hold still.';
  }

  async function start() {
    stop();
    const perm = $('.perm');
    perm.hidden = true;
    try {
      const id = S.E().camera;
      stream = await navigator.mediaDevices.getUserMedia({
        video: { ...(id ? { deviceId: { exact: id } } : {}), width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false
      }).catch(err => (id ? navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }) : Promise.reject(err)));
      if (!L.el.isConnected) return stop();
      video.srcObject = stream;
      await video.play().catch(() => {});
      devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      const used = stream.getVideoTracks()[0]?.getSettings().deviceId;
      if (used && used !== S.E().camera) S.set(e => { e.camera = used; });
      $('[data-act="flip"]').hidden = devices.length < 2;
    } catch (err) {
      perm.hidden = false;
      perm.textContent = err?.name === 'NotFoundError' ? 'No camera found on this laptop.' : 'Evolve needs the camera to take your photo. Click to try again.';
      perm.onclick = start;
    }
  }
  function stop() { stream?.getTracks().forEach(t => t.stop()); stream = null; }

  function shutter() {
    if (busy || reviewCanvas) return;
    if (counting) return cancelCount();
    if (!video.videoWidth) return;
    const secs = S.E().timer;
    if (!secs) return snap();
    // The self-timer: a big number over the frame, the ring on the shutter drains like a clock.
    const began = performance.now(), total = secs * 1000;
    const arc = $('.evo-shutter .arc'), num = $('.count');
    L.el.classList.add('counting');
    counting = { timer: setInterval(() => {
      const el = performance.now() - began;
      if (el >= total) { cancelCount(); snap(); return; }
      const left = Math.ceil((total - el) / 1000);
      if (num.textContent !== String(left)) { num.textContent = left; play('tap'); }
      arc.style.strokeDashoffset = String(226.2 * (el / total));
    }, 16) };
    hint.textContent = 'Space again to stop the timer.';
  }
  function cancelCount() {
    clearInterval(counting?.timer);
    counting = null;
    L.el.classList.remove('counting');
    $('.count').textContent = '';
    $('.evo-shutter .arc').style.strokeDashoffset = '0';
    chips();
  }

  /** The frame as stored: mirrored like the preview (a ghost the other way round cannot be lined up), 3:4, 1080x1440. */
  function snap() {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw) return;
    busy = true;
    play('impact');
    const fl = $('.flash');
    fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
    const c = document.createElement('canvas');
    c.width = S.PHOTO_W; c.height = S.PHOTO_H;
    const g = c.getContext('2d');
    let cw = vw, ch = vh;
    if (cw / ch > 3 / 4) cw = ch * 3 / 4; else ch = cw * 4 / 3;
    g.imageSmoothingQuality = 'high';
    g.translate(S.PHOTO_W, 0); g.scale(-1, 1);
    g.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, S.PHOTO_W, S.PHOTO_H);
    c.toBlob(b => {
      busy = false;
      if (!b || !L.el.isConnected) return;
      reviewCanvas = c;
      reviewUrl = URL.createObjectURL(b);
      review.src = reviewUrl;
      L.el.classList.add('reviewing');
      $('.shoot').hidden = true;
      $('.evo-cap-bar.review').hidden = false;
      chips();
      hint.textContent = prev ? `Hold to see ${prevLabel}` : 'Enter keeps it. Backspace retakes.';
      popIn($('.evo-cap-bar.review'));
    }, 'image/jpeg', 0.92);
  }

  function showPrev(on) {
    holding = on;
    review.src = on ? S.src(prev) : reviewUrl;
    hint.textContent = on ? prevLabel : `Hold to see ${prevLabel}`;
  }

  function leaveReview() {
    if (!reviewCanvas) return;
    reviewCanvas = null;
    if (reviewUrl) URL.revokeObjectURL(reviewUrl);
    reviewUrl = null;
    review.removeAttribute('src');
    L.el.classList.remove('reviewing');
    $('.shoot').hidden = false;
    $('.evo-cap-bar.review').hidden = true;
    chips();
  }

  async function keep() {
    if (!reviewCanvas || busy) return;
    busy = true;
    const btn = $('[data-act="keep"]');
    btn.disabled = true;
    try {
      await S.save(reviewCanvas);
      play('check');
      L.close();
      onSaved?.();
    } catch (_) {
      btn.disabled = false;
      toast('Could not save the photo.');
    } finally { busy = false; }
  }

  $('.evo-cap-bar.review').hidden = true;
  chips();
  start();
}

// ======================================================================================
// THE FILM, full window. Click (or Space) pauses, the line at the bottom scrubs, SAVE & SHARE
// renders the MP4 into Videos\Make Yourself and shows it in Explorer.
// ======================================================================================
function openFilm(onDone) {
  const photos = S.all();
  let film = null, frames = null, t = 0, playing = false, last = 0, raf = 0, ended = false, hideTimer = 0, exporting = null;
  const L = layer('evo-film', e => {
    if (e.type !== 'keydown' || exporting) return;
    if (e.code === 'Space') { e.preventDefault(); toggle(); }
    if (e.key === 'ArrowRight') seek(t + 5000);
    if (e.key === 'ArrowLeft') seek(t - 5000);
  });
  L.onClose(() => { cancelAnimationFrame(raf); frames?.close(); if (exporting) exporting.cancel = true; onDone?.(); });
  L.el.innerHTML = `
    <canvas class="evo-film-canvas"></canvas>
    <div class="evo-film-status">CUTTING YOUR FILM</div>
    <div class="evo-film-top"><button class="evo-icon" data-act="close" aria-label="Close">✕</button><button class="evo-btn" data-act="save">SAVE &amp; SHARE</button></div>
    <div class="evo-film-end" hidden><button class="evo-btn big" data-act="replay">WATCH AGAIN</button><button class="evo-btn big solid" data-act="save">SAVE &amp; SHARE</button></div>
    <div class="evo-scrub"><div class="track"><div class="fill"></div><div class="ticks"></div><i class="knob"></i></div></div>
    <div class="evo-export" hidden><div class="txt"></div><button class="evo-btn" data-act="cancel">CANCEL</button></div>`;
  const $ = s => L.el.querySelector(s);
  const canvas = $('.evo-film-canvas'), ctx = canvas.getContext('2d', { alpha: false });
  L.el.querySelectorAll('[data-act="close"]').forEach(b => b.onclick = L.close);
  L.el.querySelectorAll('[data-act="save"]').forEach(b => b.onclick = startExport);
  $('[data-act="replay"]').onclick = () => { showEnd(false); seek(0); setPlaying(true); };
  $('[data-act="cancel"]').onclick = () => { if (exporting) exporting.cancel = true; };
  canvas.onclick = () => toggle();
  L.el.onpointermove = () => { controls(true); if (playing) hideSoon(); };

  (async () => {
    await Promise.all([document.fonts.load('700 100px "Make Yourself Sans"'), document.fonts.load('400 100px "Make Yourself Sans"')]).catch(() => {});
    // Your own typed results first, then what the app measured.
    const ach = R.forFilm(photos.length >= 2 ? computeAchievements(photos[0].takenAt) : []);
    if (!L.el.isConnected) return;
    S.markMilestoneSeen();
    frames = new Frames(photos, 1080);
    film = new Film(photos, ach, frames);
    frames.prefetch(0);
    await Promise.all([frames.load(0), frames.softReady.catch(() => {})]);
    if (!L.el.isConnected) return;
    $('.evo-film-status').hidden = true;
    $('.ticks').innerHTML = film.chapters.slice(1).map(c => `<i style="left:${(c / film.durationMs * 100).toFixed(2)}%"></i>`).join('');
    wireScrub();
    setPlaying(true);
    hideSoon(2200);
  })();

  function size() {
    // The film is portrait 9:16 - the exported file's shape - as tall as the window allows.
    const dpr = devicePixelRatio || 1;
    const H = L.el.clientHeight, W = Math.min(L.el.clientWidth, H * 9 / 16);
    const w = Math.round(W * dpr), h = Math.round(W * 16 / 9 * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; canvas.style.width = `${W}px`; canvas.style.height = `${W * 16 / 9}px`; }
  }
  function drawNow() { if (!film) return; size(); film.draw(ctx, canvas.width, canvas.height, t); progress(); }
  function tick(now) {
    raf = 0;
    if (!playing || !film) return;
    const dt = Math.min(100, now - last);
    last = now;
    // THE CLOCK WAITS FOR THE PICTURES: if the next frame is not decoded, time does not move.
    const next = Math.min(film.durationMs, t + dt);
    const i = film.frameIndexAt(next);
    frames.prefetch(i, 10);
    if (film.framesAt(next).every(k => frames.isReady(k))) t = next;
    drawNow();
    if (t >= film.durationMs) { setPlaying(false); ended = true; showEnd(true); controls(true); return; }
    raf = requestAnimationFrame(tick);
  }
  function setPlaying(on) {
    playing = on;
    if (on) { if (ended || t >= film.durationMs) { t = 0; ended = false; } last = performance.now(); if (!raf) raf = requestAnimationFrame(tick); hideSoon(); }
    else { cancelAnimationFrame(raf); raf = 0; controls(true); drawNow(); }
  }
  function toggle() { if (!film) return; showEnd(false); setPlaying(!playing); }
  function seek(ms) {
    if (!film) return;
    t = Math.max(0, Math.min(film.durationMs - 1, ms));
    ended = false; showEnd(false);
    frames.prefetch(film.frameIndexAt(t), 6);
    Promise.all(film.framesAt(t).map(k => frames.load(k))).then(drawNow);
    drawNow();
  }
  function progress() {
    const f = film ? t / film.durationMs : 0;
    $('.evo-scrub .fill').style.width = `${f * 100}%`;
    $('.evo-scrub .knob').style.left = `${f * 100}%`;
  }
  function wireScrub() {
    const track = $('.evo-scrub .track');
    let drag = false, was = false;
    const at = e => { const r = track.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
    track.onpointerdown = e => { drag = true; was = playing; setPlaying(false); track.setPointerCapture(e.pointerId); seek(at(e) * film.durationMs); };
    track.onpointermove = e => { if (drag) seek(at(e) * film.durationMs); };
    track.onpointerup = track.onpointercancel = () => { if (!drag) return; drag = false; if (was) setPlaying(true); };
  }
  function controls(on) {
    clearTimeout(hideTimer);
    L.el.classList.toggle('bare', !on);
  }
  function hideSoon(ms = 1400) { clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (playing && !exporting) L.el.classList.add('bare'); }, ms); }
  function showEnd(on) {
    const e = $('.evo-film-end');
    if (on === !e.hidden) return;
    e.hidden = !on;
    if (on) popIn(e);
  }

  async function startExport() {
    if (exporting || !film) return;
    setPlaying(false);
    const job = exporting = { cancel: false };
    const box = $('.evo-export'), txt = box.querySelector('.txt');
    box.hidden = false;
    txt.innerHTML = 'Rendering your film<br>0%';
    try {
      const bytes = await exportFilm(photos, film.ach, {
        progress: p => { txt.innerHTML = `Rendering your film<br>${Math.round(p * 100)}%`; },
        cancelled: () => job.cancel
      });
      await window.desktop.evo.saveFilm(bytes);
      play('shimmer');
      toast('Saved to Videos / Make Yourself.', { ms: 3200 });
    } catch (e) {
      if (!(e instanceof Cancelled)) { console.warn('evolution export', e); toast('Could not render the film on this laptop.'); }
    } finally {
      exporting = null;
      box.hidden = true;
    }
  }
  addEventListener('resize', drawNow);
  L.onClose(() => removeEventListener('resize', drawNow));
}

// ======================================================================================
// THE REMINDER - photo day, at the time you chose; and once, when a new film is ready.
// ======================================================================================
export async function startEvolution(notify) {
  await S.refresh().catch(() => {});
  const check = () => {
    const e = S.E();
    if (!e.setUp || !isPro()) return;
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    const key = S.slotKey(S.cadence(), now.getTime());
    if (e.reminderOn && mins >= e.reminderMinutes && S.isDue() && e.notifiedSlot !== key) {
      S.set(x => { x.notifiedSlot = key; });
      const photos = S.all(), streak = S.streak();
      const body = !photos.length ? 'Photo 1. The one every other photo gets compared to.'
        : streak >= 2 ? `Day ${S.today()}. ${streak} in a row.`
          : `Day ${S.today()}. Stand in the same spot. Ten seconds.`;
      notify('Photo day.', body, () => openEvolution());
    }
    const m = S.unseenMilestone();
    if (m && e.announcedMilestone !== m) {
      S.set(x => { x.announcedMilestone = m; });
      notify('Your film is ready.', `${S.spanText(m)} of you, cut into one film. Watch it.`, () => openEvolution());
    }
  };
  check();
  setInterval(check, 30000);
  // Signed in later, or Pro arrived: bring the phone's photos down.
  let synced = false;
  setInterval(() => { if (!synced && cloud.available()) { synced = true; cloud.sync(); } }, 20000);
}
