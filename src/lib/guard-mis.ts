/**
 * The client's guard-wise MIS workbook (owner 23/24-Dec), laid out exactly like L&T Finance's own MIS file:
 * same columns, fonts, colours, widths, number formats and total rows, plus their Summary sheet.
 * Every amount comes from the invoice engine; only GST and totals are Excel formulas over those amounts.
 */
import type { CellObject, WorkBook } from "xlsx-js-style";

const r2 = (n: number) => Math.round(n * 100) / 100;
const isAdditional = (bundleName: string) => /additional/i.test(bundleName);

/** One guard's billed line on a site's invoice part (dashboard-finance `mis`), with the site's own fields. */
export type GuardMisInput = {
  /** "main" = the site card's invoice, "ot" = the separate OT invoice. */
  kind: "main" | "ot";
  bundleName: string;
  /** The card's state, as printed in the Summary. */
  bundleState: string;
  invoiceNo: string;
  /** ISO date, blank while the invoice is a draft. */
  invoiceDate: string;
  periodStart: string;
  periodEnd: string;
  intraState: boolean;
  sites: {
    unitId: string; name: string; state: string; sapCode: string; zone: string; gstOption: string | null | undefined;
    extraCharges: { description: string; amount: number }[];
    guards: { candidateId: string; employeeCode: string; name: string; joiningDate: string | null; isRegular: boolean; designation: string; shiftHours: number; contracted: number; perDay: number; billingDays: number | null; workingDays: number; edDays: number; edAmount: number; duties: number; amount: number;
      /** OT rate per clock hour, as the OT invoice bills it. */
      otHourly: number;
      /** Worked here but has nothing on this invoice (all his duties are OT): listed with 0 days, as the client does. */
      zeroLine?: boolean }[];
  }[];
};

export type GuardMisLine = {
  unitId: string; candidateId: string; empCode: string; regular: boolean; name: string; doj: string; designation: string;
  branch: string; state: string; sapCode: string; zone: string; monthDays: number | null; billingRate: number; perDay: number; otHourly: number;
  workingDays: number; edDays: number; edAmount: number; amount: number;
  otInvoiceNo: string; otInvoiceDate: string; otDuties: number; otAmount: number; gstFree: boolean;
};
export type GuardMisSection = { bundleName: string; bundleState: string; kind: "main" | "ot"; invoiceNo: string; invoiceDate: string; intraState: boolean; lines: GuardMisLine[] };

/**
 * The client MIS, one line per guard per branch (owner 23-Dec, L&T's own sheet): regular duties on the site
 * card's invoice, and the duties of the separate OT invoice on the same guard's line when that card is chosen.
 * A guard with two different rates at one branch keeps a line per rate. Amounts are the invoice engine's.
 */
