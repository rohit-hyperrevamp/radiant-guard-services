import { supabase } from "@/integrations/supabase/client";

/**
 * Asset Manager issue / return records (`asset_issues`). Writes go only through the
 * `asset_issue` / `asset_return` RPCs, which check Control Center → Asset Manager edit
 * in the database and keep `candidates.assigned_asset_ids` in step. The date and
 * state rules below are pure so the register, item history and exit checklist agree.
 */

export const CONDITION_OUT = ["new", "good", "fair", "damaged"] as const;
export const CONDITION_IN = ["good", "fair", "damaged", "lost"] as const;
export type ConditionOut = (typeof CONDITION_OUT)[number];
export type ConditionIn = (typeof CONDITION_IN)[number];

export const CONDITION_LABEL: Record<string, string> = {
  new: "New",
  good: "Good",
  fair: "Fair (used)",
  damaged: "Damaged",
  lost: "Lost / not returned",
};

export type AssetIssue = {
  id: string;
  asset_id: string;
  asset_name: string;
  asset_category: string;
  candidate_id: string;
  full_name: string;
  employee_code: string | null;
  person_status: string | null;
  serial_no: string | null;
  condition_out: string;
  issued_on: string;
  expected_return: string | null;
  returned_on: string | null;
  condition_in: string | null;
  return_note: string | null;
  recovery_amount: number | null;
  issued_by_name: string | null;
  returned_by_name: string | null;
  created_at: string;
};

export type IssueState = "open" | "overdue" | "returned" | "lost";
export type IssueTab = "open" | "returned" | "all";

/** Today's date in India as YYYY-MM-DD (the database checks dates against the same day). */
export function indiaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
}

/** Calendar days the item was (or has been) with the person; the issue day counts as day 0. */
export function daysHeld(
  issuedOn: string,
  returnedOn: string | null,
  today: string = indiaToday(),
): number {
  if (!issuedOn) return 0;
  return Math.max(0, dayNumber(returnedOn || today) - dayNumber(issuedOn));
}

export function issueState(
  i: Pick<AssetIssue, "returned_on" | "condition_in" | "expected_return">,
  today: string = indiaToday(),
): IssueState {
  if (i.returned_on) return i.condition_in === "lost" ? "lost" : "returned";
  if (i.expected_return && i.expected_return < today) return "overdue";
  return "open";
}

export function inIssueTab(i: Pick<AssetIssue, "returned_on">, tab: IssueTab): boolean {
  if (tab === "all") return true;
  return tab === "open" ? !i.returned_on : !!i.returned_on;
}

/** Same checks the database makes, so the dialog can say what is wrong before saving. */
export function issueFormProblem(
  f: { assetId: string; candidateId: string; issuedOn: string; expectedReturn: string },
  today: string = indiaToday(),
): string | null {
  if (!f.assetId) return "Choose the item";
  if (!f.candidateId) return "Choose who receives it";
  if (!f.issuedOn) return "Enter the issue date";
  if (f.issuedOn > today) return "The issue date cannot be in the future";
  if (f.expectedReturn && f.expectedReturn < f.issuedOn)
    return "The expected return date cannot be before the issue date";
  return null;
}

export function returnFormProblem(
  f: { issuedOn: string; returnedOn: string; condition: string; note: string; recovery: string },
  today: string = indiaToday(),
): string | null {
  if (!f.returnedOn) return "Enter the return date";
  if (f.returnedOn > today) return "The return date cannot be in the future";
  if (f.returnedOn < f.issuedOn) return "The return date cannot be before the issue date";
  if (!(CONDITION_IN as readonly string[]).includes(f.condition))
    return "Choose the condition it came back in";
  if ((f.condition === "damaged" || f.condition === "lost") && !f.note.trim())
    return "Write what happened when an item comes back damaged or is lost";
  if (f.recovery.trim() && !(Number(f.recovery) >= 0)) return "Recovery amount cannot be negative";
  return null;
}

export function newRequestKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export const ASSET_ISSUES_QK = ["admin", "asset-issues"] as const;

