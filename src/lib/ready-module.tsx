import { useEffect, useSyncExternalStore, type ComponentType } from "react";
import { whenIdle } from "@/components/DashboardLazy";
import { quietly } from "@/lib/quiet-import";

/**
 * Screens kept out of the first download that must still open the moment they are due (duty notice,
 * shift start, log in / out). `useReady()` in the shell fetches them quietly once the browser is
 * idle; afterwards a part renders at once, with no loading state. A part that is due before that
 * starts its own download and keeps trying until it shows.
 */
const RETRY_MS = [1_000, 3_000, 10_000, 30_000];

export function readyModule<M extends object>(load: () => Promise<M | undefined>) {
  let mod: M | undefined;
  let pending: Promise<M | undefined> | null = null;
  let waiting = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const attempt = (quiet: boolean): Promise<M | undefined> => {
    if (mod) return Promise.resolve(mod);
    pending ??= (quiet ? quietly(load) : load().catch(() => undefined))
      .then((m) => {
        if (m) {
          mod = m;
          listeners.forEach((l) => l());
        }
        return m;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };

  /** A part is due now: keep trying while it is wanted. */
  const need = async (tries = 0): Promise<void> => {
    clearTimeout(timer);
    if (mod || !waiting) return;
    if (await attempt(false)) return;
    clearTimeout(timer);
    timer = setTimeout(() => void need(tries + 1), RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
  };

  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  };

  return {
    /** Fetch in the background; resolves false when it could not be fetched yet. */
    preload: () => attempt(true).then(Boolean),
    /** Fetch when the browser is idle, and again when the internet is back. */
    useReady: () => {
      useEffect(() => {
        if (mod) return;
        const go = () => void attempt(true);
        const cancel = whenIdle(go);
        window.addEventListener("online", go);
        return () => {
          cancel();
          window.removeEventListener("online", go);
        };
      }, []);
    },
    part<P extends object>(pick: (m: M) => ComponentType<P>): ComponentType<P> {
      return function ReadyPart(props: P) {
        const ready = useSyncExternalStore(subscribe, () => mod, () => undefined);
        useEffect(() => {
          if (ready) return;
          waiting += 1;
          void need();
          return () => {
            waiting -= 1;
          };
        }, [ready]);
        if (!ready) return null;
        const Part = pick(ready);
        return <Part {...props} />;
      };
    },
  };
}
