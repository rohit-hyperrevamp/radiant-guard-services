import { ALWAYS_IGST } from "./gst-tax";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/supabase-batch";
import type { PeriodStatus } from "@/lib/period-status";

/**
 * Invoice bundles (owner 22-Dec): a saved set of client sites billed on ONE invoice each month
 * (e.g. BFL "Maharashtra · Permanent · SGL" under BFL's GSTIN 27AABCB1518L1ZS). Sites keep their
 * own attendance, payroll and invoice maths; the bundle only decides which sites share an invoice
 * number. Tables `invoice_bundles` / `invoice_bundle_units` (one bundle per site, same billing state).
 */
export type InvoiceBundle = {
  id: string;
  /** Client the bundle is shown under (BFL, L&T Finance …). */
  client_group: string;
  name: string;
  customer_id: string | null;
  party_name: string;
  party_address: string;
  client_gstin: string | null;
  billing_state: string;
  deployment: "permanent" | "temporary" | null;
  location_category: string | null;
  client_token: string | null;
  notes: string;
  active: boolean;
  sort_order: number;
  /**
   * "sites" = its own member sites (main invoice part). "ot" (owner 23-Dec, e.g. "Rajasthan · OT") =
   * no members of its own: it bills the OT part of every site in this client's bundles of the same
   * billing state, on one OT invoice.
   */
  kind?: "sites" | "ot";
  unitIds: string[];
};

/** Invoice part a bundle bills: the OT part for an OT bundle, else the main invoice. */
export const bundlePartKey = (b: Pick<InvoiceBundle, "kind">) => (b.kind === "ot" ? "ed" : "main");

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** An OT bundle's sites = every site of the same client's site bundles in its billing state. */
export function withOtBundleSites(bundles: InvoiceBundle[]): InvoiceBundle[] {
  return bundles.map((b) => {
    if (b.kind !== "ot") return b;
    const ids = bundles
      .filter((x) => x.kind !== "ot" && x.active && norm(x.client_group) === norm(b.client_group) && norm(x.billing_state) === norm(b.billing_state))
      .flatMap((x) => x.unitIds);
    return { ...b, unitIds: Array.from(new Set(ids)) };
  });
}

export const INVOICE_BUNDLES_QK = ["invoice-bundles"] as const;

export async function loadInvoiceBundles(): Promise<InvoiceBundle[]> {
  const db = supabase as unknown as { from: (t: string) => any };
  const [{ data: b, error: be }, m] = await Promise.all([
    db.from("invoice_bundles").select("*").order("sort_order").order("billing_state").order("name"),
    fetchAllPages<{ bundle_id: string; unit_id: string }>((from, to) => db.from("invoice_bundle_units").select("bundle_id, unit_id").order("unit_id").order("bundle_id").range(from, to)),
  ]);
  if (be) throw new Error(be.message);
  const members = new Map<string, string[]>();
  for (const r of m) members.set(r.bundle_id, [...(members.get(r.bundle_id) ?? []), r.unit_id]);
  return withOtBundleSites(((b ?? []) as Omit<InvoiceBundle, "unitIds">[]).map((x) => ({ ...x, unitIds: members.get(x.id) ?? [] })));
}

export type BundleSiteState = "invoiced" | "ready" | "pending" | "not_this_month";
export type BundleSite = { unitId: string; state: BundleSiteState; reason: string; invoiceNo: string | null };

/**
 * Where each site of a bundle stands this month, from the register's own period status:
 * invoiced (a final invoice links it), ready (attendance approved, nothing issued), pending
 * (attendance not approved yet) or not this month (its contract does not cover the window).
 */
export function bundleSiteStates(
  unitIds: string[],
  statuses: Map<string, PeriodStatus> | undefined,
  inMonth: Set<string>,
  invoiceNoOf: (unitId: string) => string | null,
): BundleSite[] {
  return unitIds.map((unitId) => {
    if (!inMonth.has(unitId)) return { unitId, state: "not_this_month", reason: "No contract for this month", invoiceNo: null };
    const no = invoiceNoOf(unitId);
    if (no) return { unitId, state: "invoiced", reason: `Invoiced · ${no}`, invoiceNo: no };
    const s = statuses?.get(unitId);
    const att = s?.attendance ?? "none";
    if (att === "approved") return { unitId, state: "ready", reason: "Attendance approved", invoiceNo: null };
    const label: Record<string, string> = { none: "No attendance yet", draft: "Attendance in draft", submitted: "Attendance submitted — waiting for approval", rejected: "Attendance sent back" };
    return { unitId, state: "pending", reason: label[att] ?? `Attendance ${att}`, invoiceNo: null };
  });
}

/** OT card: an approved site without any OT this month has nothing to bill on the OT invoice. */
export function withoutIdleOtSites(sites: BundleSite[], withOt: Set<string>): BundleSite[] {
  return sites.map((s) => s.state === "ready" && !withOt.has(s.unitId) ? { ...s, state: "not_this_month" as const, reason: "No OT this month" } : s);
}

/**
 * The invoices behind a set of cards. An issued invoice appears once, with the sites it was ISSUED for (a site may
 * have moved to another card since) and under the card that holds most of them; then each card's sites not invoiced yet.
 */
