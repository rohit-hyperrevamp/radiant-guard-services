import { useQuery } from "@tanstack/react-query";
import { payChange, type PayChange, type PaySlipFacts } from "@/lib/pay-change";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { approvedLines, bankLineKey, missingBankDetails, type ApprovedRow, type BankLine, type BankPerson } from "@/lib/bank-file";

/** All bank file reads and writes: payroll_bank_file_* (permission, holds and "already paid" are checked in the database). */
async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw error;
  return data as T;
}

/** A long list comes in pages of 1,000. */
async function callAll<T>(fn: string, args: Record<string, unknown>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.rpc(fn as never, args as never).range(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export function useCanProcessPayroll() {
  const ready = useHasSupabaseSession();
  return useQuery({
    queryKey: ["can-process-payroll"],
    enabled: ready,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("current_user_can_process_payroll" as never);
      return error ? false : Boolean(data);
    },
  });
}

export type BankClientStage = "processed" | "approved" | "submitted" | "draft" | "not_started";
export type BankClient = {
  run_id: string | null; unit_id: string; code: string; name: string; alias_name: string | null;
  customer_id: string | null; customer_name: string; state: string;
  period_start: string | null; period_end: string | null; stage: BankClientStage; processed_at: string | null;
  people: number; payable: number; in_file: number;
  /** Net pay of the people not yet in any bank file. */
  due: number; last_file_at: string | null;
  /** Latest approved file with this payroll. */
  file_id: string | null; exported_at: string | null;
};
export type BankFileRecord = {
  id: string; file_name: string; pay_date: string; clients: number; people: number; total: number; created_at: string;
  created_by_name: string; cancelled_at: string | null; cancel_reason: string | null; changed: number; client_names: string | null; exported_at: string | null;
};

export const BANK_FILE_QK = ["payroll-bank-file"] as const;

export function useBankClients(month: string, enabled: boolean) {
  return useQuery({
    queryKey: [...BANK_FILE_QK, "clients", month],
    enabled,
    staleTime: 30_000,
    refetchOnMount: "always",
    queryFn: async () => (await callAll<BankClient>("payroll_bank_file_clients", { _month: `${month}-01` }))
      .map((r) => ({ ...r, payable: Number(r.payable) || 0, due: Number(r.due) || 0 })),
  });
}
export function useBankFiles(month: string, enabled: boolean) {
  return useQuery({
    queryKey: [...BANK_FILE_QK, "files", month],
    enabled,
    staleTime: 30_000,
    refetchOnMount: "always",
    queryFn: async () => (await callAll<BankFileRecord>("payroll_bank_file_list", { _month: `${month}-01` }))
      .map((r) => ({ ...r, total: Number(r.total) || 0 })),
  });
}
export async function fetchBankPeople(runs: string[]): Promise<BankPerson[]> {
  const rows = await callAll<BankPerson>("payroll_bank_file_rows", { _runs: runs });
  return rows.map((r) => ({ ...r, net_pay: Number(r.net_pay) || 0 }));
}
/** How many people on a processed payroll cannot be paid by bank yet. Only the count is kept, never the account numbers. */
export function useMissingBankDetails(runId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [...BANK_FILE_QK, "missing", runId],
    enabled: enabled && !!runId,
    staleTime: 60_000,
    refetchOnMount: "always",
    queryFn: async () => missingBankDetails(await fetchBankPeople([runId!])),
  });
}
export function recordBankFile(args: { month: string; payDate: string; fileName: string; lines: readonly BankLine[] }): Promise<string> {
  return call<string>("payroll_bank_file_record", {
    _month: `${args.month}-01`, _pay_date: args.payDate, _file_name: args.fileName,
    _lines: args.lines.filter((l) => l.include).map((l) => ({
      run: l.person.run_id, candidate: l.person.candidate_id, name: l.name.trim(), amount: l.amount, mode: l.mode,
      last4: l.person.account_number.slice(-4), ifsc: l.person.ifsc, remarks: l.remarks.trim(), note: l.note.trim() || null, again: !!l.inFile,
    })),
  });
}
export function useApprovedFile(id: string) {
  return useQuery({
    queryKey: [...BANK_FILE_QK, "open", id],
    staleTime: 0,
    gcTime: 0, // account numbers never stay behind in memory
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const rows = await callAll<ApprovedRow>("payroll_bank_file_open", { _id: id });
      if (!rows.length) throw new Error("This file was not found.");
      return { file: rows[0], lines: approvedLines(rows), problems: new Map(rows.filter((r) => r.problem).map((r) => [`${r.run_id}|${r.candidate_id}`, r.problem!])) };
    },
  });
}
export const markBankFileExported = (id: string) => call<void>("payroll_bank_file_exported", { _id: id });
export const cancelBankFile = (id: string, reason: string) => call<void>("payroll_bank_file_cancel", { _id: id, _reason: reason });

