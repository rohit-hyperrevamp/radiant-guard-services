// Quick search (⌘K / Ctrl+K): one box for pages, client sites and people. Only what the person can already open is
// listed: pages come from their own menu, sites from their register, people from the row-secured employee list.
import { rankBySearch } from "@/lib/search-match";

export type QuickPage = { label: string; group: string; to: string; search?: Record<string, unknown> };
export type NavGroupLike = {
  label: string;
  to?: string;
  children?: { label: string; to: string; search?: Record<string, unknown> }[];
};

/** Every page in the person's menu, once each. */
export function pagesOf(groups: readonly NavGroupLike[]): QuickPage[] {
  const out: QuickPage[] = [];
  const seen = new Set<string>();
  const add = (p: QuickPage) => {
    const key = `${p.to}?${JSON.stringify(p.search ?? {})}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };
  for (const g of groups) {
    if (g.children?.length) g.children.forEach((c) => add({ label: c.label, group: g.label, to: c.to, search: c.search }));
    else if (g.to) add({ label: g.label, group: "", to: g.to });
  }
  return out;
}

export function matchPages(pages: readonly QuickPage[], query: string, limit = 6): QuickPage[] {
  return rankBySearch(pages, query, (p) => [p.label, p.group]).slice(0, limit);
}

export type RecentItem = { kind: "page" | "site" | "person"; label: string; note: string; href: string };
const RECENT_MAX = 6;

/** Newest first, no repeats. People are never kept on the device. */
export function pushRecent(list: readonly RecentItem[], item: RecentItem): RecentItem[] {
  if (item.kind === "person") return list.slice(0, RECENT_MAX);
  return [item, ...list.filter((r) => r.href !== item.href)].slice(0, RECENT_MAX);
}
