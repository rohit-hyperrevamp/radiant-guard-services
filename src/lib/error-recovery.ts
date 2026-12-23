/**
 * How the root error screen recovers before it ever shows "This page didn't load"
 * (owner 20-Dec: that screen should never reach people).
 * - stale build (a page file from an older deploy): reload, up to 2 times in 2 minutes;
 * - no internet: wait for the connection, then reload;
 * - any other crash: retry the page quietly once per path in 20 seconds.
 */
export function isStaleBuildError(error: unknown): boolean {
  const message = `${(error as Error)?.name}: ${(error as Error)?.message}`.toLowerCase();
  return (
    message.includes("chunkloaderror") ||
    message.includes("dynamically imported module") ||
    message.includes("failed to fetch module script") ||
    message.includes("importing a module script failed") ||
    message.includes("unable to preload css") ||
    message.includes("error loading dynamically") ||
    // A page file from another release loads but no longer carries the page.
    message.includes("(reading 'component')")
  );
}

export function isNetworkError(error: unknown, online: boolean): boolean {
  if (!online) return true;
  const message = `${(error as Error)?.name}: ${(error as Error)?.message}`.toLowerCase();
  return (
    message.includes("failed to fetch") ||
    message.includes("networkerror") ||
    message.includes("load failed") ||
    message.includes("network request failed")
  );
}

/** Timestamps kept under `key`; true (and the attempt recorded) when fewer than `max` fall within `windowMs`. */
export function takeAttempt(
  store: Pick<Storage, "getItem" | "setItem">,
  key: string,
  max: number,
  windowMs: number,
  now: number,
): boolean {
  let list: number[] = [];
  try {
    const v = JSON.parse(store.getItem(key) ?? "[]");
    list = Array.isArray(v) ? v.filter((t) => typeof t === "number" && now - t < windowMs) : [];
  } catch {
    list = [];
  }
  if (list.length >= max) return false;
  list.push(now);
  try {
    store.setItem(key, JSON.stringify(list));
  } catch {
    /* ignore */
  }
  return true;
}
