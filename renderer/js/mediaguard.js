// Sound belongs to the page you are looking at. Every page lives in the pager at once (and the
// neighbours are rendered ahead), so a dream video with its sound on kept playing on Tasks,
// Settings, under the Accountability Mirror... This guard lets a <video>/<audio> be heard only
// while it is on the visible page - or in the full-window screen on top - and the window is shown.
// Everything else is muted and paused; looping videos start again when you come back.
//
// A media element says whether it WANTS sound with data-sound="1" / "0". Without it, its own
// muted attribute decides (a live camera stays muted, a voice note plays aloud).

let getPage = () => null;

function zone() {
  if (document.hidden) return null;
  // Focus covers everything; while it is up nothing behind it is heard.
  const focus = document.getElementById('focus-layer');
  if (focus?.classList.contains('on')) return focus;
  // Evolution's camera and film cover even a full-window screen.
  const evo = [...document.querySelectorAll('.evo-layer')];
  if (evo.length) return evo[evo.length - 1];
  const screens = [...document.querySelectorAll('.screen.show')];
  return screens.length ? screens[screens.length - 1] : getPage();
}

export function guardMedia() {
  const z = zone();
  document.querySelectorAll('video, audio').forEach(m => {
    const inZone = !!z && z.contains(m);
    if (!inZone) {
      m.muted = true;
      if (!m.paused) {
        // A looping picture comes back to life when you return; a note you played does not.
        if (m.loop || m.autoplay) m.dataset.guardPaused = '1';
        m.pause();
      }
      return;
    }
    m.muted = m.dataset.sound != null ? m.dataset.sound !== '1' : m.defaultMuted;
    if (m.dataset.guardPaused) {
      delete m.dataset.guardPaused;
      m.play().catch(() => {});
    }
  });
}

let queued = false;
function soon() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; guardMedia(); });
}

/** pageEl() returns the page in view. New media re-run the guard by themselves; go() and
 *  screen.js call guardMedia() when the page or the screen on top changes. */
export function startMediaGuard(pageEl) {
  getPage = pageEl;
  new MutationObserver(muts => {
    if (muts.some(m => [...m.addedNodes].some(n => n.nodeType === 1 && (n.matches('video, audio, .screen') || n.querySelector?.('video, audio'))))) soon();
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', guardMedia);
  // A video that is still loading when it gets muted can start itself later - check once it plays.
  document.addEventListener('play', e => { if (e.target.matches?.('video, audio')) soon(); }, true);
  guardMedia();
}
