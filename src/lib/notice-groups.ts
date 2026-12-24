// Slide-in notices of the same kind become one card ("3 × Agreement expiring") instead of a pile over the page.
export type NoticeLike = { id: string; type: string; title?: string | null };
export type NoticeGroup<T> = { key: string; first: T; items: T[] };

export function groupNotices<T extends NoticeLike>(list: readonly T[]): NoticeGroup<T>[] {
  const map = new Map<string, NoticeGroup<T>>();
  for (const n of list) {
    const key = `${n.type}|${(n.title ?? "").trim().toLowerCase()}`;
    const g = map.get(key);
    if (g) g.items.push(n);
    else map.set(key, { key, first: n, items: [n] });
  }
  return [...map.values()];
}
