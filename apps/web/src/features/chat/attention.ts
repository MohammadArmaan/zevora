/**
 * "Is the person actually looking at Zevora?" A visible but unfocused window, or one nobody has
 * touched for a while, counts as away: that drives presence, read receipts and unread emails.
 */
const IDLE_MS = 2 * 60_000;
const ACTIVITY = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export function hasAttention(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

/** Calls `report` with the current state now and whenever it changes. Returns a cleanup. */
export function watchAttention(report: (state: 'online' | 'away') => void): () => void {
  let idle = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: 'online' | 'away' | undefined;

  const update = () => {
    const state = !idle && hasAttention() ? 'online' : 'away';
    if (state === last) return;
    last = state;
    report(state);
  };
  const touch = () => {
    idle = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      idle = true;
      update();
    }, IDLE_MS);
    update();
  };

  for (const name of ACTIVITY) window.addEventListener(name, touch, { passive: true });
  window.addEventListener('focus', touch);
  window.addEventListener('blur', update);
  document.addEventListener('visibilitychange', update);
  touch();

  return () => {
    clearTimeout(timer);
    for (const name of ACTIVITY) window.removeEventListener(name, touch);
    window.removeEventListener('focus', touch);
    window.removeEventListener('blur', update);
    document.removeEventListener('visibilitychange', update);
  };
}
