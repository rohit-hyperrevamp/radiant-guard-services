/** Reads and saves for Compliance › Monthly Challan / Monthly Compliances. Payslip money is read, never recalculated. */
import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { clientSites, fetchCharterUnitsLite, unitCoversPeriod } from "@/lib/charter-units";
import { fetchPayrollWindowsByUnit, payrollPeriodForMonth } from "@/lib/payroll-period";
import { payrollRunIsProcessed } from "@/lib/statutory-heads";
import { payslipEarnings, type AttendanceMark, type RegisterPayRow } from "@/lib/site-registers";
import { loadGstBillingBranches, resolveGstBillingBranch, taxSplit, normalizeState } from "@/lib/gst-billing";
import { getReference } from "@/lib/reference-data";
import { ptForSite } from "@/lib/pt-cross-site";
import type { PincodeRangeLike, PtSlabLike } from "@/lib/payroll-calc";
import { PDFJS_ASSETS } from "@/lib/pdfjs-assets";
import { safeFileName } from "@/lib/zip-store";
import {
  cleanIp, cleanUan, joinDraftPt, memberLines, readFileFacts, readingText, stateName,
  type FileFacts, type FileKind, type GstInvoice, type Head, type MemberLine, type MonthSlip, type PageText,
} from "@/lib/compliance-pack";

type Row = Record<string, unknown>;
const text = (v: unknown) => String(v ?? "").trim();
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const named = (list: unknown) => ((list ?? []) as Row[]).map((l) => ({ name: text(l.name), amount: num(l.amount) }));
export const COMPLIANCE_BUCKET = "compliance-files";
export const monthDate = (ym: string) => `${ym}-01`;
export const monthLast = (ym: string) => `${ym}-${new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()}`;

export type ComplianceClient = { id: string; code: string; name: string; alias: string; organisation: string; state: string; start: string; end: string; esicCode: string; own: boolean; site?: string; branchCode?: string; branchName?: string };

