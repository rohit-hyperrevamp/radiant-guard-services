import { supabase } from "@/integrations/supabase/client";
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
  const [{ data: b, error: be }, { data: m, error: me }] = await Promise.all([
    db.from("invoice_bundles").select("*").order("sort_order").order("billing_state").order("name"),
    db.from("invoice_bundle_units").select("bundle_id, unit_id").range(0, 9999),
  ]);
  if (be) throw new Error(be.message);
  if (me) throw new Error(me.message);
  const members = new Map<string, string[]>();
  for (const r of (m ?? []) as { bundle_id: string; unit_id: string }[]) members.set(r.bundle_id, [...(members.get(r.bundle_id) ?? []), r.unit_id]);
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

/** One guard's billed line on a site's invoice part (dashboard-finance `mis`), with the site's own fields. */
export type GuardMisInput = {
  /** "main" = the site card's invoice, "ot" = the separate OT invoice. */
  kind: "main" | "ot";
  bundleName: string;
  invoiceNo: string;
  invoiceDate: string;
  intraState: boolean;
  sites: {
    unitId: string; name: string; state: string; sapCode: string; zone: string; gstOption: string | null | undefined;
    extraCharges: { description: string; amount: number }[];
    guards: { candidateId: string; employeeCode: string; name: string; joiningDate: string | null; isRegular: boolean; designation: string; shiftHours: number; contracted: number; perDay: number; billingDays: number | null; workingDays: number; edDays: number; edAmount: number; duties: number; amount: number }[];
  }[];
};

export type GuardMisLine = {
  unitId: string; candidateId: string; empCode: string; regular: boolean; name: string; doj: string; designation: string;
  branch: string; state: string; sapCode: string; zone: string; monthDays: number | null; billingRate: number; perDay: number;
  workingDays: number; edDays: number; edAmount: number; amount: number;
  otInvoiceNo: string; otInvoiceDate: string; otDuties: number; otAmount: number; gstFree: boolean;
};
export type GuardMisSection = { bundleName: string; kind: "main" | "ot"; invoiceNo: string; invoiceDate: string; intraState: boolean; lines: GuardMisLine[] };

/**
 * The client MIS, one line per guard per branch (owner 23-Dec, L&T's own sheet): regular duties on the site
 * card's invoice, and the duties of the separate OT invoice on the same guard's line when that card is chosen.
 * A guard with two different rates at one branch keeps a line per rate. Amounts are the invoice engine's.
 */
export function guardMisSections(inputs: GuardMisInput[]): GuardMisSection[] {
  const r4 = (n: number) => Math.round(n * 10000) / 10000;
  const sections: GuardMisSection[] = [];
  const sectionOfUnit = new Map<string, GuardMisSection>();
  for (const g of [...inputs].sort((a, b) => Number(a.kind === "ot") - Number(b.kind === "ot"))) {
    const own: GuardMisSection = { bundleName: g.bundleName, kind: g.kind, invoiceNo: g.kind === "ot" ? "" : g.invoiceNo, invoiceDate: g.kind === "ot" ? "" : g.invoiceDate, intraState: g.intraState, lines: [] };
    for (const site of g.sites) {
      const target = g.kind === "ot" ? sectionOfUnit.get(site.unitId) ?? own : own;
      if (g.kind === "main") sectionOfUnit.set(site.unitId, own);
      const blank = (): GuardMisLine => ({
        unitId: site.unitId, candidateId: "", empCode: "", regular: false, name: "", doj: "", designation: "", branch: site.name, state: site.state, sapCode: site.sapCode, zone: site.zone,
        monthDays: null, billingRate: 0, perDay: 0, workingDays: 0, edDays: 0, edAmount: 0, amount: 0, otInvoiceNo: "", otInvoiceDate: "", otDuties: 0, otAmount: 0, gstFree: site.gstOption === "none",
      });
      const add = (l: GuardMisLine, duties: { working: number; ed: number; edAmount: number; all: number }, amount: number) => {
        if (g.kind === "ot") {
          l.otDuties = r4(l.otDuties + duties.all); l.otAmount = r2(l.otAmount + amount);
          l.otInvoiceNo = g.invoiceNo; l.otInvoiceDate = g.invoiceDate;
        } else {
          l.workingDays = r4(l.workingDays + duties.working); l.edDays = r4(l.edDays + duties.ed); l.edAmount = r2(l.edAmount + duties.edAmount); l.amount = r2(l.amount + amount);
        }
      };
      for (const p of site.guards) {
        if (!(p.duties > 0) && !(p.amount > 0)) continue;
        const designation = `${p.designation} @ (${String(p.shiftHours).padStart(2, "0")})`;
        let l = target.lines.find((x) => x.unitId === site.unitId && x.candidateId === p.candidateId && x.designation === designation && Math.abs(x.perDay - p.perDay) < 0.005);
        if (!l) {
          l = { ...blank(), candidateId: p.candidateId, empCode: p.employeeCode, name: p.name, doj: (p.joiningDate ?? "").slice(0, 10), designation, monthDays: p.billingDays, billingRate: r2(p.contracted), perDay: r2(p.perDay) };
          target.lines.push(l);
        }
        l.regular = l.regular || p.isRegular;
        add(l, { working: p.workingDays, ed: p.edDays, edAmount: p.edAmount, all: p.duties }, p.amount);
      }
      for (const c of site.extraCharges) {
        if (!c.amount) continue;
        const l = { ...blank(), name: c.description };
        add(l, { working: 0, ed: 0, edAmount: 0, all: 0 }, c.amount);
        target.lines.push(l);
      }
    }
    if (own.lines.length) sections.push(own);
  }
  for (const s of sections) {
    s.lines.sort((a, b) => a.branch.localeCompare(b.branch) || Number(!a.candidateId) - Number(!b.candidateId) || Number(b.regular) - Number(a.regular) || b.workingDays - a.workingDays || a.name.localeCompare(b.name));
  }
  return sections;
}

