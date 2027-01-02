/**
 * Recipients a non-admin may push to: only people holding a notification the
 * caller created whose title and message match the push exactly.
 */
export function pushRecipientsForCaller(
  callerNotifications: ReadonlyArray<{ user_id: string; title: string; message: string }>,
  title: string,
  message: string,
): string[] {
  const allowed = new Set<string>();
  for (const row of callerNotifications) {
    if (row.title === title && row.message === message) allowed.add(row.user_id);
  }
  return [...allowed];
}

/** Apple and Google refuse a push above 4 KB (a Hindi letter is 3 bytes): a long text is cut, the full one is in the app. */
export function fitPush(text: string | null | undefined, maxBytes = 2400): string {
  const all = text ?? "";
  const size = (s: string) => new TextEncoder().encode(s).length;
  if (size(all) <= maxBytes) return all;
  let out = "", used = 0;
  for (const ch of all) { used += size(ch); if (used > maxBytes - 3) break; out += ch; }
  return `${out.trimEnd()}…`;
}
