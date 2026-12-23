import { supabase } from "@/integrations/supabase/client";
import { roundDutyDays } from "./duty-days";

// ---------------------------------------------------------------------------
// Organization-level invoice output rules. An organization can bill everything on one
// invoice (default) or route each kind of billable item to a separate invoice
// part — or leave it out. Each part takes its own number when finalised.
// ---------------------------------------------------------------------------

export type InvoiceItemKey = "regular" | "ph" | "ed" | "reliever" | "extras";
export type InvoicePart = { key: string; label: string };
export type InvoiceSplit = {
  parts: InvoicePart[];
  /** Item → part key, or "exclude" to leave it off every invoice. */
  assign: Record<InvoiceItemKey, string>;
  /** Contract choice: ED as its own invoice lines (P Days line + Extra Duty line). */
  edLines?: boolean;
  /** Contract choice: show the Extra Duty line per day or per hour (amount unchanged). Null = default. */
  edUnit?: InvoiceEdUnit | null;
  /** Contract switch: every whole Extra Duty day bills at the contract day rate (part-day hours stay at the ED rate). */
  wholeEdAtDayRate?: boolean;
  /** Contract switch: a custom per-hour ED rate is shown on the invoice as days (rate × shift hours). */
  hourlyEdAsDays?: boolean;
  /** Contract switch: duty lines print "@ Rs. <day rate> Per Duty" instead of the monthly rate. */
  perDutyLabel?: boolean;
  /**
   * Contract switch "Bill double shifts at 2x": a whole extra shift on a Present day bills as hours at 2x the hourly
   * rate, for attendance periods ending from `from` to `until` (null until = every month from then on).
   */
  doubleShift2x?: { from: string | null; until: string | null };
  /**
   * "Separate OT invoice" (owner 23-Dec, L&T): reliever lines split like the posted guard's — their
   * regular duties stay on the main invoice, their OT goes to the OT invoice — instead of the whole
   * reliever line moving to one part.
   */
  relieverByDuty?: boolean;
  /**
   * Contract setting "OT per hour = day rate ÷ N" (client_contracts.invoice_ot_hour_divisor, owner 24-Dec, L&T: 8):
   * every OT hour bills at the role's day rate ÷ N, whatever the duty length. Follows the dated OT invoice.
   */
  otHourDivisor?: number;
};

/** Whether the contract's "Bill double shifts at 2x" setting covers an attendance period ending on `periodEnd`. */
export function doubleShift2xApplies(split: Pick<InvoiceSplit, "doubleShift2x">, periodEnd: string | null | undefined): boolean {
  const rule = split.doubleShift2x;
  if (!rule || !periodEnd) return false;
  if (rule.from && periodEnd < rule.from) return false;
  if (rule.until && periodEnd > rule.until) return false;
  return true;
}

/** How the Extra Duty line is priced on the invoice page / print / exports. Display only. */
export type InvoiceEdUnit = "days" | "hours";
export const INVOICE_ED_UNITS: { value: InvoiceEdUnit; label: string; hint: string }[] = [
  { value: "days", label: "Per day", hint: "every line: duties × day rate, e.g. 26 Duty × ₹1,103.13" },
  { value: "hours", label: "Per hour", hint: "every line: hours × hourly rate, e.g. 312 hrs × ₹91.93" },
];
export function normalizeInvoiceEdUnit(raw: unknown): InvoiceEdUnit | null {
  return raw === "days" || raw === "hours" ? raw : null;
}

/** Contract setting for how Extra Duty appears on the invoice. */
export type InvoiceEdMode = "combined" | "separate_lines" | "separate_invoice" | "separate_ot_invoice";
export const INVOICE_ED_MODES: { value: InvoiceEdMode; label: string; hint: string }[] = [
  { value: "combined", label: "Combined (P + ED as one total)", hint: "e.g. 27 P Days + 6 ED = 33 duties on one line" },
  { value: "separate_lines", label: "Separate lines, same invoice", hint: "P Days line and an Extra Duty hours line with the ED rate" },
  { value: "separate_invoice", label: "Separate Extra Duty invoice", hint: "P Days on the main invoice, Extra Duty on its own invoice" },
];

export function normalizeInvoiceEdMode(raw: unknown): InvoiceEdMode | null {
  return raw === "combined" || raw === "separate_lines" || raw === "separate_invoice" ? raw : null;
}

/** Null is inheritance, not the explicit Combined selection. */
export const invoiceEdModeForSave = (mode: InvoiceEdMode | null | undefined) => normalizeInvoiceEdMode(mode);

