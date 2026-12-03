// THE LOCK'S OWN PAGE - the phone's ui/LockPage for the laptop. Every moment the app asks for,
// sets or hands over a secret: the app lock at start, its password in Settings, the recovery
// code, the Accountability Mirror's password.
//
// One full-window black page instead of a sheet with two fields: the keyhole mark, a headline in
// the app's face, one field at a time and the white pill. Black in every colour style - it is a
// door, not a page of the app.
//
// THE KEY. Every password tried is a key sent at the lock: a wrong one is a grey key that hits
// the disc, does not go in and falls away; the right one is the only WHITE key - it slides into
// the keyhole, turns, and the keyhole turns with it. Same timings as the phone's LockGlyph.
import { toast } from './ui.js';
import { motionOn } from './motion.js';
import { play } from './sound.js';

const outExpo = x => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const MARK = `<svg class="lk-mark" viewBox="0 0 240 60" aria-hidden="true">
  <defs><clipPath id="lk-clip"><rect x="61" y="-20" width="200" height="100"/></clipPath></defs>
  <g class="lk-lock"><circle cx="30" cy="30" r="30" fill="#fff"/>
    <g class="lk-hole"><circle cx="30" cy="25.8" r="6" fill="#000"/><path d="M27 25.8H33L35.7 43.8H24.3Z" fill="#000"/></g></g>
  <g clip-path="url(#lk-clip)"><g class="lk-key" opacity="0">
    <rect x="0" y="-2.5" width="46" height="5" rx="2.5"/><rect x="4" y="0" width="5" height="9"/><rect x="13" y="0" width="5" height="7"/>
    <circle cx="55" cy="0" r="10" fill="none" stroke-width="5"/></g></g></svg>`;