/** The MIS sheet as cells: header, each invoice's guards, its total line, a blank line — L&T's column order. */
export function guardMisTable(sections: GuardMisSection[], entity: string): { header: string[]; rows: (string | number)[][]; totalRows: number[]; summary: (string | number)[][] } {
  const withEd = sections.some((s) => s.lines.some((l) => l.edDays > 0));
  const header = [
    "S.No", "Invoice No", "Invoice Date", "OT Invoice No", "OT Invoice Date", "Emp Code", "Regular/ Reliever Guard", "Employee Name", "DOJ", "Entity", "Designation",
    "Location/Branch Name", "State", "Branch SAP Code", "Zone", "Month Days", "Billing Rate", "Per day Rate", "OT Rate (per duty)", "Working days",
    ...(withEd ? ["Extra Duty in invoice (days)", "Extra Duty in invoice (amount)"] : []),
    "OT & Night Duties", "OT & Night Amount", "OT & Night Amount With GST", "Total Billing Amt", "CGST @9%", "SGST @9%", "IGST @18%", "Grand Total",
  ];
  const dmyOf = (iso: string) => (iso ? iso.split("-").reverse().join("-") : "");
  const rows: (string | number)[][] = [];
  const totalRows: number[] = [];
  const summary: (string | number)[][] = [];
  const first = header.indexOf("Working days");
  for (const s of sections) {
    const sum = new Array(header.length - first).fill(0) as number[];
    s.lines.forEach((l, i) => {
      const half = l.gstFree || !s.intraState ? 0 : r2(l.amount * 0.09);
      const igst = l.gstFree || s.intraState ? 0 : r2(l.amount * 0.18);
      const nums = [
        l.workingDays, ...(withEd ? [l.edDays, l.edAmount] : []),
        l.otDuties, l.otAmount, l.gstFree ? l.otAmount : r2(l.otAmount * 1.18), l.amount, half, half, igst, r2(l.amount + half + half + igst),
      ];
      nums.forEach((n, k) => { sum[k] += n; });
      rows.push([
        i + 1, s.invoiceNo, s.invoiceDate, l.otInvoiceNo, l.otInvoiceDate, l.empCode, l.candidateId ? (l.regular ? "Regular" : "Reliever") : "", l.name, dmyOf(l.doj), entity, l.designation,
        l.branch, l.state, l.sapCode, l.zone, l.monthDays ?? "", l.billingRate || "", l.perDay || "", l.otDuties > 0 ? r2(l.otAmount / l.otDuties) : 0, ...nums,
      ]);
    });
    const t = sum.map((n) => Math.round(n * 10000) / 10000).map((n, k) => (header[first + k].match(/days|Duties/) ? n : r2(n)));
    const total: (string | number)[] = new Array(first).fill("");
    total[header.indexOf("Location/Branch Name")] = `TOTAL — ${s.bundleName}`;
    totalRows.push(rows.length);
    rows.push([...total, ...t], new Array(header.length).fill(""));
    const at = (h: string) => t[header.indexOf(h) - first];
    summary.push([s.bundleName, s.invoiceNo, s.lines.filter((l) => l.candidateId).length, at("Working days"), at("Total Billing Amt"), at("Grand Total"), at("OT & Night Duties"), at("OT & Night Amount"), at("OT & Night Amount With GST")]);
  }
  return { header, rows, totalRows, summary };
}
