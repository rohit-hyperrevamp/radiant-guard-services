import { supabase } from "@/integrations/supabase/client";

/** Why an Aadhaar is not verified now / why there is no new account yet (owner 31-Dec, `20261231242000`). */
export const AADHAAR_SKIP_REASONS = ["Phone number not with them", "Wrong phone number", "Mobile not linked to Aadhaar", "OTP not received"];
export const NO_BANK_REASONS = ["No account now", "Old account blocked", "Passbook not with them"];

export type OldDetails = { unit_id?: string | null; site?: string | null; site_active?: boolean; bank_last4?: string | null; bank_name?: string | null };
export type Recheck = { candidate_id: string; full_name: string; code: string; site: string | null; kind: "aadhaar" | "bank"; reason: string; due: string; overdue: boolean };
export type RehireBank =
  | { choice: "same" }
  | { choice: "new"; account: string; ifsc: string; holder: string; bankName: string }
  | { choice: "later"; reason: string };

export const RECHECK_TEXT: Record<Recheck["kind"], string> = { aadhaar: "Aadhaar not verified", bank: "New bank account needed" };

/** What is still wrong with the bank answer on a rehire; null = fine. The database checks the same. */
export function rehireBankIssue(b: RehireBank | null, hasProof: boolean): string | null {
  if (!b) return "Say if the old bank account is still active";
  if (b.choice === "same") return null;
  if (b.choice === "later") return b.reason.trim() ? null : "Choose why there is no new account yet";
  if (!/^\d{6,20}$/.test(b.account.replace(/\s/g, ""))) return "Enter the new bank account number";
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.ifsc.trim().toUpperCase())) return "Enter a valid IFSC, like SBIN0001234";
  if (!b.holder.trim()) return "Enter the account holder's name";
  return hasProof ? null : "Attach the passbook or cheque photo";
}

export async function fetchOldDetails(candidateId: string): Promise<OldDetails> {
  const { data, error } = await supabase.rpc("rehire_old_details" as never, { _candidate: candidateId } as never);
  if (error) throw error;
  return (data ?? {}) as unknown as OldDetails;
}
export const RECHECK_QK = ["employee-rechecks"] as const;
export async function fetchRechecks(candidateId?: string): Promise<Recheck[]> {
  const { data, error } = await supabase.rpc("employee_recheck_list" as never, { _candidate: candidateId ?? null } as never);
  if (error) throw error;
  return (data ?? []) as unknown as Recheck[];
}