/** The page itself. Returns the handles the flows below drive. */
function open({ cancellable, onCancel }) {
  const el = document.createElement('div');
  el.className = 'lockpage';
  el.innerHTML = `<button class="lk-close" aria-label="Close" ${cancellable ? '' : 'hidden'}>✕</button><div class="lk-steps"></div>
    <div class="lk-col">${MARK}<div class="lk-eyebrow"></div><h1 class="lk-title"></h1><p class="lk-body"></p>
      <div class="lk-field"><input class="lk-input" autocomplete="off" spellcheck="false"><button class="lk-show" type="button">SHOW</button></div>
      <div class="lk-code" hidden></div><div class="lk-error"></div>
      <button class="lk-go"></button><button class="lk-link" hidden></button><button class="lk-second" hidden></button></div>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const $ = s => el.querySelector(s);
  const input = $('.lk-input'), field = $('.lk-field'), hole = $('.lk-hole'), key = $('.lk-key'), lock = $('.lk-lock');
  let submit = () => {}, busy = false, closed = false, raf = 0, turn = 1, turnRaf = 0;

  const setTurn = v => { turn = v; hole.setAttribute('transform', `rotate(${-90 * v} 30 30)`); };
  /** The keyhole lies on its side while the door is open and stands upright when it is locked. */
  function setOpen(isOpen, animate) {
    cancelAnimationFrame(turnRaf);
    const to = isOpen ? 1 : 0, from = turn;
    if (!animate || !motionOn()) return setTurn(to);
    const t0 = performance.now();
    const step = now => {
      const u = clamp((now - t0) / 420, 0, 1), t = u - 1;
      setTurn(from + (to - from) * (t * t * (2.9 * t + 1.9) + 1));        // out-back, like the phone
      if (u < 1) turnRaf = requestAnimationFrame(step);
    };
    turnRaf = requestAnimationFrame(step);
  }

  /** Sends a key at the lock. right: the white one goes in and turns (onTurn at that moment). */
  function sendKey(right, onTurn = () => {}) {
    cancelAnimationFrame(raf);
    if (!motionOn()) return onTurn();
    const far = 30 + 130, seated = 3, blocked = 31;
    const dur = right ? 900 : 620, t0 = performance.now();
    let turned = false;
    key.setAttribute('fill', '#fff'); key.setAttribute('stroke', '#fff');
    const place = (tip, alpha, twist = 1, tilt = 0) => {
      key.setAttribute('opacity', alpha.toFixed(3));
      key.setAttribute('transform', `translate(${30 + tip} 30) rotate(${tilt}) scale(1 ${twist})`);
    };
    const frame = now => {
      const u = clamp((now - t0) / dur, 0, 1);
      if (right) {
        const tip = far + (seated - far) * outExpo(clamp(u / 0.38, 0, 1));
        let twist = 1;
        if (u >= 0.4) {
          if (!turned) { turned = true; onTurn(); }
          twist = 1 - 0.8 * Math.sin(clamp((u - 0.4) / 0.3, 0, 1) * Math.PI);    // seen edge-on as it turns
        }
        place(tip, clamp(u / 0.12, 0, 1), twist);
      } else {
        const hit = 0.32;
        if (u < hit) place(far + (blocked - far) * (u / hit) ** 2, clamp(u / 0.1, 0, 1) * 0.45);
        else {
          const w = (u - hit) / (1 - hit), out = 1 - (1 - w) * (1 - w);
          place(blocked + 46 * out, 0.45 * (1 - w), 1, 26 * out);
          lock.setAttribute('transform', `translate(${Math.sin(w * Math.PI * 5) * (1 - w) * 7} 0)`);
        }
      }
      if (u < 1) raf = requestAnimationFrame(frame);
      else if (!right) { key.setAttribute('opacity', '0'); lock.removeAttribute('transform'); }
    };
    raf = requestAnimationFrame(frame);
  }

  function rise() {
    if (!motionOn()) return;
    [...$('.lk-col').children].filter(c => !c.hidden).forEach((c, i) => c.animate(
      [{ opacity: 0, transform: 'translateY(20px)' }, { opacity: getComputedStyle(c).opacity, transform: 'none' }],
      { duration: 520, delay: i * 45, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }));
  }

  /** One screen of the page. Called again to move to the next step - the words change in place. */
  function stage({ eyebrow = '', title, body = '', placeholder = 'Password', primary, secret = true, step = 0, steps = 0, link, onLink, second, onSecond, onSubmit, open: isOpen = true }) {
    busy = false;
    submit = onSubmit;
    $('.lk-eyebrow').textContent = eyebrow;
    $('.lk-title').textContent = title;
    $('.lk-body').textContent = body;
    $('.lk-error').textContent = '';
    field.hidden = false; field.classList.remove('wrong');
    $('.lk-code').hidden = true;
    input.value = '';
    input.placeholder = placeholder;
    input.type = secret ? 'password' : 'text';
    input.classList.toggle('code', !secret);
    $('.lk-show').hidden = !secret;
    $('.lk-show').textContent = 'SHOW';
    $('.lk-go').textContent = primary;
    $('.lk-go').onclick = go;
    const l = $('.lk-link'); l.hidden = !link; l.textContent = link || ''; l.onclick = () => onLink?.();
    const s = $('.lk-second'); s.hidden = !second; s.textContent = second || ''; s.onclick = () => onSecond?.();
    $('.lk-steps').innerHTML = Array.from({ length: steps }, (_, i) => `<i class="${i < step ? 'on' : ''}"></i>`).join('');
    setOpen(isOpen, false);
    rise();
    setTimeout(() => input.focus(), 60);
  }

  /** The recovery code, shown once: big, monospaced, with COPY beside the only way out. */
  function code({ eyebrow, title, body, code: text, done, onDone }) {
    busy = false;
    $('.lk-eyebrow').textContent = eyebrow;
    $('.lk-title').textContent = title;
    $('.lk-body').textContent = body;
    $('.lk-error').textContent = '';
    field.hidden = true;
    const box = $('.lk-code'); box.hidden = false; box.textContent = text;
    $('.lk-go').textContent = done;
    $('.lk-go').onclick = () => { close(); onDone?.(); };
    $('.lk-link').hidden = true;
    const s = $('.lk-second'); s.hidden = false; s.textContent = 'COPY';
    s.onclick = () => { navigator.clipboard.writeText(text); toast('Copied'); };
    $('.lk-steps').innerHTML = '';
    setOpen(false, false);
    rise();
  }

  const go = () => { if (!busy) submit(input.value); };

  /** Wrong: the field turns red and shakes, a grey key bounces off the lock. The page stays. */
  function fail(message, clear = true) {
    if (clear) input.value = '';
    $('.lk-error').textContent = message;
    field.classList.add('wrong');
    sendKey(false);
    if (motionOn()) field.animate([0, -12, 10, -7, 5, -2, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 380, easing: 'ease-out' });
    input.focus();
  }

  /** Right: the white key goes in and turns, and the page leaves once that has been seen. */
  function succeed(isOpen, then) {
    if (busy) return;
    busy = true;
    if (!motionOn()) { play('shimmer'); close(); then(); return; }
    sendKey(true, () => {
      play('shimmer');
      setOpen(isOpen, true);
      lock.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'cubic-bezier(.16,1,.3,1)' });
    });
    setTimeout(() => { close(); then(); }, 880);
  }

  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf); cancelAnimationFrame(turnRaf);
    removeEventListener('keydown', keys, true);
    el.classList.remove('show');
    setTimeout(() => el.remove(), motionOn() ? 260 : 0);
  }
  const cancel = () => { if (cancellable && !busy) { close(); onCancel?.(); } };
  // The page owns the keyboard while it is up: nothing under it may answer a key.
  const keys = e => {
    if (e.ctrlKey && !['a', 'c', 'v', 'x'].includes(e.key.toLowerCase())) return;        // zoom keys stay the app's
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    if (e.key === 'Enter' && !field.hidden) { e.preventDefault(); go(); }
  };
  addEventListener('keydown', keys, true);
  $('.lk-close').onclick = cancel;
  $('.lk-show').onclick = () => {
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    $('.lk-show').textContent = hidden ? 'HIDE' : 'SHOW';
    input.focus();
  };
  input.oninput = () => {
    if ($('.lk-error').textContent) { $('.lk-error').textContent = ''; field.classList.remove('wrong'); }
    if (motionOn()) lock.animate([{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 110 });
  };
  return { stage, code, fail, succeed, close };
}

// ---------- The flows ----------

/**
 * Asks for a password (or, with secret:false, a recovery code). verify(value) answers true or
 * false. Resolves true once it is right; false when closed; 'link' / 'second' when one of the
 * page's own exits was taken.
 */
export function askSecret({ eyebrow = 'LOCKED', title, body, placeholder, primary = 'UNLOCK', secret = true, cancellable = true, link, second, wrong = 'Wrong password', verify }) {
  return new Promise(resolve => {
    const page = open({ cancellable, onCancel: () => resolve(false) });
    page.stage({
      eyebrow, title, body, placeholder, primary, secret, link, second, open: false,
      onLink: () => { page.close(); resolve('link'); },
      onSecond: () => { page.close(); resolve('second'); },
      onSubmit: async value => {
        if (!value) return;
        if (await verify(value)) page.succeed(true, () => resolve(true));
        else page.fail(wrong, secret);
      }
    });
  });
}

/** Choose a password, then type it again. Resolves the password, or null when closed. */
export function chooseSecret({ eyebrow = 'APP LOCK', title = 'Set a password', body, min = 4, again = 'Type it again, so a slip of the finger can\'t lock you out.' }) {
  return new Promise(resolve => {
    const page = open({ cancellable: true, onCancel: () => resolve(null) });
    const first = () => page.stage({
      eyebrow, title, body: body || `At least ${min} characters. It stays on this laptop only.`,
      placeholder: 'New password', primary: 'CONTINUE', step: 1, steps: 2,
      onSubmit: value => {
        if (value.length < min) return page.fail(`Use at least ${min} characters`, false);
        page.stage({
          eyebrow, title: 'Once more', body: again, placeholder: 'Confirm password', primary: 'SAVE PASSWORD', step: 2, steps: 2,
          link: 'Start over', onLink: first,
          onSubmit: second => {
            if (second !== value) return page.fail('Passwords do not match');
            page.succeed(false, () => resolve(value));
          }
        });
      }
    });
    first();
  });
}

/** The one time a recovery code can be read. Resolves when "I've saved it" is pressed. */
export function showRecoveryCode(code) {
  return new Promise(resolve => {
    const page = open({ cancellable: false });
    page.code({
      eyebrow: 'SHOWN ONCE', title: 'Your recovery code',
      body: 'Write this down or save it in your password manager. It is shown once and cannot be recovered - if you forget your password, this is your way back in.',
      code, done: 'I\'VE SAVED IT', onDone: resolve
    });
  });
}

export const lockPageOpen = () => !!document.querySelector('.lockpage');
