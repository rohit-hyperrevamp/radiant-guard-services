/** One client's compliance file for a month: a ZIP of the ticked documents (owner 29-Dec). */
import { buildPayLayoutData, payLayoutWorkbook, type PayLayoutData } from "@/lib/pay-layouts";
import { mergePayRows } from "@/lib/site-registers";
import { loadPayLayoutContext } from "@/components/statutory/PayLayoutSheets";
import { clientReturn, imageToPdf, payslipsPdf } from "@/lib/compliance-pack-docs";
import { applyEdits, buildRegister, figuresOf, NEEDS_NO_PAYROLL, REGISTER_DOCS, type Register, type RegisterDoc, type RegisterInput } from "@/lib/compliance-registers";
import { registerPdf, registerXlsx, type Stamp } from "@/lib/compliance-register-files";
import { downloadStored, loadLeaveYear, loadMarks, loadMonthSlips, loadPageIndex, loadRegisterEdits, loadRegisterPeople, loadStamp, loadStrength, type ClientEdits, type ComplianceClient, type FileRow, type StatusRow } from "@/lib/compliance-pack-load";
import { CLIENT_DOCS, esicChallans, filesForState, KIND_LABEL, monthTitle, PAPER_LABEL, type ClientDoc, type FileKind, type MemberLine, type MonthSlip } from "@/lib/compliance-pack";
import { safeFileName, zipStore, type ZipEntry } from "@/lib/zip-store";

export type ClientPack = { zip: Uint8Array<ArrayBuffer>; name: string; files: { name: string; doc: ClientDoc; bytes: Uint8Array }[]; /** Ticked but not in the file, and why. */ missing: string[]; people: number; stamped: boolean };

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
  const start = slips[0]?.start ?? client.start, end = slips[0]?.end ?? client.end;
  const [{ site, people }, marks] = await Promise.all([loadPayLayoutContext(client.id, start, end, rows.map((r) => r.candidateId), showHidden), slips.length ? loadMarks(client.id, start, end) : []]);
  // An old payslip carries the UAN / ESIC number it was paid with; use it when the employee record has none.
  if (showHidden) for (const s of slips) { const p = people.get(s.pay.candidateId); if (p) { p.uan ||= s.uan; p.esi ||= s.ip; } }
  return buildPayLayoutData({ site: { ...site, approvedDate: "", approvalInfo: "" }, start, end, rows, people, marks });
}

export type ClientData = { slips: MonthSlip[]; reason: string; input: RegisterInput; edits: ClientEdits; figures: string };
/** Everything one client's registers are made from. Leave history and contract strength are read only when needed. */
export async function loadClientData(ym: string, client: ComplianceClient, clients: ComplianceClient[], docs: ClientDoc[], showHidden: boolean): Promise<ClientData> {
  const slips = await loadMonthSlips(ym, clients, [client.id]);
  const ids = [...new Set(slips.map((s) => s.pay.candidateId))];
  const [data, people, edits, leave, strength] = await Promise.all([
    payLayoutOf(client, slips, showHidden),
    docs.includes("workmen") ? loadRegisterPeople(ids) : new Map(),
    loadRegisterEdits(client.id, ym),
    docs.includes("leave") ? loadLeaveYear(client, slips) : undefined,
    docs.includes("absenteeism") ? loadStrength(client) : undefined,
  ]);
  return { slips, reason: slips.length ? "" : `payroll of ${monthTitle(ym)} is not approved yet`, input: { data, state: client.state, people, leave, strength }, edits, figures: figuresOf(data) };
}
export const isRegister = (doc: ClientDoc): doc is RegisterDoc => (REGISTER_DOCS as ClientDoc[]).includes(doc);
/** The registers of one document with the team's edits on them. */
export function registersOf(doc: RegisterDoc, d: ClientData): Register[] {
  return buildRegister(doc, d.input).map((r) => applyEdits(r, d.edits.own.get(doc) ?? {}, d.edits.carried.get(doc)));
}
/** Guards paid for duties whose day-by-day attendance is not in Radiant: their muster line would be empty. */
export const noMarks = (d: PayLayoutData) => d.rows.filter((r) => r.duties + r.otDays + r.relieverDays > 0 && !r.codes.some(Boolean) && !r.ed.some(Boolean));
/** Checked, with the same figures as today, only then the stamp goes on. */
export const stampAllowed = (status: StatusRow | undefined, d: Pick<ClientData, "figures">) => !!status?.checked_at && status.checked_figures === d.figures;