/** Clients whose contract covers the month (the payroll register's rule), Radiant's own offices flagged. */
export async function loadComplianceClients(ym: string): Promise<ComplianceClient[]> {
  const [y, m] = ym.split("-").map(Number);
  const [charter, branches, offices] = await Promise.all([
    fetchCharterUnitsLite(),
    supabase.from("esic_branches").select("id, esic_code").then((r) => { if (r.error) throw r.error; return new Map(r.data.map((b) => [b.id, text(b.esic_code)])); }),
    supabase.from("branches").select("id, code, name").then((r) => { if (r.error) throw r.error; return new Map(r.data.map((b) => [b.id, b])); }),
  ]);
  const ids = charter.units.map((u) => u.id);
  const [windows, facts] = await Promise.all([
    fetchPayrollWindowsByUnit(ids),
    fetchInChunks<{ id: string; esic_branch_id: string | null; pt_state: string | null; branch_id: string | null; location: string | null }>(ids, (c, a, b) => supabase.from("units").select("id, esic_branch_id, pt_state, branch_id, location" as never).in("id", c).order("id").range(a, b) as never),
  ]);
  const extra = new Map(facts.map((f) => [f.id, f]));
  const clients = new Set(clientSites(charter.units).map((u) => u.id));
  return charter.units.flatMap((u) => {
    const { start, end } = payrollPeriodForMonth(y, m - 1, windows.get(u.id) ?? null);
    if (!unitCoversPeriod(u, start, end)) return [];
    const f = extra.get(u.id);
    return [{ id: u.id, code: u.code, name: u.name, alias: u.alias_name ?? "", organisation: u.customer_name, state: stateName(f?.pt_state || u.client_state || u.billing_state), start, end, esicCode: branches.get(f?.esic_branch_id ?? "") ?? "", own: !clients.has(u.id), site: text(f?.location), branchCode: text(offices.get(f?.branch_id ?? "")?.code), branchName: text(offices.get(f?.branch_id ?? "")?.name) }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export type MonthSlips = { slips: MonthSlip[]; /** Clients whose payroll could not be worked out, with the reason. */ blocked: { client: string; reason: string }[] };
const DRAFT_BATCH = 60;

/**
 * The month's payslips, one per guard and client. For each client: the old payroll's saved payslips (months run in
 * Pages), else the processed Radiant payroll, else live payroll marked "draft". `unitIds` limits the reading.
 */
export async function loadMonthSlips(qc: QueryClient, ym: string, clients: ComplianceClient[], unitIds?: string[], onStep?: (done: number, total: number) => void): Promise<MonthSlips> {
  if (!(await supabaseSessionReady())) throw new Error("Log in to Radiant first");
  const [y, m] = ym.split("-").map(Number);
  const only = unitIds ? new Set(unitIds) : null;
  const one = unitIds && unitIds.length <= 20 ? unitIds : null;
  const cols = "id, unit_id, candidate_id, client_code, client_name, employee_code, employee_name, designation_name, period_start, period_end, duty, ot, gross, net_pay, earnings, deductions, uan:raw->employee->>UAN, ip:raw->employee->>esic_no, reliever:raw->>reliever, fixed:raw->>fixed_working_days" + (one ? ", payrate:raw->payrate" : "");
  const [archive, runs] = await Promise.all([
    fetchAllPages<Row>((a, b) => {
      let q = supabase.from("pages_payslip_archive" as never).select(cols).eq("period_year", y).eq("period_month", m);
      if (one) q = q.in("unit_id", one);
      return q.order("id").range(a, b) as never;
    }),
    fetchAllPages<{ id: string; unit_id: string; period_start: string; period_end: string; payroll_status: string | null }>((a, b) => {
      let q = supabase.from("payroll_runs").select("id, unit_id, period_start, period_end, payroll_status").gte("period_end", monthDate(ym)).lte("period_end", monthLast(ym));
      if (one) q = q.in("unit_id", one);
      return q.order("id").range(a, b);
    }),
  ]);
  const byId = new Map(clients.map((c) => [c.id, c]));
  const out: MonthSlip[] = [];
  const done = new Set<string>();
  const wanted = (id: string) => !only || only.has(id);

  for (const r of archive) {
    const unitId = text(r.unit_id);
    if (!wanted(unitId)) continue;
    done.add(unitId);
    const c = byId.get(unitId);
    const reliever = num(r.reliever), ot = num(r.ot) + reliever;
    out.push({
      unitId, clientCode: text(r.client_code), clientName: c?.name || text(r.client_name), state: c?.state ?? "", start: text(r.period_start), end: text(r.period_end),
      source: "archive", uan: cleanUan(r.uan), ip: cleanIp(r.ip), gender: "",
      pay: {
        candidateId: text(r.candidate_id), employeeCode: text(r.employee_code), name: text(r.employee_name), designation: text(r.designation_name),
        paidDays: num(r.duty) + ot, edDays: ot, relieverDays: reliever, gross: num(r.gross), netPay: num(r.net_pay),
        earnings: named(r.earnings), deductions: named(r.deductions), fixedDuties: num(r.fixed), ...archiveRate(r.payrate as Row | undefined),
      },
    });
  }

  const processed = runs.filter((r) => payrollRunIsProcessed(r.payroll_status) && wanted(r.unit_id) && !done.has(r.unit_id));
  if (processed.length) {
    const runOf = new Map(processed.map((r) => [r.id, r]));
    const snaps = await fetchInChunks<Row>(processed.map((r) => r.id), (c, a, b) =>
      supabase.from("payroll_run_snapshots" as never).select("payroll_run_id, candidate_id, version, employee_code, full_name, paid_days, ed_days, gross, net_pay, earnings, additions, deductions, employer_contributions").in("payroll_run_id", c).order("id").range(a, b) as never);
    const latest = new Map<string, number>();
    for (const s of snaps) latest.set(text(s.payroll_run_id), Math.max(latest.get(text(s.payroll_run_id)) ?? 0, num(s.version)));
    for (const s of snaps) {
      const run = runOf.get(text(s.payroll_run_id))!;
      if (num(s.version) !== latest.get(run.id)) continue;
      const c = byId.get(run.unit_id);
      out.push({
        unitId: run.unit_id, clientCode: c?.code ?? "", clientName: c?.name ?? "", state: c?.state ?? "", start: run.period_start, end: run.period_end, source: "processed", uan: "", ip: "", gender: "",
        pay: {
          candidateId: text(s.candidate_id), employeeCode: text(s.employee_code), name: text(s.full_name), paidDays: num(s.paid_days), edDays: num(s.ed_days), gross: num(s.gross), netPay: num(s.net_pay),
          earnings: payslipEarnings(s.earnings, s.additions), deductions: named(s.deductions), employer: named(((s.employer_contributions ?? []) as Row[]).filter((l) => !l.billing_add_on)),
        },
      });
    }
    for (const r of processed) done.add(r.unit_id);
  }

  const open = clients.filter((c) => wanted(c.id) && !done.has(c.id));
  const blocked: MonthSlips["blocked"] = [];
  const onSlab = new Set<MonthSlip>();
  if (open.length) {
    const [{ computePayrollUnitsTotals, cleanLedgerName }, { getFinanceSharedContext }] = await Promise.all([import("@/lib/payroll-engine"), import("@/lib/finance-shared-context")]);
    const periods = new Map(open.map((c) => [c.id, { start: c.start, end: c.end }]));
    const context = await getFinanceSharedContext(qc, periods);
    for (let i = 0; i < open.length; i += DRAFT_BATCH) {
      onStep?.(i, open.length);
      const batch = open.slice(i, i + DRAFT_BATCH);
      await computePayrollUnitsTotals(new Map(batch.map((c) => [c.id, periods.get(c.id)!])), undefined, context, undefined, {
        onRows: (unitId, rows, reason) => {
          const c = byId.get(unitId)!;
          if (reason) blocked.push({ client: `${c.code} ${c.name}`, reason });
          for (const r of rows) {
            const w = r.wages;
            if (!w || !(num(r.totals?.tDays) > 0)) continue;
            const additions = (w as unknown as { additions?: { name: string; amount: number }[] }).additions ?? [];
            const list = (l: { name: string; amount: number }[] | undefined) => (l ?? []).map((x) => ({ name: cleanLedgerName(x.name) || x.name, amount: num(x.amount) }));
            const made: MonthSlip = {
              unitId, clientCode: c.code, clientName: c.name, state: c.state, start: c.start, end: c.end, source: "draft", uan: "", ip: "", gender: "",
              pay: {
                candidateId: r.id, employeeCode: r.employeeCode, name: r.name, designation: r.designation, paidDays: num(r.totals.tDays), edDays: num(r.totals.otDays), relieverDays: r.isReliever ? num(r.totals.otDays) : 0,
                gross: num(w.earnedGross), netPay: num(w.netPay), earnings: payslipEarnings((w.components ?? []).map((x) => ({ name: x.name, amount: num(x.amount) })), list(additions)), deductions: list(w.deductions as never), employer: list(w.employerContributions as never),
                rate: num(w.contractGross), rateLines: (r.resource?.components ?? []).map((x) => ({ name: x.name, amount: num(x.amount) })), fixedDuties: w.baseDays, shiftHours: r.shiftHours,
              },
            };
            out.push(made);
            if (r.usesPtSlab && r.isPrimary) onSlab.add(made);
          }
        },
      });
    }
    onStep?.(open.length, open.length);
  }

  const ids = [...new Set(out.map((s) => s.pay.candidateId).filter(Boolean))];
  const persons = await fetchInChunks<Row & { id: string }>(ids, (c, a, b) => supabase.from("candidates").select("id, gender, date_of_birth, compliance").in("id", c).order("id").range(a, b) as never);
  const person = new Map(persons.map((p) => [p.id, p]));
  for (const s of out) {
    const p = person.get(s.pay.candidateId), comp = (p?.compliance ?? {}) as Row;
    s.uan ||= cleanUan(comp.uan);
    s.ip ||= cleanIp(comp.esic_number);
    s.gender = text(p?.gender).replace(/^./, (x) => x.toUpperCase());
    s.dob = text(p?.date_of_birth);
    s.epsOff = comp.eps_enabled === false;
    s.pfNumber = text(comp.pf_number) || text(comp.epf_number);
    const c = byId.get(s.unitId);
    s.site = c?.site;
    s.branchCode = c?.branchCode;
    s.branchName = c?.branchName;
    s.esicCode = c?.esicCode;
  }
  out.sort((a, b) => a.clientName.localeCompare(b.clientName) || a.clientCode.localeCompare(b.clientCode) || a.pay.employeeCode.localeCompare(b.pay.employeeCode, undefined, { numeric: true }));
  if (onSlab.size) await joinPt(out, onSlab);
  return { slips: out, blocked };
}

/** A guard's clients in one draft month share one PT slab (payroll does the same as they are processed). */
async function joinPt(slips: MonthSlip[], onSlab: Set<MonthSlip>): Promise<void> {
  const clientsOf = new Map<string, Set<string>>();
  for (const s of slips) clientsOf.set(s.pay.candidateId, (clientsOf.get(s.pay.candidateId) ?? new Set()).add(s.unitId));
  const shared = [...onSlab].filter((s) => s.pay.candidateId && clientsOf.get(s.pay.candidateId)!.size > 1);
  if (!shared.length) return;
  const [slabs, ranges, places] = await Promise.all([
    getReference<PtSlabLike>("ptSlabs"),
    getReference<PincodeRangeLike>("pincodeRanges"),
    fetchInChunks<{ id: string; pt_state: string | null; billing_state: string | null; billing_pincode: string | null }>([...new Set(shared.map((s) => s.unitId))], (c, a, b) => supabase.from("units").select("id, pt_state, billing_state, billing_pincode" as never).in("id", c).order("id").range(a, b) as never),
  ]);
  const place = new Map(places.map((p) => [p.id, p]));
  joinDraftPt(slips, new Map(shared.map((s) => {
    const p = place.get(s.unitId);
    return [s, (gross: number) => ptForSite({ state: p?.pt_state || p?.billing_state || null, pincode: p?.pt_state ? null : p?.billing_pincode ?? null, gender: s.gender, siteGross: gross, slabs: slabs ?? [], ranges: ranges ?? [] }).amount];
  })));
}

/** The post's standard lines on an old payslip ("Payrate" columns of the wage register). */
function archiveRate(rate: Row | undefined): Partial<RegisterPayRow> {
  if (!rate) return {};
  const parts = ((rate.fixed_earning_components ?? []) as Row[]).map((c) => ({ name: text((c.earning_component as Row | null)?.display_name_in_payslip) || text((c.earning_component as Row | null)?.name), amount: num(c.amount) }));
  parts.push({ name: "Earnings Leave", amount: num(rate.el_pay) }, { name: "Casual Leave", amount: num(rate.cl_pay) }, { name: "NFH Amount", amount: num(rate.nfh_value) });
  return { rateLines: parts.filter((l) => l.amount > 0), rate: num(rate.total) || num(rate.gross) };
}

export async function loadMarks(unitId: string, start: string, end: string): Promise<AttendanceMark[]> {
  return fetchAllPages<AttendanceMark>((a, b) => supabase.from("attendance_entries").select("candidate_id, entry_date, code, ot_hours").eq("unit_id", unitId).gte("entry_date", start).lte("entry_date", end).order("id").range(a, b) as never);
}

/** Final invoices dated in the range, with their tax split by Radiant's GST registration. */
export async function loadGstInvoices(from: string, to: string): Promise<GstInvoice[]> {
  const [rows, links, arrears, branches] = await Promise.all([
    fetchAllPages<Row>((a, b) => supabase.from("final_invoices" as never).select("id, invoice_no, invoice_date, party_name, billing_state, taxable_value, tax_total, total_value").gte("invoice_date", from).lte("invoice_date", to).order("invoice_date").order("id").range(a, b) as never),
    fetchAllPages<Row>((a, b) => supabase.from("final_invoice_units" as never).select("id, final_invoice_id, unit_id, final_invoices!inner(invoice_date)").gte("final_invoices.invoice_date", from).lte("final_invoices.invoice_date", to).order("id").range(a, b) as never),
    fetchAllPages<Row>((a, b) => supabase.from("arrears_invoices" as never).select("id, invoice_no, invoice_date, unit_id, taxable, cgst, sgst, igst, total, status, units(name, billing_state)").neq("status", "cancelled").gte("invoice_date", from).lte("invoice_date", to).order("invoice_date").order("id").range(a, b) as never),
    loadGstBillingBranches(),
  ]);
  const units = new Map<string, string[]>();
  for (const l of links) units.set(text(l.final_invoice_id), [...(units.get(text(l.final_invoice_id)) ?? []), text(l.unit_id)]);
  const late: GstInvoice[] = arrears.map((r) => {
    const u = (r.units ?? {}) as Row, state = text(u.billing_state);
    return { number: text(r.invoice_no), date: text(r.invoice_date).split("-").reverse().join("-"), party: text(u.name).replace(/\s+/g, " "), state, registration: resolveGstBillingBranch(branches, state)?.stateName ?? "", taxable: num(r.taxable), cgst: num(r.cgst), sgst: num(r.sgst), igst: num(r.igst), total: num(r.total), units: [text(r.unit_id)] };
  });
  return rows.map((r): GstInvoice => {
    const branch = resolveGstBillingBranch(branches, text(r.billing_state));
    const taxable = num(r.taxable_value), tax = num(r.tax_total);
    const intra = normalizeState(branch?.stateName) === normalizeState(text(r.billing_state));
    // The invoice's own tax is kept; only its split into CGST + SGST or IGST is read from the state.
    const split = taxSplit(taxable, intra);
    const half = Math.round((tax / 2) * 100) / 100;
    const same = Math.abs(split.total - tax) < 0.02;
    return {
      number: text(r.invoice_no), date: text(r.invoice_date).split("-").reverse().join("-"), party: text(r.party_name).replace(/\s+/g, " "), state: text(r.billing_state), registration: branch?.stateName ?? "",
      taxable, cgst: intra ? (same ? split.cgst : half) : 0, sgst: intra ? (same ? split.sgst : Math.round((tax - half) * 100) / 100) : 0, igst: intra ? 0 : tax, total: num(r.total_value), units: units.get(text(r.id)) ?? [],
    };
  }).concat(late);
}

/* ------------------------------------------------------------------ history and files */

export type DownloadRow = { id: string; month: string; head: string; format: string; range_from: string | null; range_to: string | null; unit_id: string | null; clients: number; people: number; amount: number; note: string; created_by: string | null; created_at: string };
export type FileRow = { id: string; month: string; head: Head; kind: FileKind; scope: string; storage_path: string; file_name: string; pages: number; facts: FileFacts; created_by: string | null; created_at: string; removed_at: string | null; removed_by: string | null };
const table = (name: string) => supabase.from(name as never) as ReturnType<typeof supabase.from>;

export async function loadMonthRecords(ym: string): Promise<{ downloads: DownloadRow[]; files: FileRow[]; names: Map<string, string> }> {
  await supabaseSessionReady();
  const [d, f] = await Promise.all([
    table("compliance_downloads").select("*").eq("month", monthDate(ym)).order("created_at", { ascending: false }).limit(500),
    table("compliance_files").select("id, month, head, kind, scope, storage_path, file_name, pages, facts, created_by, created_at, removed_at, removed_by").eq("month", monthDate(ym)).order("created_at", { ascending: false }),
  ]);
  if (d.error) throw d.error;
  if (f.error) throw f.error;
  const downloads = (d.data ?? []) as unknown as DownloadRow[], files = (f.data ?? []) as unknown as FileRow[];
  const users = [...new Set([...downloads.map((x) => x.created_by), ...files.flatMap((x) => [x.created_by, x.removed_by])].filter((x): x is string => !!x))];
  return { downloads, files, names: await loadUserNames(users) };
}
async function loadUserNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data } = await supabase.rpc("compliance_user_names" as never, { _ids: ids } as never);
  return new Map(((data ?? []) as unknown as { id: string; name: string }[]).map((r) => [r.id, r.name]));
}

export async function recordDownload(row: { ym: string; head: Head | "client"; format: "xlsx" | "pdf" | "zip"; from?: string; to?: string; unitId?: string; clients: number; people: number; amount: number; note?: string }) {
  const { error } = await table("compliance_downloads").insert({ month: monthDate(row.ym), head: row.head, format: row.format, range_from: row.from ?? null, range_to: row.to ?? null, unit_id: row.unitId ?? null, clients: row.clients, people: row.people, amount: Math.round(row.amount * 100) / 100, note: row.note ?? "" } as never);
  if (error) throw error;
}

/** Text of a PDF page by page; pictures and scans give no items. */
export async function readPdfText(bytes: Uint8Array, onPage?: (n: number, of: number) => void, limit = Infinity): Promise<{ pages: PageText[]; count: number }> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  const doc = await pdfjs.getDocument({ data: bytes.slice(), ...PDFJS_ASSETS }).promise;
  const pages: PageText[] = [];
  const count = doc.numPages;
  for (let n = 1; n <= Math.min(count, limit); n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    pages.push({ page: n, rotate: page.rotate, items: content.items.flatMap((i) => ("str" in i && i.str.trim() ? [{ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width }] : [])) });
    page.cleanup();
    if (n % 10 === 0 || n === count) onPage?.(n, count);
  }
  await doc.destroy();
  return { pages, count };
}

export type ReadyFile = { file: File; bytes: Uint8Array; facts: FileFacts; count: number; first: string };
export async function inspectFile(file: File): Promise<ReadyFile> {
  if (file.size > 50 * 1024 * 1024) throw new Error("This file is larger than 50 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) return { file, bytes, facts: readFileFacts(""), count: 1, first: "" };
  const { pages, count } = await readPdfText(bytes, undefined, 2);
  const first = pages.map(readingText).join(" ");
  return { file, bytes, facts: readFileFacts(first), count, first };
}

/** Stores a checked file; a PF / ESIC return is read page by page so each client's guards are found later. */
export async function saveComplianceFile(ym: string, head: Head, kind: FileKind, scope: string, ready: ReadyFile, replaces: string[], onPage?: (n: number, of: number) => void): Promise<number> {
  let index: MemberLine[] | null = null;
  if (kind === "pf_ecr" || kind === "esic_ecr") {
    const { PDFDocument } = await import("pdf-lib");
    try {
      await PDFDocument.load(ready.bytes);
    } catch {
      throw new Error("This PDF is locked, so its pages cannot be separated. Open it, choose Print › Save as PDF, and upload that copy.");
    }
    index = memberLines(kind, (await readPdfText(ready.bytes, onPage)).pages);
    if (!index.length) throw new Error("No guards could be read from this file. Upload the PDF exactly as downloaded from the government site.");
  }
  const type = ready.file.type || "application/pdf";
  const path = `${ym}/${head}/${crypto.randomUUID()}-${safeFileName(ready.file.name).replace(/[^\w.() -]+/g, "_")}`;
  const up = await supabase.storage.from(COMPLIANCE_BUCKET).upload(path, ready.bytes, { contentType: type });
  if (up.error) throw up.error;
  const facts = index ? { ...ready.facts, members: new Set(index.map((l) => l[0])).size } : ready.facts;
  const { error } = await table("compliance_files").insert({ month: monthDate(ym), head, kind, scope, storage_path: path, file_name: ready.file.name, pages: ready.count, facts, page_index: index } as never);
  if (error) throw error;
  // The old copy leaves the list only after the new one is safely stored.
  for (const id of replaces) await removeComplianceFile(id);
  return facts.members ?? 0;
}
export async function removeComplianceFile(id: string) {
  const { error } = await table("compliance_files").update({ removed_at: new Date().toISOString() } as never).eq("id", id);
  if (error) throw error;
}
export async function setFileScope(id: string, scope: string) {
  const { error } = await table("compliance_files").update({ scope } as never).eq("id", id);
  if (error) throw error;
}
export async function loadPageIndex(fileId: string): Promise<MemberLine[]> {
  const { data, error } = await table("compliance_files").select("page_index").eq("id", fileId).single();
  if (error) throw error;
  return ((data as unknown as { page_index: MemberLine[] | null }).page_index ?? []);
}
export async function downloadStored(path: string): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from(COMPLIANCE_BUCKET).download(path);
  if (error) throw error;
  return new Uint8Array(await data.arrayBuffer());
}
export async function signedFileUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(COMPLIANCE_BUCKET).createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}

export async function loadClientDocs(): Promise<Map<string, string[]>> {
  const rows = await fetchAllPages<{ unit_id: string; docs: string[] }>((a, b) => table("compliance_client_docs").select("unit_id, docs").order("unit_id").range(a, b) as never);
  return new Map(rows.map((r) => [r.unit_id, r.docs]));
}
export async function saveClientDocs(unitId: string, docs: string[]) {
  const { error } = await table("compliance_client_docs").upsert({ unit_id: unitId, docs } as never, { onConflict: "unit_id" });
  if (error) throw error;
}