export function guardMisSections(inputs: GuardMisInput[], client = ""): GuardMisSection[] {
  const r4 = (n: number) => Math.round(n * 10000) / 10000;
  const sections: GuardMisSection[] = [];
  const sectionOfUnit = new Map<string, GuardMisSection>();
  for (const g of [...inputs].sort((a, b) => Number(a.kind === "ot") - Number(b.kind === "ot"))) {
    const own: GuardMisSection = { bundleName: g.bundleName, bundleState: g.bundleState, kind: g.kind, invoiceNo: g.kind === "ot" ? "" : g.invoiceNo, invoiceDate: g.kind === "ot" ? "" : g.invoiceDate, intraState: g.intraState, lines: [] };
    for (const site of g.sites) {
      const target = g.kind === "ot" ? sectionOfUnit.get(site.unitId) ?? own : own;
      if (g.kind === "main") sectionOfUnit.set(site.unitId, own);
      const blank = (): GuardMisLine => ({
        unitId: site.unitId, candidateId: "", empCode: "", regular: false, name: "", doj: "", designation: "", branch: site.name, state: site.state, sapCode: site.sapCode, zone: site.zone,
        monthDays: null, billingRate: 0, perDay: 0, otHourly: 0, workingDays: 0, edDays: 0, edAmount: 0, amount: 0, otInvoiceNo: "", otInvoiceDate: "", otDuties: 0, otAmount: 0, gstFree: site.gstOption === "none",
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
        if (!(p.duties > 0) && !(p.amount > 0) && !p.zeroLine) continue;
        const designation = `${p.designation} @ (${String(p.shiftHours).padStart(2, "0")})`;
        let l = target.lines.find((x) => x.unitId === site.unitId && x.candidateId === p.candidateId && x.designation === designation && Math.abs(x.perDay - p.perDay) < 0.005);
        if (!l) {
          l = { ...blank(), candidateId: p.candidateId, empCode: p.employeeCode, name: p.name, doj: (p.joiningDate ?? "").slice(0, 10), designation, monthDays: p.billingDays, billingRate: r2(p.contracted), perDay: r2(p.perDay), otHourly: p.otHourly };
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
    s.lines.sort((a, b) => misBranchName(a.branch, client).localeCompare(misBranchName(b.branch, client)) || a.unitId.localeCompare(b.unitId) || Number(!a.candidateId) - Number(!b.candidateId) || Number(b.regular) - Number(a.regular) || b.workingDays - a.workingDays || a.name.localeCompare(b.name));
  }
  // State by state in the cards' own order; in a state the regular (PO) invoices together, then the additional ones, a stand-alone OT card last.
  const states = [...new Set(inputs.map((g) => g.bundleState))];
  const rank = (s: GuardMisSection) => (s.kind === "ot" ? 2 : isAdditional(s.bundleName) ? 1 : 0);
  return sections.sort((a, b) => states.indexOf(a.bundleState) - states.indexOf(b.bundleState) || rank(a) - rank(b) || a.bundleName.localeCompare(b.bundleName));
}

/**
 * Branch name as the client writes it: without the client's own name in front and the SAP code behind
 * ("ABC FINANCE LTD-RIVER PARK GL-(X001)" for client "ABC Finance" → "River Park GL"); the SAP code has its own column.
 */
export function misBranchName(name: string, client: string): string {
  let s = name.trim().replace(/\s*-?\s*\([^()]*\)\s*$/, "").trim();
  const c = client.trim();
  if (c && s.toLowerCase().startsWith(c.toLowerCase())) {
    const rest = s.slice(c.length).replace(/^(\s*(holdings?|limited|ltdv?|pvt|private)\b\.?)*[\s,–-]*/i, "").trim();
    if (rest) s = rest;
  }
  s = s.replace(/\s+/g, " ");
  if (s !== s.toUpperCase()) return s;
  // All-capitals names: ordinary words in title case; short codes (GL, CA, HTBP) stay as they are.
  return s.replace(/[A-Z]+/g, (w) => (w.length <= 2 || !/[AEIOUY]/.test(w) ? w : w[0] + w.slice(1).toLowerCase()));
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "21 Nov To 20 Dec 2026" */
export function misPeriodLabel(start: string, end: string): string {
  const [ys, ms, ds] = start.split("-").map(Number); const [ye, me, de] = end.split("-").map(Number);
  return `${ds} ${MON[ms - 1]}${ys !== ye ? ` ${ys}` : ""} To ${de} ${MON[me - 1]} ${ye}`;
}

const ACC = '_ * #,##0.00_ ;_ * \\-#,##0.00_ ;_ * "-"??_ ;_ @_ ';
const DATE = "dd/mm/yyyy";
const LIGHT = "D9F2D0", YELLOW = "FFFF00", GREEN = "92D050", ORANGE = "E97132";
type Col = { key: string; head: string; w: number; z?: string; center?: boolean; headCenter?: boolean; headFill?: string; fill?: string; total?: boolean };
const COLS: Col[] = [
  { key: "sno", head: "S.NO", w: 10.3, center: true },
  { key: "inv", head: "Invoice No", w: 19.5 },
  { key: "invDate", head: "Invoice Date", w: 12.6, z: DATE },
  { key: "otInv", head: "OT                         Invoice No", w: 18.3 },
  { key: "otInvDate", head: "OT                Invoice Date", w: 12.6, z: DATE },
  { key: "emp", head: "Emp Code", w: 10.1, headFill: "E2EFDA" },
  { key: "reg", head: "Regular/ Reliever Guard", w: 18.7, headFill: "7CEB99" },
  { key: "name", head: "Employee Name", w: 30.7, headFill: "E2EFDA" },
  { key: "doj", head: "DOJ", w: 11.6, z: DATE, headFill: "E2EFDA" },
  { key: "entity", head: "Entity", w: 7.9, headFill: "E2EFDA" },
  { key: "desig", head: "Designation", w: 22, headFill: "E2EFDA" },
  { key: "branch", head: "Location/Branch Name", w: 55.5, headFill: "E2EFDA", fill: YELLOW },
  { key: "state", head: "State", w: 12.4 },
  { key: "sap", head: "Branch SAP Code", w: 7.5 },
  { key: "zone", head: "Zone", w: 7.3 },
  { key: "monthDays", head: "Month\nDays", w: 7, center: true },
  { key: "rate", head: "Billing \nRate", w: 10.4, z: "#,##0.00" },
  { key: "perDay", head: "Per day Rate", w: 8.8, z: "#,##0.00" },
  { key: "otRate", head: "OT Rate", w: 8.4, z: "0.00" },
  { key: "days", head: "Working days", w: 13.8, z: ACC, center: true, headCenter: true, fill: GREEN, total: true },
  { key: "edDays", head: "Extra Duty in this invoice (days)", w: 12.9, z: ACC, center: true, headCenter: true, total: true },
  { key: "edAmt", head: "Extra Duty in this invoice (amount)", w: 13.9, z: ACC, total: true },
  { key: "ot", head: "OT & Night Duties", w: 12.9, z: ACC, center: true, headCenter: true, total: true },
  { key: "otAmt", head: "OT & Night Amount", w: 13.9, z: ACC, total: true },
  { key: "otGst", head: "OT & Night Amount With GST", w: 13.9, z: ACC, total: true },
  { key: "amt", head: "Total     Billing Amt", w: 15.6, z: ACC, headFill: YELLOW, total: true },
  { key: "cgst", head: "CGST\n@9%", w: 11.6, z: ACC },
  { key: "sgst", head: "SGST\n@9%", w: 11.6, z: ACC },
  { key: "igst", head: "IGST\n@18%", w: 11.6, z: ACC },
  { key: "grand", head: "Grand\nTotal", w: 14.6, z: ACC, total: true },
];

type Val = { v: string | number; f?: string };
const serial = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000) + 25569;
const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const thin = { style: "thin", color: { rgb: "000000" } };
const BOX = { left: thin, right: thin, top: thin, bottom: thin };

export function guardMisWorkbook(XLSX: typeof import("xlsx-js-style"), args: { client: string; entity: string; inputs: GuardMisInput[] }): WorkBook {
  const { client, entity, inputs } = args;
  const sections = guardMisSections(inputs, client);
  // Extra Duty billed inside the main invoice (no separate OT invoice) needs its own columns; otherwise the sheet is the client's 28 columns.
  const withEd = sections.some((s) => s.lines.some((l) => l.edDays > 0));
  const cols = COLS.filter((c) => withEd || !c.key.startsWith("ed"));
  const L = Object.fromEntries(cols.map((c, i) => [c.key, colName(i)])) as Record<string, string>;
  const label = misPeriodLabel(inputs[0].periodStart, inputs[0].periodEnd);

  const ws: Record<string, CellObject | unknown> = {};
  const rowsInfo: { hpt: number }[] = [{ hpt: 65.25 }];
  const put = (r: number, c: Col, i: number, val: Val | undefined, kind: "head" | "line" | "total" | "blank") => {
    const total = kind === "total" && i >= cols.findIndex((x) => x.key === "days");
    const fill = kind === "head" ? c.headFill ?? LIGHT : total ? ORANGE : kind === "line" ? c.fill : undefined;
    const cell: CellObject = val && val.v !== "" ? { t: typeof val.v === "number" ? "n" : "s", v: val.v } : { t: "s", v: "" };
    if (val?.f) cell.f = val.f;
    if (c.z && cell.t === "n") cell.z = c.z;
    cell.s = {
      font: { name: "Cambria", sz: 11, bold: kind === "head" || total },
      alignment: { horizontal: (kind === "head" ? c.headCenter : c.center || (total && c.total && c.key !== "grand")) ? "center" : "left", vertical: "center", wrapText: kind === "head" },
      border: BOX, ...(fill ? { fill: { patternType: "solid", fgColor: { rgb: fill } } } : {}),
    };
    ws[`${colName(i)}${r}`] = cell;
  };
  cols.forEach((c, i) => put(1, c, i, { v: c.head }, "head"));

  let r = 1;
  const grandCell = new Map<GuardMisSection, { ref: string; v: number }>();
  sections.forEach((s, n) => {
    const first = r + 1;
    const sum: Record<string, number> = {};
    s.lines.forEach((l, k) => {
      r += 1;
      const cg = l.gstFree || !s.intraState ? 0 : 0.09, ig = l.gstFree || s.intraState ? 0 : 0.18;
      const half = l.amount * cg, igst = l.amount * ig;
      const v: Record<string, Val> = {
        sno: { v: k + 1 }, inv: { v: s.invoiceNo }, invDate: { v: s.invoiceDate ? serial(s.invoiceDate) : "" },
        otInv: { v: l.otInvoiceNo }, otInvDate: { v: l.otInvoiceDate ? serial(l.otInvoiceDate) : "" },
        emp: { v: /^[1-9]\d*$/.test(l.empCode) ? Number(l.empCode) : l.empCode }, reg: { v: l.candidateId ? (l.regular ? "Regular" : "Reliever") : "" }, name: { v: l.name },
        doj: { v: /^\d{4}-\d\d-\d\d$/.test(l.doj) ? serial(l.doj) : "" }, entity: { v: entity }, desig: { v: l.designation }, branch: { v: misBranchName(l.branch, client) },
        state: { v: l.state }, sap: { v: l.sapCode }, zone: { v: l.zone }, monthDays: { v: l.monthDays ?? "" }, rate: { v: l.billingRate || "" }, perDay: { v: l.perDay || "" }, otRate: { v: l.candidateId ? l.otHourly : "" },
        days: { v: l.workingDays }, edDays: { v: l.edDays }, edAmt: { v: l.edAmount }, ot: { v: l.otDuties }, otAmt: { v: l.otAmount },
        otGst: l.gstFree ? { v: l.otAmount, f: `${L.otAmt}${r}` } : { v: l.otAmount * 1.18, f: `${L.otAmt}${r}*118%` },
        amt: { v: l.amount },
        cgst: cg ? { v: half, f: `${L.amt}${r}*9%` } : { v: 0 }, sgst: cg ? { v: half, f: `${L.amt}${r}*9%` } : { v: 0 }, igst: ig ? { v: igst, f: `${L.amt}${r}*18%` } : { v: 0 },
        grand: { v: l.amount + half * 2 + igst, f: `${L.amt}${r}+${L.cgst}${r}+${L.sgst}${r}+${L.igst}${r}` },
      };
      cols.forEach((c, i) => { put(r, c, i, v[c.key], "line"); if (c.total) sum[c.key] = (sum[c.key] ?? 0) + Number(v[c.key].v); });
      rowsInfo.push({ hpt: 15.65 });
    });
    const last = r;
    r += 1;
    cols.forEach((c, i) => put(r, c, i, c.total ? { v: Math.round(sum[c.key] * 1e6) / 1e6, f: `SUM(${L[c.key]}${first}:${L[c.key]}${last})` } : c.key === "state" ? { v: s.bundleState } : undefined, "total"));
    rowsInfo.push({ hpt: 15.65 });
    grandCell.set(s, { ref: `'${label}'!${L.grand}${r}`, v: sum.grand });
    if (n < sections.length - 1) { r += 1; cols.forEach((c, i) => put(r, c, i, undefined, "blank")); rowsInfo.push({ hpt: 15.65 }); }
  });
  ws["!ref"] = `A1:${colName(cols.length - 1)}${r}`;
  ws["!cols"] = cols.map((c) => ({ wch: c.w }));
  ws["!rows"] = rowsInfo;

  // Summary: regular (PO) branches, additional branches, then the separate OT invoices.
  const groups: { title: string; rows: { state: string; no: string; v: number; f?: string }[] }[] = [];
  const mains = sections.filter((s) => s.kind === "main");
  const rowOf = (s: GuardMisSection) => { const g = grandCell.get(s)!; return { state: s.bundleState, no: s.invoiceNo, v: Math.round(g.v), f: `ROUND(${g.ref},0)` }; };
  if (mains.some((s) => !isAdditional(s.bundleName))) groups.push({ title: "Regular Location as per PO", rows: mains.filter((s) => !isAdditional(s.bundleName)).map(rowOf) });
  if (mains.some((s) => isAdditional(s.bundleName))) groups.push({ title: "Additional Location", rows: mains.filter((s) => isAdditional(s.bundleName)).map(rowOf) });
  const ots = inputs.filter((g) => g.kind === "ot").map((g) => ({
    state: g.bundleState, no: g.invoiceNo,
    v: Math.round(g.sites.reduce((t, x) => t + (x.guards.reduce((a, p) => a + p.amount, 0) + x.extraCharges.reduce((a, c) => a + c.amount, 0)) * (x.gstOption === "none" ? 1 : 1.18), 0)),
  })).filter((x) => x.v !== 0);
  if (ots.length) groups.push({ title: "OT & Night", rows: ots });

  const sm: Record<string, CellObject | unknown> = {};
  const merges: unknown[] = [];
  const med = { style: "medium", color: { rgb: "000000" } };
  const font = (sz: number, bold = false, rgb?: string) => ({ name: "Aptos Narrow", sz, bold, ...(rgb ? { color: { rgb } } : {}) });
  const cell = (ref: string, v: string | number, s: unknown, f?: string, z?: string) => { sm[ref] = { t: typeof v === "number" ? "n" : "s", v, s, ...(f ? { f } : {}), ...(z ? { z } : {}) }; };
  cell("A2", `Billing Summary for ${client} - ${label}`, { font: font(12, true) });
  let y = 2;
  const totalRefs: string[] = [];
  let all = 0;
  groups.forEach((g, gi) => {
    y += 1;
    for (const c of ["A", "B", "C"]) cell(`${c}${y}`, c === "A" ? g.title : "", { font: font(14), alignment: { horizontal: "left" }, fill: { patternType: "solid", fgColor: { rgb: "FFC000" } }, border: { top: med, bottom: med, left: med, right: med } });
    merges.push({ s: { r: y - 1, c: 0 }, e: { r: y - 1, c: 2 } });
    y += 1;
    ["State", "Invoice No", "Amount"].forEach((h, i) => cell(`${"ABC"[i]}${y}`, h, { font: font(11, true, "FFFFFF"), alignment: { horizontal: "center" }, fill: { patternType: "solid", fgColor: { rgb: "1F4E78" } } }));
    const first = y + 1;
    for (const x of g.rows) {
      y += 1;
      const b = { ...BOX, left: thin };
      cell(`A${y}`, x.state, { font: font(11), border: { ...b, left: med } }); cell(`B${y}`, x.no, { font: font(11), border: b }); cell(`C${y}`, x.v, { font: font(11), border: { ...b, right: med } }, x.f, "#,##0.00");
    }
    const t = g.rows.reduce((q, x) => q + x.v, 0); all += t;
    y += 1;
    cell(`B${y}`, `Total ${"ABC"[gi]}`, { font: font(12, true), alignment: { horizontal: "right" } });
    cell(`C${y}`, t, { font: font(12, true) }, `SUM(C${first}:C${y - 1})`, "#,##0.00");
    totalRefs.push(`C${y}`);
  });
  if (groups.length > 1) {
    y += 1;
    cell(`B${y}`, `Total (${groups.map((_, i) => "ABC"[i]).join("+")})`, { font: font(14, true), alignment: { horizontal: "right" } });
    cell(`C${y}`, all, { font: font(14, true) }, totalRefs.join("+"), ACC);
  }
  sm["!ref"] = `A1:C${y}`; sm["!merges"] = merges; sm["!cols"] = [{ wch: 24 }, { wch: 24 }, { wch: 20 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sm as never, "Summary");
  XLSX.utils.book_append_sheet(wb, ws as never, label);
  return wb;
}
