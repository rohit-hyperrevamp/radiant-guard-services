/**
 * Saving a form must write only what the person changed. The form holds the whole record as it was when it was
 * opened; sending all of it back would undo whatever somebody else (or the system) changed meanwhile.
 */
type Row = Record<string, unknown>;

/** Same value, whatever the key order; null, undefined and "" all mean empty. */
function canon(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (typeof v === "object")
    return `{${Object.entries(v as Row).map(([k, x]) => [k, canon(x)] as const).filter(([, x]) => x !== "").sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${k}:${x}`).join(",")}}`;
  return JSON.stringify(String(v));
}
export const sameValue = (a: unknown, b: unknown) => canon(a) === canon(b);

/**
 * `opened` = the record when the form opened, `next` = what the form wants to save, `now` = the record as it is
 * in the database this moment. `patch` holds only real changes; `clashes` are fields the person changed here and
 * somebody else changed meanwhile.
 */
export function changedFields(opened: Row, next: Row, now: Row): { patch: Row; clashes: string[] } {
  const patch: Row = {};
  const clashes: string[] = [];
  for (const [k, v] of Object.entries(next)) {
    if (v === undefined || sameValue(v, opened[k]) || sameValue(v, now[k])) continue;
    patch[k] = v;
    if (k in now && !sameValue(now[k], opened[k])) clashes.push(k);
  }
  return { patch, clashes };
}

export const clashMessage = (clashes: string[]) =>
  `Somebody else changed this record while the form was open (${clashes.slice(0, 4).map((c) => c.replace(/_/g, " ")).join(", ")}${clashes.length > 4 ? " …" : ""}). Close the form and open it again, then make your change.`;
