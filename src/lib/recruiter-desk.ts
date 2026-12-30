import { hiringSides, type HiringSide } from "./recruitment";

type Perms = { isSuperAdmin: boolean; can: (m: string) => boolean; canAction: Parameters<typeof hiringSides>[0] };

/** The one side a recruiter hires for (their home page is the hiring desk); null = everyone else, or both sides. */
export function recruiterSide({ isSuperAdmin, can, canAction }: Perms): HiringSide | null {
  if (isSuperAdmin || !can("recruitment")) return null;
  const sides = hiringSides(canAction);
  return sides.length === 1 ? sides[0] : null;
}

/** What "My pending" shows on the hiring desk; documents to verify have their own card there. */
export const recruiterPendingKinds: readonly string[] = ["approval", "interview", "hire_request", "document", "task", "asset", "handover", "expense"];

export type ReviewItem = { candidate_id: string; full_name: string; code: string | null; item_key: string };
export type PersonToCheck = { id: string; name: string; code: string | null; items: string[] };

/** Items waiting for a check, one row per person, longest waiting first (the order they come in). */
export function peopleToCheck(items: ReviewItem[]): PersonToCheck[] {
  const by = new Map<string, PersonToCheck>();
  for (const i of items) {
    const p = by.get(i.candidate_id) ?? { id: i.candidate_id, name: i.full_name, code: i.code, items: [] };
    p.items.push(i.item_key);
    by.set(i.candidate_id, p);
  }
  return [...by.values()];
}
