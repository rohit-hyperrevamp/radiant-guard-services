/** Splits text into plain parts and Radiant page links ("/admin/…"), so a task can open the page it talks about. */
export type TextPart = { text: string; to?: string };
export function splitAppLinks(text: string): TextPart[] {
  return text
    .split(/((?<![\w:/.])\/admin\/[\w\-./?=&%$]*[\w\-/=%])/g)
    .filter(Boolean)
    .map((t) => (t.startsWith("/admin/") ? { text: t, to: t } : { text: t }));
}
