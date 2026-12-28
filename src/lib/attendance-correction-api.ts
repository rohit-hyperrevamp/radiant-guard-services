// Reads, saves and what-if amounts for "Client sent a correction" (rules in attendance-correction.ts, database in
// 20261226021000_attendance_corrections.sql). The bill and pay differences are the invoice and payroll engines'
// own results with the proposed days, minus their result as it stands — never separate maths.
import { fetchWeeklyOffRules } from "@/lib/weekly-off-paid";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { openFileInViewer } from "@/components/FileViewer";
import { getReference } from "@/lib/reference-data";
import { fetchClientHolidays, fetchEnabledPublicHolidays, holidayMapForDates } from "@/lib/public-holidays";
import { invoicePeriodDates } from "@/lib/invoice-engine";
import { fetchPeriodInputs, type PeriodInputs } from "@/lib/invoice-engine-bulk";
import type { AttendanceCodeLike } from "@/lib/payroll-calc";
import type { DutyFeed } from "@/lib/guard-duty-count";
import { billDiff, guardDuties, payDiff, withPreview, withPreviewFeed, type AppliedChange, type BillDiff, type ChangedDay, type ClientChoice, type DutyRules, type GuardChoice, type GuardDuties, type MusterEntry, type PayAmount, type PayDiff, type Preview, type Settled } from "@/lib/attendance-correction";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const BUCKET = "attendance-cards";
const MAX_BYTES = 20 * 1024 * 1024;

export type { AppliedChange };
export type CorrectionFile = { path: string; name: string };
export type CorrectionEvent = { id: number; at: string; action: string; note: string; by: string | null };
export type Correction = Settled & {
  id: string; unit_id: string; period_start: string; period_end: string; correction_no: number;
  status: "draft" | "submitted" | "approved" | "withdrawn";
  base_version: number; new_version: number | null; reason: string; files: CorrectionFile[]; old_files: CorrectionFile[];
  changes: ChangedDay[]; applied_changes: AppliedChange[] | null; side_changes: AppliedChange[] | null; print: string;
  duties: GuardDuties[] | null; bill: BillDiff | null; pay: PayDiff | null; has_bill: boolean; has_pay: boolean;
  client_choice: ClientChoice | null; guard_choices: Record<string, GuardChoice>;
  by: string | null; decided_by_name: string | null; created_at: string; submitted_at: string | null; decided_at: string | null;
  people: Record<string, { code: string | null; name: string | null }>; events: CorrectionEvent[];
};
export type CorrectionState = {
  can_view: boolean; can_raise: boolean; can_decide: boolean; see_bill: boolean; see_pay: boolean;
  block: string | null; version: number; invoice_no: string | null; invoice_sites: number; payroll_paid: boolean; corrections: Correction[];
};

export const CORRECTION_QK = "attendance-correction-state";
async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

/** null while the database does not have the feature yet; `can_view` false = not this person's: screens hide themselves. */
export function useCorrectionState(unitId: string | null | undefined, start: string | null | undefined, end: string | null | undefined) {
  return useQuery({
    queryKey: [CORRECTION_QK, unitId, start, end],
    enabled: !!unitId && !!start && !!end,
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (q) => ((q.state.data as CorrectionState | null | undefined)?.corrections?.some((c) => c.status === "submitted") ? 30_000 : false),
    queryFn: async (): Promise<CorrectionState | null> => {
      const { data, error } = await db.rpc("attendance_correction_state", { _unit: unitId, _start: start, _end: end });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883") return null;
        throw error;
      }
      return data as CorrectionState;
    },
  });
}

export const startCorrection = (unitId: string, start: string, end: string) => call<string>("attendance_correction_start", { _unit: unitId, _start: start, _end: end });
export const saveCorrection = (id: string, reason: string, files: CorrectionFile[], changes: ChangedDay[]) =>
  call<ChangedDay[]>("attendance_correction_save", { _id: id, _reason: reason, _files: files, _changes: changes });
export const submitCorrection = (id: string) => call<"requested" | "done">("attendance_correction_submit", { _id: id });
export const withdrawCorrection = (id: string) => call<null>("attendance_correction_withdraw", { _id: id });
export const saveCorrectionMoney = (c: Pick<Correction, "id" | "print">, v: { duties?: GuardDuties[]; bill?: BillDiff | null; pay?: PayDiff | null; clientChoice?: ClientChoice; guardChoices?: Record<string, GuardChoice> }) =>
  call<null>("attendance_correction_money", { _id: c.id, _print: c.print, _bill: v.bill ?? null, _pay: v.pay ?? null, _client_choice: v.clientChoice ?? null, _guard_choices: v.guardChoices ?? null, _duties: v.duties ?? null });

