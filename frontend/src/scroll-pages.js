// A real button remains available for keyboard users and for a failed page.
// Check only on downward scroll. On very tall screens first fill the viewport.
export function followList(button, load) {
  if (!button) return () => {};
  let previousY = window.scrollY;
  let frame;
  let stopped = false;
  const run = manual => {
    if (button.disabled || !button.isConnected || stopped) return;
    if (!manual && button.dataset.retry) return;
    load(manual);
  };
  const check = () => {
    frame = null;
    const { top, bottom } = button.getBoundingClientRect();
    const moved = window.scrollY > previousY;
    previousY = window.scrollY;
    const fits = document.documentElement.scrollHeight <= window.innerHeight + 1;
    if ((moved || fits) && bottom > 0 && top <= window.innerHeight + 120) run(false);
  };
  const schedule = () => { frame ??= requestAnimationFrame(check); };
  const click = () => run(true);
  button.addEventListener('click', click);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  schedule();
  return () => {
    stopped = true;
    if (frame != null) cancelAnimationFrame(frame);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    button.removeEventListener('click', click);
  };
}

export function appendPage(previous, next) {
  const seen = new Set(previous.listings.map(row => row.id));
  const added = next.listings.filter(row => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
  const nextOffset = next.nextOffset > previous.nextOffset && added.length ? next.nextOffset : null;
  return { ...next, listings: previous.listings.concat(added), nextOffset };
}