export async function fetchAssetIssues(
  state: IssueTab | "all" = "all",
  assetId?: string | null,
): Promise<AssetIssue[]> {
  const { data, error } = await supabase.rpc(
    "asset_issue_list" as never,
    { _state: state, _asset_id: assetId ?? null } as never,
  );
  if (error) throw error;
  return ((data ?? []) as unknown as AssetIssue[]).map((r) => ({
    ...r,
    recovery_amount: r.recovery_amount == null ? null : Number(r.recovery_amount),
  }));
}

export async function issueAsset(p: {
  assetId: string;
  candidateId: string;
  serialNo: string;
  condition: string;
  issuedOn: string;
  expectedReturn: string;
  requestKey: string;
}): Promise<{ id: string; repeated: boolean }> {
  const { data, error } = await supabase.rpc(
    "asset_issue" as never,
    {
      _asset_id: p.assetId,
      _candidate_id: p.candidateId,
      _serial_no: p.serialNo.trim() || null,
      _condition: p.condition,
      _issued_on: p.issuedOn,
      _expected_return: p.expectedReturn || null,
      _request_key: p.requestKey,
    } as never,
  );
  if (error) throw error;
  return data as unknown as { id: string; repeated: boolean };
}

export async function returnAsset(p: {
  issueId: string;
  returnedOn: string;
  condition: string;
  note: string;
  recovery: string;
}): Promise<void> {
  const { error } = await supabase.rpc(
    "asset_return" as never,
    {
      _issue_id: p.issueId,
      _returned_on: p.returnedOn,
      _condition: p.condition,
      _note: p.note.trim() || null,
      _recovery_amount: p.recovery.trim() ? Number(p.recovery) : null,
    } as never,
  );
  if (error) throw error;
}

/** One person's issue records (RLS: Asset Manager, Employees viewers who see the person, or the person). */
export type PersonAssetIssue = {
  id: string;
  asset_id: string;
  serial_no: string | null;
  condition_out: string;
  issued_on: string;
  expected_return: string | null;
  returned_on: string | null;
  condition_in: string | null;
  return_note: string | null;
  recovery_amount: number | null;
  asset_name: string;
  asset_category: string;
};

export async function fetchPersonAssetIssues(candidateId: string): Promise<PersonAssetIssue[]> {
  const { data, error } = await supabase
    .from("asset_issues" as never)
    .select(
      "id,asset_id,serial_no,condition_out,issued_on,expected_return,returned_on,condition_in,return_note,recovery_amount",
    )
    .eq("candidate_id", candidateId)
    .order("issued_on", { ascending: false })
    .limit(500);
  if (error) throw error;
  const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
  // Item names from the catalogue (readable by every signed-in user, switched-off items too).
  const ids = [...new Set(rows.map((r) => String(r.asset_id)))];
  const names = new Map<string, { name?: string; category?: string }>();
  if (ids.length) {
    const res = await supabase
      .from("assets" as never)
      .select("id,name,category")
      .in("id", ids);
    if (res.error) throw res.error;
    for (const a of (res.data ?? []) as unknown as Array<{
      id: string;
      name: string;
      category: string;
    }>)
      names.set(a.id, a);
  }
  return rows
    .map(
      (row): Record<string, unknown> & { assets: { name?: string; category?: string } | null } => ({
        ...row,
        assets: names.get(String(row.asset_id)) ?? null,
      }),
    )
    .map((r) => ({
      id: String(r.id),
      asset_id: String(r.asset_id),
      serial_no: (r.serial_no as string | null) ?? null,
      condition_out: String(r.condition_out ?? "good"),
      issued_on: String(r.issued_on),
      expected_return: (r.expected_return as string | null) ?? null,
      returned_on: (r.returned_on as string | null) ?? null,
      condition_in: (r.condition_in as string | null) ?? null,
      return_note: (r.return_note as string | null) ?? null,
      recovery_amount: r.recovery_amount == null ? null : Number(r.recovery_amount),
      asset_name: String(r.assets?.name ?? "Item"),
      asset_category: String(r.assets?.category ?? ""),
    }));
}

export function fmtIssueDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