export async function uploadCorrectionFiles(id: string, files: File[]): Promise<CorrectionFile[]> {
  const out: CorrectionFile[] = [];
  for (const [i, f] of files.entries()) {
    if (!f.size || f.size > MAX_BYTES) throw new Error(`${f.name} is empty or larger than 20 MB`);
    const path = `corrections/${id}/${Date.now()}-${i + 1}-${f.name.replace(/[^\w.-]+/g, "_")}`;
    const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined });
    if (up.error) throw up.error;
    out.push({ path, name: f.name });
  }
  return out;
}
export async function correctionFileUrl(f: CorrectionFile): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.path, 300);
  if (error || !data) throw error ?? new Error("Could not open the sheet");
  return data.signedUrl;
}
export async function openCorrectionFile(f: CorrectionFile) {
  const url = await correctionFileUrl(f);
  if (!openFileInViewer({ url, name: f.name })) window.open(url, "_blank", "noopener");
}

/** The approved muster with names and the site's own duty rules. */
export type Muster = { entries: MusterEntry[]; rules: DutyRules; people: Map<string, { code: string; name: string }>; roles: Map<string, string> };
export async function loadMuster(unitId: string, start: string, end: string): Promise<Muster> {
  const [inputs, codes, designations, holidays, clientHolidays] = await Promise.all([
    fetchPeriodInputs(new Map([[unitId, { start, end }]])),
    getReference<Record<string, unknown>>("attendanceCodes"),
    getReference<{ id: string; name: string }>("designations"),
    fetchEnabledPublicHolidays(), fetchClientHolidays(),
  ]);
  const site = inputs.sites[0] ?? {};
  const { chooseFlagContract } = await import("@/lib/invoice-engine-bulk");
  const contract = chooseFlagContract(inputs.contracts, start, end);
  const woRules = contract ? await fetchWeeklyOffRules(String(contract.id), start, end, "salary") : [];
  const roleNames = new Map(designations.map((d) => [String(d.id), String(d.name)]));
  const dates = invoicePeriodDates(start, end);
  const ph = site.ph_enabled ? [...holidayMapForDates(dates, holidays, clientHolidays, unitId).keys()] as string[] : [];
  const dv = site.ph_day_value;
  return {
    entries: (inputs.entries.get(unitId) ?? []).map((e) => ({ candidate_id: e.candidate_id, designation_id: e.designation_id, shift_hours: Number(e.shift_hours) || 0, is_reliever: !!e.is_reliever, entry_date: e.entry_date, code: e.code ?? "", ot_hours: Number(e.ot_hours) || 0 })),
    rules: {
      dates, codes: codes.filter((c) => c.enabled === true) as unknown as AttendanceCodeLike[],
      ph: ph.length ? { dates: ph, multiplier: Number(site.ph_multiplier ?? 1) || 1 } : null,
      phDayValue: !site.ph_enabled ? 0 : dv == null || Number.isNaN(Number(dv)) ? null : Number(dv),
      phExcluded: ((site.ph_excluded_candidate_ids ?? []) as unknown[]).map(String),
      phExcludedDays: ((site.ph_excluded_days ?? []) as unknown[]).map(String),
      woAsPresent: Boolean(contract?.wo_as_present), woRules, roleName: (id) => roleNames.get(id),
    },
    people: new Map([...inputs.people.values()].map((p) => [String(p.id), { code: String(p.employee_code ?? ""), name: String(p.full_name ?? "") }])),
    roles: roleNames,
  };
}

export type Difference = { duties: GuardDuties[]; side: AppliedChange[]; bill: BillDiff | null; pay: PayDiff | null; billError: string | null; payError: string | null };
const why = (e: unknown) => (e as { message?: string } | null)?.message || "could not be worked out";