/** Apply the contract's Extra Duty choice on top of the saved split rule. */
export function applyInvoiceEdMode(base: InvoiceSplit, mode: InvoiceEdMode | null): InvoiceSplit {
  if (!mode) return base;
  const regularPart = base.assign.regular === EXCLUDE ? (base.parts[0]?.key ?? MAIN_PART) : base.assign.regular;
  if (mode === "separate_ot_invoice") {
    // Regular duties (and PH / extra charges) on the main invoice, every OT duty on the "OT" invoice.
    const assign = { ...base.assign, regular: regularPart, ph: base.assign.ph === EXCLUDE ? EXCLUDE : regularPart, ed: OT_PART, reliever: OT_PART };
    if (assign.extras !== EXCLUDE && assign.extras !== regularPart) assign.extras = regularPart;
    const main = base.parts.find((p) => p.key === regularPart) ?? { key: regularPart, label: "Main invoice" };
    return { parts: [main, { key: OT_PART, label: "OT" }], assign, edLines: true, relieverByDuty: true };
  }
  if (mode === "separate_invoice") {
    if (base.assign.ed !== EXCLUDE && base.assign.ed !== regularPart) return { ...base, assign: { ...base.assign, reliever: base.assign.ed }, edLines: true };
    const parts = base.parts.some((p) => p.key === "ed") ? base.parts : [...base.parts, { key: "ed", label: "Extra Duty" }];
    return { parts, assign: { ...base.assign, ed: "ed", reliever: "ed" }, edLines: true };
  }
  const assign = { ...base.assign, ed: regularPart, reliever: regularPart };
  const used = new Set(Object.values(assign));
  const parts = base.parts.filter((p) => used.has(p.key));
  return { parts: parts.length ? parts : base.parts.slice(0, 1), assign, edLines: mode === "separate_lines" };
}

export const EXCLUDE = "exclude";
export const MAIN_PART = "main";
/** Invoice part that carries Extra Duty / OT when the contract bills it on its own invoice. */
export const OT_PART = "ed";

export const INVOICE_ITEMS: { key: InvoiceItemKey; label: string; hint: string }[] = [
  { key: "regular", label: "Regular duties", hint: "Present days of the posted guard" },
  { key: "ph", label: "Paid holidays", hint: "PH days credited from the attendance sheet" },
  { key: "ed", label: "Extra Duty (ED)", hint: "Extra duties / overtime entered on the sheet" },
  { key: "reliever", label: "Reliever duties", hint: "Duties done as reliever at this site (incl. night cover)" },
  { key: "extras", label: "Additional charges", hint: "Extra charges added to the invoice" },
];

export const DEFAULT_SPLIT: InvoiceSplit = {
  parts: [{ key: MAIN_PART, label: "Main invoice" }],
  assign: { regular: MAIN_PART, ph: MAIN_PART, ed: MAIN_PART, reliever: MAIN_PART, extras: MAIN_PART },
};

export function parseInvoiceSplit(raw: unknown): InvoiceSplit {
  if (!raw || typeof raw !== "object") return DEFAULT_SPLIT;
  const r = raw as { parts?: unknown; assign?: unknown };
  const parts = (Array.isArray(r.parts) ? r.parts : [])
    .map((p) => ({ key: String((p as InvoicePart)?.key ?? "").trim(), label: String((p as InvoicePart)?.label ?? "").trim() }))
    .filter((p) => p.key);
  if (!parts.length) return DEFAULT_SPLIT;
  const keys = new Set(parts.map((p) => p.key));
  const a = (r.assign ?? {}) as Record<string, unknown>;
  const assign = {} as Record<InvoiceItemKey, string>;
  for (const it of INVOICE_ITEMS) {
    const v = String(a[it.key] ?? parts[0].key);
    assign[it.key] = v === EXCLUDE || keys.has(v) ? v : parts[0].key;
  }
  return { parts: parts.map((p, i) => ({ ...p, label: p.label || `Invoice ${i + 1}` })), assign };
}

export const isSplit = (s: InvoiceSplit) =>
  s.parts.length > 1 || Object.values(s.assign).some((v) => v === EXCLUDE);

export function resolveInvoiceSplit(contractRule: unknown, organizationRule: unknown): InvoiceSplit {
  return parseInvoiceSplit(contractRule ?? organizationRule);
}

/** Contract columns that shape the invoice output (see INVOICE_SPLIT_CONTRACT_COLS). */
export type InvoiceSplitContractRow = {
  invoice_split?: unknown;
  invoice_ed_mode?: unknown;
  invoice_ed_unit?: unknown;
  invoice_whole_ed_day_rate?: unknown;
  invoice_hourly_ed_as_days?: unknown;
  invoice_per_duty_label?: unknown;
  invoice_double_shift_2x?: unknown;
  invoice_double_shift_from?: unknown;
  invoice_double_shift_until?: unknown;
  /** Periods starting on/after this date bill all OT on a separate "OT" invoice (owner 23-Dec, L&T). */
  invoice_ot_invoice_from?: unknown;
  /** With the OT invoice: OT per hour = day rate ÷ this number (invoice only, wages unchanged). */
  invoice_ot_hour_divisor?: unknown;
};
export const INVOICE_SPLIT_CONTRACT_COLS =
  "invoice_split, invoice_ed_mode, invoice_ed_unit, invoice_whole_ed_day_rate, invoice_hourly_ed_as_days, invoice_per_duty_label, invoice_double_shift_2x, invoice_double_shift_from, invoice_double_shift_until, invoice_ot_invoice_from, invoice_ot_hour_divisor";