export async function buildClientPack(args: { ym: string; client: ComplianceClient; clients: ComplianceClient[]; docs: ClientDoc[]; files: FileRow[]; status?: StatusRow; showHidden: boolean; onStep?: (label: string) => void }): Promise<ClientPack> {
  const { client, docs, ym, onStep } = args;
  const files = args.files.filter((f) => !f.removed_at);
  const missing: string[] = [];
  const parts: { doc: ClientDoc; label: string; bytes: Uint8Array; ext: string }[] = [];
  let doing: ClientDoc = "pf";
  const bytesOf = (f: FileRow) => cached(stored, f.storage_path, () => downloadStored(f.storage_path));
  const month = monthTitle(ym);

  onStep?.("Reading the guards of this client");
  const own = await loadClientData(ym, client, args.clients, docs, args.showHidden);
  const { slips } = own;

  const seal = args.status?.checked_at ? await loadStamp() : null;
  const stamp: Stamp = seal ? { png: await cached(stored, seal.path, () => downloadStored(seal.path)), date: new Date(args.status!.checked_at!).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" }).replace(/\//g, "-") } : null;

  const whole = async (list: FileRow[], kinds: FileKind[], none: (k: FileKind) => string) => {
    for (const kind of kinds) {
      const found = list.filter((f) => f.kind === kind);
      if (!found.length) missing.push(none(kind));
      for (const f of found) {
        const image = /\.(png|jpe?g)$/i.exec(f.file_name);
        const raw = await bytesOf(f);
        parts.push({ doc: doing, label: KIND_LABEL[kind] + (found.length > 1 && f.scope ? ` ${f.scope}` : ""), ext: "pdf", bytes: image ? await imageToPdf(raw, /png/i.test(image[1])) : raw });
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
      parts.push({ doc: doing, label: KIND_LABEL[kind] + (f.scope && returns.length > 1 ? ` ${f.scope}` : ""), bytes: r.bytes, ext: "pdf" });
    }
    const lost = [...new Set(payable.filter((s) => !found.has(numberOf(s))).map((s) => `${s.pay.name} (${s.pay.employeeCode}${numberOf(s) ? "" : kind === "pf_ecr" ? ", no UAN" : ", no ESIC number"})`))];
    if (!payable.length) missing.push(`${KIND_LABEL[kind]}: no guard of this client has ${kind === "pf_ecr" ? "PF" : "ESIC"} this month`);
    else if (lost.length) missing.push(`${KIND_LABEL[kind]}: ${lost.length} of ${payable.length} guards not found on it: ${lost.slice(0, 6).join(", ")}${lost.length > 6 ? ` and ${lost.length - 6} more` : ""}`);
    return codes;
  };

  for (const doc of CLIENT_DOCS.map((d) => d.key).filter((k) => docs.includes(k))) {
  doing = doc;
  if (doc === "pf") {
    await whole(files, ["pf_challan", "pf_trrn"], notUploaded);
    await cutReturns("pf_ecr");
  }
  if (doc === "esic") {
    const at = parts.length;
    const codes = await cutReturns("esic_ecr");
    const returns = parts.splice(at);
    await whole(esicChallans(files, codes.filter(Boolean), client.esicCode), ["esic_challan"], (k) => `${notUploaded(k)}${client.esicCode && !codes.length ? ` (branch ${client.esicCode})` : codes.length ? ` (branch ${codes.join(", ")})` : ""}`);
    parts.push(...returns);
  }
  const forState = (k: FileKind) => `${notUploaded(k)}${client.state ? ` (${client.state})` : ""}`;
  if (doc === "pt") await whole(filesForState(files, ["pt_challan", "pt_return"], client.state), ["pt_challan", "pt_return"], forState);
  if (doc === "gst") {
    // Radiant files GST only where it is registered; other states are filed from the default registration.
    const { loadGstBillingBranches, resolveGstBillingBranch } = await import("@/lib/gst-billing");
    const own = resolveGstBillingBranch(await cached(gst, "b", loadGstBillingBranches), client.state)?.stateName || client.state;
    await whole(filesForState(files, ["gst_return", "gst_challan"], own), ["gst_return", "gst_challan"], (k) => `${notUploaded(k)}${own ? ` (${own})` : ""}`);
  }
  const label = CLIENT_DOCS.find((d) => d.key === doc)!.label, paper = CLIENT_DOCS.find((d) => d.key === doc)!.paper;
  if (paper) {
    const found = files.filter((f) => f.unit_id === client.id && (f.kind as string) === paper).reverse();
    if (!found.length) missing.push(`${PAPER_LABEL[paper]}: not uploaded for ${month}`);
    for (const f of found) {
      const image = /\.(png|jpe?g)$/i.exec(f.file_name), raw = await bytesOf(f);
      parts.push({ doc, label: PAPER_LABEL[paper], ext: "pdf", bytes: image ? await imageToPdf(raw, /png/i.test(image[1])) : raw });
    }
  }
  if (doc === "payslips") {
    if (!slips.length) missing.push(`${label}: ${own.reason}`);
    else { onStep?.("Making the payslips"); parts.push({ doc, label, bytes: await payslipsPdf(own.input.data), ext: "pdf" }); }
  }
  if (isRegister(doc)) {
    if (!slips.length && !NEEDS_NO_PAYROLL.includes(doc)) { missing.push(`${label}: ${own.reason}`); continue; }
    const bare = doc === "muster_roll" || doc === "muster_wage" ? noMarks(own.input.data) : [];
    if (bare.length && bare.length === own.input.data.rows.length) { missing.push(`${label}: the attendance of this month is not in Radiant`); continue; }
    if (bare.length) missing.push(`${label}: no day-by-day attendance in Radiant for ${bare.slice(0, 5).map((r) => `${r.name} (${r.code})`).join(", ")}${bare.length > 5 ? ` and ${bare.length - 5} more` : ""}`);
    onStep?.(`Making the ${label}`);
    const regs = registersOf(doc, own);
    const needsPay = !NEEDS_NO_PAYROLL.includes(doc);
    if (doc === "muster_roll" || doc === "muster_wage") parts.push({ doc, label, bytes: await registerXlsx(regs), ext: "xlsx" });
    if (doc === "wage_register") {
      const XLSX = await import("xlsx-js-style");
      parts.push({ doc, label, bytes: new Uint8Array(XLSX.write(payLayoutWorkbook(XLSX, "wageXlsx", own.input.data), { bookType: "xlsx", type: "array" }) as ArrayBuffer), ext: "xlsx" });
    }
    parts.push({ doc, label, bytes: await registerPdf(regs, { stamp: !needsPay || stampAllowed(args.status, own) ? stamp : null }), ext: "pdf" });
  }
  }

  const base = safeFileName(`${client.name} - ${month}`);
  let n = 0, last = "";
  const out = parts.map((p) => { if (p.label !== last) n++; last = p.label; return { doc: p.doc, name: `${String(n).padStart(2, "0")}. ${safeFileName(`${p.label} - ${month}`)}.${p.ext}`, bytes: p.bytes }; });
  const entries: ZipEntry[] = out.map((f) => ({ path: `${base}/${f.name}`, bytes: f.bytes }));
  return { zip: zipStore(entries), name: `${base}.zip`, files: out, missing, people: new Set(slips.map((s) => s.pay.candidateId)).size, stamped: !!stamp };
}
const gst = new Map<string, Promise<import("@/lib/gst-billing").GstBillingBranch[]>>();