/** Before → after → difference: duties, the bill (invoice engine) and the pay (payroll engine). Saves the result on the correction. */
export async function workOutDifference(c: Correction, see: { bill: boolean; pay: boolean; paid: boolean }): Promise<Difference> {
  const { unit_id: unitId, period_start: start, period_end: end } = c;
  const [p, muster] = await Promise.all([call<Preview>("attendance_correction_preview", { _id: c.id }), loadMuster(unitId, start, end)]);
  const period = new Map([[unitId, { start, end }]]);
  const mapInputs = (i: PeriodInputs) => withPreview(i, unitId, p);
  const ids = p.changed.map((x) => x.candidate_id);
  const duties = guardDuties(p.before, p.after, p.changed, muster.rules);

  const billRun = async (): Promise<BillDiff> => {
    const [{ computeInvoiceUnit, invoiceUnitTaxable, loadInvoiceGlobals }, { loadInvoiceUnitsBulk }, { loadAllFormulaMasters }] = await Promise.all([import("@/lib/invoice-engine"), import("@/lib/invoice-engine-bulk"), import("@/lib/contract-hydrate")]);
    const globals = await loadInvoiceGlobals([], null, loadAllFormulaMasters());
    const taxable = async (opts?: { mapInputs: typeof mapInputs }) => {
      const unit = (await loadInvoiceUnitsBulk(period, undefined, null, opts)).units.get(unitId);
      if (!unit) throw new Error("this site has no contract for the period");
      const ctx = { unitId, unitCode: unit.data.unitCode, customerName: unit.customerName, invoiceSplit: unit.invoiceSplit, exactDayRate: unit.data.exactDayRate };
      return invoiceUnitTaxable(computeInvoiceUnit(unit.data, globals), ctx, unit.extras).taxable;
    };
    return billDiff(await taxable(), await taxable({ mapInputs }));
  };
  const payRun = async (): Promise<PayDiff> => {
    const [{ computePayrollUnitsTotals }, { payByPerson }] = await Promise.all([import("@/lib/payroll-engine"), import("@/lib/rate-arrears")]);
    const run = async (opts?: { mapInputs: typeof mapInputs; mapDutyFeed: (f: DutyFeed) => DutyFeed }) => {
      let out: Map<string, PayAmount> | null = null, blocked: string | null = null;
      await computePayrollUnitsTotals(period, undefined, null, undefined, { ...opts, onRows: (_u, rows, b) => { out = payByPerson(rows as never); blocked = b; } });
      if (blocked || !out) throw new Error(blocked ?? "this site has no payroll for the period");
      return out as Map<string, PayAmount>;
    };
    // Already paid: compare with the payslip itself, exactly what payroll will post against.
    const before = see.paid ? await paidPayslips(unitId, start, end, ids) : await run();
    return payDiff(before, await run({ mapInputs, mapDutyFeed: (f) => withPreviewFeed(f, unitId, p) }), ids);
  };
  let billError: string | null = null, payError: string | null = null;
  const [bill, pay] = await Promise.all([
    see.bill ? billRun().catch((e) => { billError = why(e); return null; }) : null,
    see.pay ? payRun().catch((e) => { payError = why(e); return null; }) : null,
  ]);
  await saveCorrectionMoney({ id: c.id, print: p.print }, { duties, bill, pay });
  return { duties, side: p.side, bill, pay, billError, payError };
}

async function paidPayslips(unitId: string, start: string, end: string, ids: string[]): Promise<Map<string, PayAmount>> {
  const run = await db.from("payroll_runs").select("id").eq("unit_id", unitId).eq("period_start", start).eq("period_end", end).maybeSingle();
  if (run.error) throw run.error;
  const [{ fetchRunSnapshots }, { legacyAddOnTotal }] = await Promise.all([import("@/lib/payroll-process"), import("@/lib/contract-billing-addons")]);
  const all = await fetchRunSnapshots(String(run.data?.id));
  const last = all.reduce((m, x) => Math.max(m, Number(x.version) || 0), 0);
  return new Map(all.filter((x) => Number(x.version) === last && ids.includes(x.candidate_id)).map((x) => [x.candidate_id, {
    gross: Number(x.gross) || 0, ded: Number(x.total_deductions) || 0, net: Number(x.net_pay) || 0, er: (Number(x.total_employer) || 0) - legacyAddOnTotal(x.employer_contributions as never),
  }]));
}

/** After an approval the sheet, payroll, invoice and dashboards all read again. */
export const refreshAfterCorrection = (qc: QueryClient) => qc.invalidateQueries();
