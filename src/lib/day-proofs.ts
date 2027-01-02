import { placeMargin } from "@/lib/attendance-position";
import { supabase } from "@/integrations/supabase/client";
import { visitOutcomeLabel, visitPurposeLabel } from "@/lib/field-visits";

/** Everything a person proved on one day: start of duty, presence checks, client visits, end of duty (`day_proofs`). */
export type DayProof = {
  kind: "start" | "check" | "visit" | "end";
  id: string;
  at: string;
  bucket: string;
  photo: string | null;
  signature: string | null;
  place: string | null;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  site: string | null;
  site_code: string | null;
  via_network: boolean;
  face: boolean | null;
  status: string | null;
  distance_m: number | null;
  radius_m: number;
  /** The place of the site it was measured from, when the site has several. */
  at_place?: string | null;
  visit: {
    in: string;
    out: string | null;
    purpose: string | null;
    outcome: string | null;
    rating: number | null;
    met: string | null;
    notes: string | null;
    next_step: string | null;
    reason?: string | null;
    points?: { place: string; photo: string; review: string; at: string; distance_m: number | null }[];
  } | null;
};
export type DayProofs = {
  person: { name: string | null; code: string | null } | null;
  items: DayProof[];
};

export async function fetchDayProofs(candidateId: string, date: string): Promise<DayProofs> {
  const { data, error } = await supabase.rpc(
    "day_proofs" as never,
    { _candidate: candidateId, _date: date } as never,
  );
  if (error) throw error;
  return data as unknown as DayProofs;
}

export async function proofUrl(bucket: string, path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 600);
  return data?.signedUrl ?? null;
}

export function proofTitle(p: DayProof, checkNo?: number): string {
  if (p.kind === "start") return "Started duty";
  if (p.kind === "end") return "Ended duty";
  if (p.kind === "check") return `Presence check${checkNo ? ` ${checkNo}` : ""}`;
  return visitPurposeLabel(p.visit?.purpose) ?? "Client visit";
}

/** Where the person was against the allowed distance. A GPS reading may be off, so the usual margin is allowed for (50 to 150 m). */
export function proofVerdict(p: DayProof): { tone: "ok" | "warn" | "none"; text: string } {
  if (p.kind === "check" && p.status === "missed") return { tone: "warn", text: "Not answered" };
  if (p.kind === "check" && p.status === "pending") return { tone: "none", text: "Ringing now" };
  if (p.via_network) return { tone: "ok", text: "On the office network" };
  if (p.lat == null || p.lng == null) return { tone: "none", text: "No location saved" };
  if (!p.site) return { tone: "none", text: "May work from anywhere" };
  if (p.distance_m == null) return { tone: "none", text: "Site has no saved location" };
  const away =
    p.distance_m >= 1000 ? `${(p.distance_m / 1000).toFixed(1)} km` : `${p.distance_m} m`;
  const inside =
    p.kind === "check" && p.status
      ? p.status === "passed"
      : p.distance_m <= p.radius_m + placeMargin(p.accuracy);
  return inside
    ? { tone: "ok", text: `At the site · ${away} from its pin (limit ${p.radius_m} m)` }
    : { tone: "warn", text: `${away} from the site (limit ${p.radius_m} m)` };
}

export function proofSummary(items: DayProof[]): string {
  const checks = items.filter((i) => i.kind === "check");
  const passed = checks.filter((i) => i.status === "passed").length;
  const visits = items.filter((i) => i.kind === "visit");
  return [
    items.some((i) => i.kind === "start") ? "Duty started" : null,
    checks.length ? `${passed} of ${checks.length} presence checks passed` : null,
    visits.length ? `${visits.length} client visit${visits.length === 1 ? "" : "s"}` : null,
    items.some((i) => i.kind === "end") ? "Duty ended" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export { visitOutcomeLabel, visitPurposeLabel };
