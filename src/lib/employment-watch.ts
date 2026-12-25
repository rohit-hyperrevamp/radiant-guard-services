/**
 * When to ask again whether this person still works here (signing them out if not). Every minute while
 * the tab is on screen, never while hidden, and always at once when it comes back. Clicking between
 * windows asks at most every 30 seconds.
 */
export const EMPLOYMENT_EVERY_MS = 60_000;
export const EMPLOYMENT_FOCUS_GAP_MS = 30_000;

export function watchEmployment(check: () => Promise<void>): () => void {
  let stopped = false;
  let running = false;
  let again = false;
  let last = -Infinity;
  let timer: number | undefined;
  const visible = () => document.visibilityState === "visible";
  const run = async () => {
    if (stopped || !visible()) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    last = Date.now();
    try {
      await check();
    } catch {
      /* Network failures never force sign-out. */
    } finally {
      running = false;
      if (again) {
        again = false;
        void run();
      }
    }
  };
  const tick = () => {
    if (!running) void run();
  };
  const start = () => {
    window.clearInterval(timer);
    timer = visible() ? window.setInterval(tick, EMPLOYMENT_EVERY_MS) : undefined;
  };
  const onVisibility = () => {
    start();
    void run();
  };
  const onFocus = () => {
    if (!running && Date.now() - last >= EMPLOYMENT_FOCUS_GAP_MS) void run();
  };
  const onOnline = () => void run();
  void run();
  start();
  window.addEventListener("focus", onFocus);
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
