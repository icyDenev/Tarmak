/**
 * Keeps the picture as large as the window. Some phones report that the window turned before they know its new size,
 * and never report again, so the picture would keep the old shape. Here the page itself is watched, and the
 * change is passed on once more as soon as the window and the page agree.
 */
export function followWindow() {
  const page = document.documentElement;
  const now = () => `${window.innerWidth}x${window.innerHeight}`;
  let told = now(), until = 0, waiting = false;
  const look = () => {
    waiting = false;
    const size = now();
    if (size !== told) {
      told = size;
      window.dispatchEvent(new Event('resize'));
    }
    const settled = Math.abs(page.clientWidth - window.innerWidth) < 2 && Math.abs(page.clientHeight - window.innerHeight) < 2;
    if (!settled && performance.now() < until) wait();
  };
  const wait = () => {
    if (waiting) return;
    waiting = true;
    setTimeout(look, 60);
  };
  const turned = () => {
    until = performance.now() + 4000;
    wait();
  };
  new ResizeObserver(turned).observe(page);
  window.addEventListener('orientationchange', turned);
  document.addEventListener('fullscreenchange', turned);
  window.visualViewport?.addEventListener('resize', turned);
}
