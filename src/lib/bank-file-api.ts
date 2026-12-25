import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { approvedLines, missingBankDetails, type ApprovedRow, type BankLine, type BankPerson } from "@/lib/bank-file";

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
