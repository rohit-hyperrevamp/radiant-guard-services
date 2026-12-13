import { useDeferredValue, useMemo } from "react";
import { buildSearchHay, compileSearch, searchScore } from "@/lib/search-match";

export type DropdownOption = { value: string; label: string; hint?: string };

/** Index once per option list; searching never changes the source list or order. */
export function indexDropdownOptions<T extends DropdownOption>(options: T[]) {
  return options.map((option) => ({ option, hay: buildSearchHay([option.label, option.hint, option.value]) }));
}

export function filterDropdownOptions<T extends DropdownOption>(indexed: Array<{ option: T; hay: ReturnType<typeof buildSearchHay> }>, query: string): T[] {
  const test = compileSearch(query);
  const matched = indexed.filter(({ hay }) => !test || test(hay)).map(({ option }) => option);
  if (!test) return matched;
  // Rank like every other search box: exact → starts-with → word-start → partial
  // (label first, then code, then hint). Ties keep the list's own order.
  return matched
    .map((option, i) => ({ option, i, s: searchScore(query, [option.label, option.value, option.hint]) }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map(({ option }) => option);
}

export function useDropdownSearch<T extends DropdownOption>(options: T[], query: string): T[] {
  const deferredQuery = useDeferredValue(query);
  const indexed = useMemo(() => indexDropdownOptions(options), [options]);
  return useMemo(() => filterDropdownOptions(indexed, deferredQuery), [indexed, deferredQuery]);
}