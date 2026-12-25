import { useEffect, useMemo, useRef, useState } from "react";

/** The value once it has stopped changing for `ms` (typing); the first value counts at once. */
export function useSettled<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(settled, value)) return;
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, settled, ms]);
  return settled;
}

/** Keeps the last value while `held` (e.g. while someone is still typing a search). */
export function useHeld<T>(value: T, held: boolean): T {
  const last = useRef(value);
  if (!held) last.current = value;
  return last.current;
}

/** Adds what a read answered for its sites to what earlier reads answered. */
export function mergeSeen<D, V>(seen: ReadonlyMap<string, V>, ids: readonly string[], data: D, pick: (data: D, id: string) => V): Map<string, V> {
  const next = new Map(seen);
  for (const id of ids) next.set(id, pick(data, id));
  return next;
}

/**
 * Page-by-page reads of a register, remembered per site: a search that moves a site to another page
 * never blanks a figure that was already on screen. `resetKey` (the month) starts afresh.
 */
export function useSeenBySite<D, V>(ids: readonly string[], data: D | undefined, pick: (data: D, id: string) => V, resetKey = ""): ReadonlyMap<string, V> {
  const store = useRef<{ key: string; map: ReadonlyMap<string, V> }>({ key: resetKey, map: new Map() });
  return useMemo(() => {
    if (store.current.key !== resetKey) store.current = { key: resetKey, map: new Map() };
    if (data !== undefined) store.current.map = mergeSeen(store.current.map, ids, data, pick);
    return store.current.map;
    // `pick` is a plain reader; the answer changes only with its data.
  }, [ids, data, resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
}
