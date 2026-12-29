/** One client's compliance file for a month: a ZIP of the ticked documents (owner 29-Dec). */
import type { QueryClient } from "@tanstack/react-query";
import { buildPayLayoutData, payLayoutWorkbook, type PayLayoutData } from "@/lib/pay-layouts";
import { mergePayRows } from "@/lib/site-registers";
import { loadPayLayoutContext } from "@/components/statutory/PayLayoutSheets";
import { clientReturn, imageToPdf, payslipsPdf, wageRegisterPdf } from "@/lib/compliance-pack-docs";
import { downloadStored, loadMarks, loadMonthSlips, loadPageIndex, type ComplianceClient, type FileRow } from "@/lib/compliance-pack-load";
import { esicChallans, filesForState, KIND_LABEL, monthTitle, type ClientDoc, type FileKind, type MemberLine, type MonthSlip } from "@/lib/compliance-pack";
import { safeFileName, zipStore, type ZipEntry } from "@/lib/zip-store";

export type ClientPack = { zip: Uint8Array<ArrayBuffer>; name: string; files: { name: string; bytes: Uint8Array }[]; /** Ticked but not in the file, and why. */ missing: string[]; people: number; draft: boolean };

/** Whole returns are kept in memory while the page is open, so the next client's file does not download them again. */
const stored = new Map<string, Promise<Uint8Array>>();
const indexes = new Map<string, Promise<MemberLine[]>>();
const cached = <T,>(m: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => {
  let p = m.get(key);
  if (!p) { p = load(); m.set(key, p); p.catch(() => m.delete(key)); }
  return p;
};
export function clearPackCache() { stored.clear(); indexes.clear(); }

export async function payLayoutOf(client: ComplianceClient, slips: MonthSlip[], showHidden: boolean): Promise<PayLayoutData> {
  const rows = mergePayRows(slips.map((s) => s.pay));
  const start = slips[0].start, end = slips[0].end;
  const [{ site, people }, marks] = await Promise.all([loadPayLayoutContext(client.id, start, end, rows.map((r) => r.candidateId), showHidden), loadMarks(client.id, start, end)]);
  // An old payslip carries the UAN / ESIC number it was paid with; use it when the employee record has none.
  if (showHidden) for (const s of slips) { const p = people.get(s.pay.candidateId); if (p) { p.uan ||= s.uan; p.esi ||= s.ip; } }
  return buildPayLayoutData({ site: { ...site, approvedDate: "", approvalInfo: "" }, start, end, rows, people, marks });
}

export async function buildClientPack(args: { qc: QueryClient; ym: string; client: ComplianceClient; clients: ComplianceClient[]; docs: ClientDoc[]; files: FileRow[]; showHidden: boolean; onStep?: (label: string) => void }): Promise<ClientPack> {
  const { client, docs, ym, onStep } = args;
  const files = args.files.filter((f) => !f.removed_at);
  const missing: string[] = [];
  const parts: { label: string; bytes: Uint8Array; ext: string }[] = [];
  const bytesOf = (f: FileRow) => cached(stored, f.storage_path, () => downloadStored(f.storage_path));
  const month = monthTitle(ym);

  onStep?.("Reading the guards of this client");
  const { slips, blocked } = await loadMonthSlips(args.qc, ym, args.clients, [client.id]);
  const draft = slips.some((s) => s.source === "draft");

  const whole = async (list: FileRow[], kinds: FileKind[], none: (k: FileKind) => string) => {
    for (const kind of kinds) {
      const found = list.filter((f) => f.kind === kind);
      if (!found.length) missing.push(none(kind));
      for (const f of found) {
        const image = /\.(png|jpe?g)$/i.exec(f.file_name);
        const raw = await bytesOf(f);
        parts.push({ label: KIND_LABEL[kind] + (found.length > 1 && f.scope ? ` ${f.scope}` : ""), ext: "pdf", bytes: image ? await imageToPdf(raw, /png/i.test(image[1])) : raw });
      }
    }
  };
  const notUploaded = (k: FileKind) => `${KIND_LABEL[k]}: not uploaded for ${month}`;

  /** The client's pages of every return its guards are on. Returns the branch codes of those returns. */
  const cutReturns = async (kind: "pf_ecr" | "esic_ecr") => {
    const returns = files.filter((f) => f.kind === kind);
    const codes: string[] = [];
    if (!returns.length) { missing.push(notUploaded(kind)); return codes; }
    const payable = slips.filter((s) => s.pay.deductions.some((d) => (kind === "pf_ecr" ? /\be?pf\b|provident/i : /\besic?\b/i).test(d.name) && d.amount > 0));
    const numberOf = (s: MonthSlip) => (kind === "pf_ecr" ? s.uan : s.ip);
    const ids = new Set(payable.map(numberOf).filter(Boolean));
    const found = new Set<string>();
    for (const f of returns) {
      const lines = await cached(indexes, f.id, () => loadPageIndex(f.id));
      if (!lines.some((l) => ids.has(l[0]))) continue;
      onStep?.(`Finding this client's guards on the ${KIND_LABEL[kind]}`);
      const r = await clientReturn(await bytesOf(f), lines, ids);
      r.cut.found.forEach((x) => found.add(x));
      codes.push(f.scope);
      parts.push({ label: KIND_LABEL[kind] + (f.scope && returns.length > 1 ? ` ${f.scope}` : ""), bytes: r.bytes, ext: "pdf" });
    }
    const lost = [...new Set(payable.filter((s) => !found.has(numberOf(s))).map((s) => `${s.pay.name} (${s.pay.employeeCode}${numberOf(s) ? "" : kind === "pf_ecr" ? ", no UAN" : ", no ESIC number"})`))];
    if (!payable.length) missing.push(`${KIND_LABEL[kind]}: no guard of this client has ${kind === "pf_ecr" ? "PF" : "ESIC"} this month`);
    else if (lost.length) missing.push(`${KIND_LABEL[kind]}: ${lost.length} of ${payable.length} guards not found on it: ${lost.slice(0, 6).join(", ")}${lost.length > 6 ? ` and ${lost.length - 6} more` : ""}`);
    return codes;
  };

  if (docs.includes("pf")) {
    await whole(files, ["pf_challan", "pf_trrn"], notUploaded);
    await cutReturns("pf_ecr");
  }
  if (docs.includes("esic")) {
    const at = parts.length;
    const codes = await cutReturns("esic_ecr");
    const returns = parts.splice(at);
    await whole(esicChallans(files, codes.filter(Boolean), client.esicCode), ["esic_challan"], (k) => `${notUploaded(k)}${client.esicCode && !codes.length ? ` (branch ${client.esicCode})` : codes.length ? ` (branch ${codes.join(", ")})` : ""}`);
    parts.push(...returns);
  }
  const forState = (k: FileKind) => `${notUploaded(k)}${client.state ? ` (${client.state})` : ""}`;
  if (docs.includes("pt")) await whole(filesForState(files, ["pt_challan", "pt_return"], client.state), ["pt_challan", "pt_return"], forState);
  if (docs.includes("gst")) {
    // Radiant files GST only where it is registered; other states are filed from the default registration.
    const { loadGstBillingBranches, resolveGstBillingBranch } = await import("@/lib/gst-billing");
    const own = resolveGstBillingBranch(await cached(gst, "b", loadGstBillingBranches), client.state)?.stateName || client.state;
    await whole(filesForState(files, ["gst_return", "gst_challan"], own), ["gst_return", "gst_challan"], (k) => `${notUploaded(k)}${own ? ` (${own})` : ""}`);
  }
  if (docs.includes("payslips") || docs.includes("wage_register")) {
    if (!slips.length) missing.push(`Payslips and wage register: ${blocked[0]?.reason ?? `no payroll for ${month}`}`);
    else {
      onStep?.("Making payslips and the wage register");
      const data = await payLayoutOf(client, slips, args.showHidden);
      const mark = draft ? " DRAFT" : "";
      if (docs.includes("payslips")) parts.push({ label: `Payslips${mark}`, bytes: await payslipsPdf(data, draft), ext: "pdf" });
      if (docs.includes("wage_register")) {
        const XLSX = await import("xlsx-js-style");
        parts.push({ label: `Wage Register${mark}`, bytes: new Uint8Array(XLSX.write(payLayoutWorkbook(XLSX, "wageXlsx", data), { bookType: "xlsx", type: "array" }) as ArrayBuffer), ext: "xlsx" });
        parts.push({ label: `Wage Register${mark}`, bytes: await wageRegisterPdf(data, draft), ext: "pdf" });
      }
    }
  }

  const base = safeFileName(`${client.name} - ${month}`);
  let n = 0, last = "";
  const out = parts.map((p) => { if (p.label !== last) n++; last = p.label; return { name: `${n}. ${safeFileName(`${p.label} - ${month}`)}.${p.ext}`, bytes: p.bytes }; });
  const entries: ZipEntry[] = out.map((f) => ({ path: `${base}/${f.name}`, bytes: f.bytes }));
  return { zip: zipStore(entries), name: `${base}.zip`, files: out, missing, people: new Set(slips.map((s) => s.pay.candidateId)).size, draft };
}
const gst = new Map<string, Promise<import("@/lib/gst-billing").GstBillingBranch[]>>();