type SlipRow = { payroll_run_id: string; candidate_id: string; unit_id: string; version: number; paid_days: number; ed_days: number; gross: number; net_pay: number; deductions: unknown };
const slipFacts = (r: SlipRow, period_end: string): PaySlipFacts => ({
  period_end, paid_days: Number(r.paid_days) || 0, ed_days: Number(r.ed_days) || 0, gross: Number(r.gross) || 0, net_pay: Number(r.net_pay) || 0,
  deductions: (Array.isArray(r.deductions) ? r.deductions : []).map((d: { name?: string; amount?: number }) => ({ name: String(d?.name ?? "Deduction"), amount: Number(d?.amount) || 0 })),
});
/** Each person's salary against their last processed one at the same client (key = bankLineKey). Nobody without an earlier payslip is listed. */
export async function fetchPayChanges(people: readonly BankPerson[]): Promise<Map<string, PayChange>> {
  const out = new Map<string, PayChange>();
  const units = [...new Set(people.map((p) => p.unit_id))];
  if (!units.length) return out;
  const runs = new Map<string, { unit: string; end: string }>();
  const slips: SlipRow[] = [];
  const first = people.reduce((m, p) => (p.period_end < m ? p.period_end : m), people[0].period_end);
  const from = new Date(Date.parse(`${first}T00:00:00Z`) - 200 * 86_400_000).toISOString().slice(0, 10);
  for (let i = 0; i < units.length; i += 50) {
    const ids = units.slice(i, i + 50);
    const runRows = await readAll<{ id: string; unit_id: string; period_end: string }>((a, b) =>
      supabase.from("payroll_runs").select("id,unit_id,period_end").in("unit_id", ids).gte("period_end", from).order("id").range(a, b));
    for (const r of runRows) runs.set(r.id, { unit: r.unit_id, end: r.period_end });
    slips.push(...(await readAll<SlipRow>((a, b) =>
      supabase.from("payroll_run_snapshots").select("payroll_run_id,candidate_id,unit_id,version,paid_days,ed_days,gross,net_pay,deductions").in("unit_id", ids).gte("posted_at", from).order("id").range(a, b))));
  }
  const byPerson = new Map<string, SlipRow[]>();
  for (const s of slips) if (runs.has(s.payroll_run_id)) byPerson.set(`${s.unit_id}|${s.candidate_id}`, [...(byPerson.get(`${s.unit_id}|${s.candidate_id}`) ?? []), s]);
  for (const p of people) {
    const mine = byPerson.get(`${p.unit_id}|${p.candidate_id}`) ?? [];
    // The payslip this file pays (a later correction is paid with the next salary), against the last version of the month before.
    const now = mine.filter((s) => s.payroll_run_id === p.run_id).sort((a, b) => a.version - b.version).find((s) => Math.abs((Number(s.net_pay) || 0) - p.net_pay) < 0.005);
    const before = mine.filter((s) => runs.get(s.payroll_run_id)!.end < p.period_end)
      .sort((a, b) => runs.get(b.payroll_run_id)!.end.localeCompare(runs.get(a.payroll_run_id)!.end) || b.version - a.version)[0];
    const c = now && before ? payChange(slipFacts(now, p.period_end), slipFacts(before, runs.get(before.payroll_run_id)!.end)) : null;
    if (c) out.set(bankLineKey(p), c);
  }
  return out;
}
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await page(at, at + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as T[]));
    if (((data ?? []) as T[]).length < 1000) return rows;
  }
}