export function invoiceGroups(cards: { bundle: { id: string }; sites: BundleSite[] }[], issuedUnits: (invoiceNo: string) => string[] | undefined) {
  const groups: { cardId: string; ids: string[]; invoiceNo: string | null }[] = [];
  const count = (c: (typeof cards)[number], no: string) => c.sites.filter((s) => s.invoiceNo === no).length;
  for (const c of cards) {
    for (const no of Array.from(new Set(c.sites.map((s) => s.invoiceNo).filter((x): x is string => !!x))).sort()) {
      const owner = cards.reduce((a, b) => (count(b, no) > count(a, no) ? b : a));
      if (owner !== c) continue;
      const ids = issuedUnits(no);
      if (!ids?.length) throw new Error(`The sites of invoice ${no} could not be read. Try again.`);
      groups.push({ cardId: c.bundle.id, ids, invoiceNo: no });
    }
    const open = c.sites.filter((s) => s.state === "ready" || s.state === "pending").map((s) => s.unitId);
    if (open.length) groups.push({ cardId: c.bundle.id, ids: open, invoiceNo: null });
  }
  return groups;
}

export type IssuedSite = { unitId: string; start: string; end: string };
/** Sites (with their periods) each of these final invoices was issued for. */
export async function loadIssuedSites(invoiceIds: string[]): Promise<Map<string, IssuedSite[]>> {
  const db = supabase as unknown as { from: (t: string) => any };
  const out = new Map<string, IssuedSite[]>();
  for (let i = 0; i < invoiceIds.length; i += 100) {
    const chunk = invoiceIds.slice(i, i + 100);
    const rows = await fetchAllPages<{ final_invoice_id: string; unit_id: string; period_start: string; period_end: string }>((from, to) =>
      db.from("final_invoice_units").select("final_invoice_id, unit_id, period_start, period_end").in("final_invoice_id", chunk).order("id").range(from, to));
    for (const r of rows) out.set(r.final_invoice_id, [...(out.get(r.final_invoice_id) ?? []), { unitId: r.unit_id, start: r.period_start, end: r.period_end }]);
  }
  return out;
}

export type BundleSummary = {
  total: number;
  invoiced: number;
  ready: number;
  pending: number;
  notThisMonth: number;
  invoiceNos: string[];
  /** done = every site this month on one invoice; ready = all left are ready; partial = some invoiced. */
  stage: "empty" | "pending" | "ready" | "partial" | "done";
};

export function summariseBundle(sites: BundleSite[]): BundleSummary {
  const n = (s: BundleSiteState) => sites.filter((x) => x.state === s).length;
  const invoiced = n("invoiced"), ready = n("ready"), pending = n("pending"), notThisMonth = n("not_this_month");
  const live = sites.length - notThisMonth;
  const invoiceNos = Array.from(new Set(sites.map((s) => s.invoiceNo).filter((x): x is string => !!x))).sort();
  const stage: BundleSummary["stage"] = live === 0 ? "empty"
    : invoiced === live ? "done"
    : invoiced > 0 ? "partial"
    : pending === 0 ? "ready"
    : "pending";
  return { total: sites.length, invoiced, ready, pending, notThisMonth, invoiceNos, stage };
}

/** One site's share of a bundle invoice, from the live invoice engine. */
export type BundleLine = {
  unitId: string;
  code: string;
  name: string;
  sapCode: string;
  district: string;
  state: string;
  pincode: string;
  address: string;
  strength: number;
  duties: number;
  taxable: number;
  gstOption: string | null | undefined;
  periodStart: string;
  periodEnd: string;
};

/** Reasons a set of ready sites cannot become one invoice (checked before a number is used). */
export function bundleBlockers(lines: BundleLine[], extra: { unitId: string; name: string; reason: string }[]): string[] {
  const out = extra.map((e) => `${e.name}: ${e.reason}`);
  const periods = new Set(lines.map((l) => `${l.periodStart}|${l.periodEnd}`));
  if (periods.size > 1) out.push(`Sites have different attendance periods (${[...periods].map((p) => p.replace("|", " → ")).join(", ")}) — one invoice covers one period.`);
  const gst = new Set(lines.map((l) => (l.gstOption === "none" ? "none" : "gst")));
  if (gst.size > 1) out.push("Some sites charge GST and some do not — split them into separate bundles.");
  if (lines.some((l) => l.gstOption === ALWAYS_IGST) && lines.some((l) => l.gstOption !== ALWAYS_IGST && l.gstOption !== "none"))
    out.push("Some sites are set to Always IGST and some are not — make the GST choice the same on their contracts.");
  return out;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The client's annexure: one row per site, same columns as the BFL Pan-India annexure. */
export function bundleAnnexureRows(args: {
  bundle: Pick<InvoiceBundle, "name" | "client_gstin" | "deployment" | "location_category">;
  lines: BundleLine[];
  supplierGstin: string;
  invoiceNo: string;
  invoiceDate: string;
  intraState: boolean;
}): Record<string, unknown>[] {
  return args.lines.map((l, i) => {
    const gst = l.gstOption === "none" ? 0 : r2(l.taxable * 0.18);
    return {
      "Sr No": i + 1,
      "Location Name (Branch Name)": l.name,
      "Site ID": l.code,
      "SAP Code": l.sapCode,
      "District": l.district,
      "State": l.state,
      "Location Category": args.bundle.location_category ?? "",
      "Pin Code": l.pincode,
      "Address": l.address,
      "SG Count": l.strength,
      "Dpl Type": args.bundle.deployment === "temporary" ? "Temporary" : args.bundle.deployment === "permanent" ? "Permanent" : "",
      "Client GST No.": args.bundle.client_gstin ?? "",
      "Vendor GST No.": args.supplierGstin,
      "Invoice Number": args.invoiceNo,
      "Invoice Date": args.invoiceDate,
      "Worked Days": l.duties,
      "Service Start Date": l.periodStart,
      "Service End Date": l.periodEnd,
      "Basic Billing Claimed": r2(l.taxable),
      [args.intraState ? "GST@18% (CGST+SGST)" : "GST@18% (IGST)"]: gst,
      "With GST Invoice Value": r2(l.taxable + gst),
    };
  });
}
