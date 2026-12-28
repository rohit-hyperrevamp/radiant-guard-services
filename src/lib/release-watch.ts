/**
 * A page left open keeps running the release it was opened with: on 28-Dec a contract was saved for two hours from an older
 * page that did not know the new rule. When a newer release is live, the next change of page loads it, so nothing
 * that is being typed is ever lost.
 */
declare const __STYLE_VERSION__: string;
const EVERY_MS = 10 * 60_000;

export const isNewRelease = (mine: string, live: string) => /^[0-9a-f]{12}$/.test(live) && /^[0-9a-f]{12}$/.test(mine) && live !== mine;

type RouterLike = { subscribe: (event: "onBeforeNavigate", fn: (e: { pathChanged: boolean; toLocation: { href: string } }) => void) => () => void };

export function watchRelease(router: RouterLike) {
  const mine = typeof __STYLE_VERSION__ === "string" ? __STYLE_VERSION__ : "";
  let stale = false;
  let last = Date.now();
  const check = async () => {
    if (stale || document.visibilityState !== "visible" || !navigator.onLine || Date.now() - last < EVERY_MS) return;
    last = Date.now();
    try {
      const res = await fetch("/release.txt", { cache: "no-store" });
      if (res.ok) stale = isNewRelease(mine, (await res.text()).trim());
    } catch {
      /* no connection: asked again later */
    }
  };
  document.addEventListener("visibilitychange", () => void check());
  window.setInterval(() => void check(), 60_000);
  router.subscribe("onBeforeNavigate", (e) => {
    if (stale && e.pathChanged && navigator.onLine) window.location.assign(e.toLocation.href);
  });
}
