/**
 * Contract formula lines (benefits, deductions, employer contributions) list
 * the pay items they are a percentage of in `baseComponents`.
 *
 * Three shapes exist in saved data:
 *  - `{ label, operator }` — the editor's shape;
 *  - `"Basic"` — older imported lines (a plain name means "add this item");
 *  - `{ "0": "B", "1": "a", … }` — a plain name that was copied with object
 *    spread (`{ ...b }`), which splits the string into letters. Saving that
 *    copy stored it, the editor then crashed on `label.trim()` and payroll
 *    read the base as 0.
 *
 * Every reader and copier goes through `normalizeBaseComponents`, so all three
 * mean the same thing and a copy can never split a name again.
 */
export type BaseComponentRef = { label: string; operator: "+" | "-" };

function spreadStringLabel(value: Record<string, unknown>): string | null {
  const keys = Object.keys(value);
  if (!keys.length || !keys.every((k) => /^\d+$/.test(k))) return null;
  const ordered = keys.map(Number).sort((a, b) => a - b);
  if (ordered.some((n, i) => n !== i)) return null;
  const chars = ordered.map((n) => value[String(n)]);
  if (!chars.every((c) => typeof c === "string")) return null;
  return (chars as string[]).join("");
}

export function normalizeBaseComponent(raw: unknown): BaseComponentRef | null {
  if (typeof raw === "string") {
    const label = raw.trim();
    return label ? { label, operator: "+" } : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.label === "string") {
    return { label: obj.label, operator: obj.operator === "-" ? "-" : "+" };
  }
  const joined = spreadStringLabel(obj);
  if (joined != null && joined.trim()) return { label: joined.trim(), operator: "+" };
  return null;
}

export function normalizeBaseComponents(raw: unknown): BaseComponentRef[] {
  if (!Array.isArray(raw)) return [];
  const out: BaseComponentRef[] = [];
  for (const item of raw) {
    const ref = normalizeBaseComponent(item);
    if (ref) out.push(ref);
  }
  return out;
}

/** Normalises `baseComponents` on every item of a saved formula-line list. */
export function normalizeFormulaLineBases<T>(raw: unknown): T[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === "object")
    .map((item) => ({
      ...(item as Record<string, unknown>),
      baseComponents: normalizeBaseComponents((item as { baseComponents?: unknown }).baseComponents),
    })) as T[];
}
