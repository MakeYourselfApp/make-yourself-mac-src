// THE APP'S OWN SCROLL MARK. No scrollbars anywhere (css/screens.css hides them): one white line
// that exists only while something is being scrolled. It appears on the right edge of whatever is
// moving - a page, the Tasks panel, the Dashboard's list - rides down and up with it like the
// bar under the page names, and fades out a moment after the scrolling stops.
const line = document.createElement('div');
line.id = 'scroll-line';
let hide = 0;

function show(el) {
  const max = el.scrollHeight - el.clientHeight;
  if (max < 2) return;
  const r = el.getBoundingClientRect();
  const h = Math.max(26, r.height * el.clientHeight / el.scrollHeight);
  const y = r.top + (r.height - h) * Math.min(1, Math.max(0, el.scrollTop / max));
  line.style.height = h + 'px';
  line.style.transform = `translate(${Math.round(r.right - 5)}px, ${y}px)`;
  line.classList.add('on');
  clearTimeout(hide);
  hide = setTimeout(() => line.classList.remove('on'), 650);
}

export function mountScrollLine() {
  document.body.appendChild(line);
  // scroll does not bubble: caught on the way down, so one listener sees every scrolling element
  document.addEventListener('scroll', e => {
    const el = e.target === document ? document.scrollingElement : e.target;
    if (el && el.nodeType === 1 && el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT') show(el);
  }, { capture: true, passive: true });
}