/** Pure form of loadOrgInvoiceSplit: the contract's own rule, else the organization's, then the contract ED mode. */
/** Whether the contract's dated "OT on its own invoice" setting covers an attendance period starting on `periodStart`. */
export function otInvoiceApplies(contract: Pick<InvoiceSplitContractRow, "invoice_ot_invoice_from"> | null | undefined, periodStart: string | null | undefined): boolean {
  const from = typeof contract?.invoice_ot_invoice_from === "string" ? contract.invoice_ot_invoice_from.slice(0, 10) : null;
  return !!from && !!periodStart && periodStart.slice(0, 10) >= from;
}

export function resolveOrgInvoiceSplit(
  contract: InvoiceSplitContractRow | null | undefined,
  customerSplit: unknown,
  /** Attendance period start: decides the dated OT-invoice setting (unknown = not applied). */
  periodStart?: string | null,
): InvoiceSplit {
  const edMode: InvoiceEdMode | null = otInvoiceApplies(contract, periodStart) ? "separate_ot_invoice" : normalizeInvoiceEdMode(contract?.invoice_ed_mode);
  const edUnit = normalizeInvoiceEdUnit(contract?.invoice_ed_unit);
  const split =
    contract?.invoice_split != null
      ? applyInvoiceEdMode(resolveInvoiceSplit(contract.invoice_split, null), edMode)
      : applyInvoiceEdMode(parseInvoiceSplit(customerSplit), edMode);
  const out: InvoiceSplit = edUnit ? { ...split, edUnit } : { ...split };
  if (contract?.invoice_whole_ed_day_rate === true) out.wholeEdAtDayRate = true;
  if (contract?.invoice_hourly_ed_as_days === true) out.hourlyEdAsDays = true;
  if (contract?.invoice_per_duty_label === true) out.perDutyLabel = true;
  const otDivisor = Number(contract?.invoice_ot_hour_divisor);
  if (otDivisor > 0 && otInvoiceApplies(contract, periodStart)) out.otHourDivisor = otDivisor;
  if (contract?.invoice_double_shift_2x === true) {
    const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
    out.doubleShift2x = { from: day(contract.invoice_double_shift_from), until: day(contract.invoice_double_shift_until) };
  }
  return out;
}

export async function loadOrgInvoiceSplit(customerId: string | null, contractId?: string | null, periodStart?: string | null): Promise<InvoiceSplit> {
  let contract: InvoiceSplitContractRow | null = null;
  if (contractId) {
    const { data, error } = await supabase
      .from("client_contracts")
      .select(INVOICE_SPLIT_CONTRACT_COLS as never)
      .eq("id", contractId)
      .maybeSingle();
    if (error) throw error;
    contract = data as InvoiceSplitContractRow | null;
    if (contract?.invoice_split != null) return resolveOrgInvoiceSplit(contract, null, periodStart);
  }
  if (!customerId) return resolveOrgInvoiceSplit(contract, null, periodStart);
  const { data, error } = await supabase
    .from("customers")
    .select("invoice_split" as never)
    .eq("id", customerId)
    .maybeSingle();
  if (error) throw error;
  return resolveOrgInvoiceSplit(contract, (data as { invoice_split?: unknown } | null)?.invoice_split, periodStart);
}

type TotalsLike = { pDays: number; phDays: number; otDays: number; otHours: number; tDays: number };

/**
 * Billed days of one invoice line that belong to `part`. Reliever lines go
 * wholly to the reliever part; primary lines split regular / PH / ED.
 */
export function totalsForPart<T extends TotalsLike>(totals: T, isPrimary: boolean, split: InvoiceSplit, part: string): T {
  if (!isPrimary && !split.relieverByDuty) {
    const on = split.assign.reliever === part;
    return on ? totals : { ...totals, pDays: 0, phDays: 0, otDays: 0, otHours: 0, tDays: 0 };
  }
  const pDays = split.assign.regular === part ? totals.pDays : 0;
  const phDays = split.assign.ph === part ? totals.phDays : 0;
  const otDays = split.assign.ed === part ? totals.otDays : 0;
  return { ...totals, pDays, phDays, otDays, otHours: otDays, tDays: roundDutyDays(pDays + phDays + otDays) };
}

/**
 * No blank OT invoice (owner 23-Dec): when the contract bills OT on its own invoice but this period has
 * no OT (and no OT invoice was issued), the site has one invoice only — the OT part is dropped.
 */
export function withoutEmptyOtPart(split: InvoiceSplit, hasOt: boolean): InvoiceSplit {
  if (!split.relieverByDuty || hasOt || !split.parts.some((p) => p.key === OT_PART)) return split;
  const main = split.assign.regular;
  const parts = split.parts.filter((p) => p.key !== OT_PART);
  return { ...split, parts, assign: { ...split.assign, ed: main, reliever: main } };
}
