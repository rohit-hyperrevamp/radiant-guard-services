// Slide-in notices of the same kind become one card ("3 × Payroll ready to process") instead of a pile over the page.
// The subject after the first " — " (usually the site) does not split a group.
export type NoticeLike = { id: string; type: string; title?: string | null };
export type NoticeGroup<T> = { key: string; first: T; items: T[] };

/** Short card text: the headline and its subject ("Payroll ready to process" / the site, the last part of the title). */
export function noticeSummary(title: string | null | undefined): { head: string; subject: string } {
  const parts = (title ?? "").split(" — ").map((p) => p.trim()).filter(Boolean);
  return { head: parts[0] || "Notification", subject: parts.length > 1 ? parts[parts.length - 1] : "" };
}

export function groupNotices<T extends NoticeLike>(list: readonly T[]): NoticeGroup<T>[] {
  const map = new Map<string, NoticeGroup<T>>();
  for (const n of list) {
    const key = `${n.type}|${noticeSummary(n.title).head.toLowerCase()}`;
    const g = map.get(key);
    if (g) g.items.push(n);
    else map.set(key, { key, first: n, items: [n] });
  }
  return [...map.values()];
}
