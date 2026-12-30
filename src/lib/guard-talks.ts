import { supabase } from "@/integrations/supabase/client";

/** Guards to talk to, looking at duty photos and the monthly record (database: 20261231202000_guard_checks_and_talks.sql). */
export type TalkKind = "missed" | "outside" | "not_proper" | "moved_away";
export type GuardTalk = {
  id: string; kind: TalkKind; happened_at: string; detail: string; distance_m: number | null; nudged_at: string | null; check_id: string | null;
  candidate_id: string; full_name: string | null; employee_code: string | null; mobile: string | null;
  unit_id: string | null; unit_name: string | null; unit_code: string | null; selfie_path: string | null;
};
export type PhotoToCheck = {
  id: string; candidate_id: string; full_name: string | null; employee_code: string | null; unit_name: string | null; unit_code: string | null;
  selfie_path: string; responded_at: string; status: "passed" | "outside"; distance_from_site: number | null;
};
export type GuardScore = {
  candidate_id: string; full_name: string | null; employee_code: string | null; unit_name: string | null;
  checks: number; answered: number; missed: number; outside: number; moved_away: number; looked_at: number;
  uniform_no: number; shaven_no: number; neat_no: number; good: number; score: number;
};
export type PhotoAnswers = { uniform: boolean | null; shaven: boolean | null; neat: boolean | null };

export const GUARD_TALKS_KEY = ["guard-talks"] as const;
export const GUARD_PHOTOS_KEY = ["guard-photos-to-check"] as const;
export const GUARD_SCORES_KEY = ["guard-check-scores"] as const;

const call = async <T,>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
};
export const fetchGuardTalks = () => call<GuardTalk[]>("guard_talks_for_me");
export const fetchPhotosToCheck = () => call<PhotoToCheck[]>("guard_photos_to_check");
export const talkDone = (ids: string[]) => call<number>("guard_talk_done", { _ids: ids });
export const talkNudge = (id: string) => call<string>("guard_talk_nudge", { _id: id });
export const fetchGuardScores = (candidateId: string | null = null, month: string | null = null) =>
  call<GuardScore[]>("guard_check_scores", { _month: month, _candidate: candidateId });
export const reviewPhoto = (id: string, a: PhotoAnswers, note: string) =>
  call<{ ok: boolean }>("guard_check_review", { _check: id, _uniform: a.uniform, _shaven: a.shaven, _neat: a.neat, _note: note || null });

export type TalkPerson = {
  candidate_id: string; name: string; code: string | null; mobile: string | null; site: string; talks: GuardTalk[]; photo: string | null; nudged_at: string | null;
};
/** One line per guard, newest first; everything he should be told is on that line. */
export function groupTalks(rows: GuardTalk[]): TalkPerson[] {
  const by = new Map<string, TalkPerson>();
  for (const r of [...rows].sort((a, b) => Date.parse(b.happened_at) - Date.parse(a.happened_at))) {
    let p = by.get(r.candidate_id);
    if (!p) {
      p = { candidate_id: r.candidate_id, name: r.full_name ?? "Guard", code: r.employee_code, mobile: r.mobile, site: [r.unit_code, r.unit_name].filter(Boolean).join(" "), talks: [], photo: null, nudged_at: null };
      by.set(r.candidate_id, p);
    }
    p.talks.push(r);
    p.photo ??= r.selfie_path;
    if (r.nudged_at && (!p.nudged_at || r.nudged_at > p.nudged_at)) p.nudged_at = r.nudged_at;
  }
  return [...by.values()];
}

export const farText = (m: number | null) => (m == null ? "far" : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

export function scoreTone(score: number): string {
  return score >= 90
    ? "bg-success/15 text-success"
    : score >= 70
      ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
      : "bg-destructive/10 text-destructive";
}
