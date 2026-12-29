/** Files made for Compliance: summaries, a client's pages of a government return, payslips, wage register. */
import type { jsPDF } from "jspdf";
import { amountOf, longDate, wageMonth, dmy, type PayLayoutData, type LayoutRow } from "@/lib/pay-layouts";
import { cutFor, type Cut, type MemberLine, type SummaryTable } from "@/lib/compliance-pack";
import { inrWords } from "@/components/TaxInvoiceSheet";

const rs = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
type AutoTable = (doc: jsPDF, opts: import("jspdf-autotable").UserOptions) => void;
type WithTable = jsPDF & { lastAutoTable: { finalY: number } };
async function pdf(orientation: "p" | "l", format: "a4" | "a3") {
  const [{ jsPDF: Doc }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  return { doc: new Doc({ orientation, unit: "pt", format, compress: true }) as WithTable, autoTable: autoTable as unknown as AutoTable };
}
const bytesOf = (doc: jsPDF) => new Uint8Array(doc.output("arraybuffer"));
/** The PDF's built-in letters have no ₹ and no Indian scripts; anything it cannot print shows as "?" elsewhere. */
const latin = (s: string) => s.replace(/₹\s?/g, "Rs. ").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

/* ------------------------------------------------------------------ month summaries */

export async function summaryXlsx(company: string, title: string, note: string, tables: SummaryTable[]): Promise<Uint8Array> {
  const XLSX = await import("xlsx-js-style");
  const wb = XLSX.utils.book_new();
  const line = { style: "thin", color: { rgb: "BFBFBF" } };
  const border = { top: line, bottom: line, left: line, right: line };
  for (const t of tables) {
    if (t.kind === "total") {
      const ws = XLSX.utils.aoa_to_sheet(t.rows);
      t.rows.forEach((r, ri) => r.forEach((v, ci) => {
        const c = ws[XLSX.utils.encode_cell({ r: ri, c: ci })];
        if (c) c.s = { font: { name: ci ? "Calibri" : "Times New Roman", sz: ci ? 11 : 10, bold: !ci }, border };
        if (c && ci && ri > 1 && !/duties|days/i.test(String(r[0]))) c.z = "#,##0.00";
      }));
      ws["!cols"] = [{ wch: 28 }, { wch: 20 }];
      XLSX.utils.book_append_sheet(wb, ws, t.name.slice(0, 31));
      continue;
    }
    // The old payroll's sheets start with the heading row, so the team's own formulas keep working on them.
    const plain = t.kind !== undefined;
    const aoa = plain ? [t.heads, ...t.rows, t.totals] : [[company], [title], ...(note ? [[note]] : []), t.heads, ...t.rows, t.totals];
    const head = aoa.length - t.rows.length - 2;
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    aoa.forEach((r, ri) => r.forEach((v, ci) => {
      const c = ws[XLSX.utils.encode_cell({ r: ri, c: ci })];
      if (!c) return;
      const strong = (!plain && ri <= 1) || ri === head || ri === aoa.length - 1;
      c.s = {
        font: { name: "Calibri", sz: !plain && ri === 0 ? 14 : 11, bold: strong, ...(!plain && ri === 2 && head === 3 ? { color: { rgb: "B00020" } } : {}) },
        ...(ri >= head ? { border } : {}),
        ...(ri === head ? { fill: { fgColor: { rgb: "DCE6F1" } }, alignment: { horizontal: "center", vertical: "center", wrapText: true } } : {}),
      };
      if (ri > head && typeof v === "number" && t.money.includes(ci) && (plain || /value|gst/i.test(t.heads[ci]))) c.z = "#,##0.00";
    }));
    const last = t.heads.length - 1;
    if (head) ws["!merges"] = Array.from({ length: head }, (_, r) => ({ s: { r, c: 0 }, e: { r, c: last } }));
    ws["!cols"] = t.heads.map((h, i) => ({ wch: Math.min(44, Math.max(String(h).length * 0.75 + 3, ...t.rows.slice(0, 400).map((r) => String(r[i]).length + 2))) }));
    ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: head, c: 0 }, e: { r: head + t.rows.length, c: last } }) };
    XLSX.utils.book_append_sheet(wb, ws, t.name.slice(0, 31));
  }
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer);
}

export async function summaryPdf(company: string, title: string, note: string, tables: SummaryTable[], onStep?: (label: string) => Promise<void> | void): Promise<Uint8Array> {
  const { doc, autoTable } = await pdf("l", tables[0].heads.length > 12 ? "a3" : "a4");
  const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
  // The short pages come first, the long guard-by-guard list last. Who has no deduction is in the Excel only.
  const rank = (t: SummaryTable) => ["total", "states", "clients", undefined, "people", "lines"].indexOf(t.kind);
  const order = tables[0].kind ? tables.filter((t) => t.kind !== "none").sort((a, b) => rank(a) - rank(b)) : [...tables.slice(1), tables[0]];
  for (const [i, t] of order.entries()) {
    await onStep?.(`${t.name} (${t.rows.length.toLocaleString("en-IN")} lines)`);
    if (i) doc.addPage();
    autoTable(doc, {
      ...(t.kind === "total" ? {} : { head: [t.heads.map(String)] }),
      body: t.rows.map((r) => r.map((v, c) => (typeof v === "number" ? (t.money.includes(c) && !/employees|invoices/i.test(t.heads[c]) && !(t.kind === "total" && /^total (employee|client)|duties|days/i.test(String(r[0]))) ? rs(v) : String(v)) : latin(v)))),
      foot: [t.totals.map((v, c) => (typeof v === "number" ? (/employees|invoices|duties|days/i.test(t.heads[c]) ? String(v) : rs(v)) : v))],
      showFoot: t.totals.length ? "lastPage" : "never",
      startY: 62, margin: { left: 24, right: 24, top: 62, bottom: 30 },
      theme: "grid",
      styles: { fontSize: t.heads.length > 12 ? 7 : 8, cellPadding: 2.5, lineColor: [190, 198, 210], lineWidth: 0.4, textColor: 20, overflow: "linebreak" },
      headStyles: { fillColor: [31, 63, 122], textColor: 255, fontStyle: "bold", halign: "center", valign: "middle" },
      footStyles: { fillColor: [232, 238, 247], textColor: 10, fontStyle: "bold", halign: "right" },
      columnStyles: Object.fromEntries(t.heads.map((_, c) => [c, t.money.includes(c) ? { halign: "right" as const } : {}])),
      didDrawPage: () => {
        doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(20).text(latin(company), 24, 26);
        doc.setFontSize(9.5).text(latin(`${title} - ${t.name}`), 24, 41);
        if (note) doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(176, 0, 32).text(latin(note), 24, 53);
      },
    });
  }
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) doc.setPage(p).setFont("helvetica", "normal").setFontSize(8).setTextColor(110).text(`Page ${p} of ${pages}`, w - 24, h - 14, { align: "right" });
  return bytesOf(doc);
}

/* ------------------------------------------------------------------ a client's pages of a return */

/**
 * First page + only the pages holding this client's guards, each guard's line in yellow. Nothing on the
 * government's page is covered, moved or rewritten.
 */
export async function clientReturn(bytes: Uint8Array, lines: MemberLine[], ids: Iterable<string>): Promise<{ bytes: Uint8Array; cut: Cut }> {
  const { PDFDocument, rgb, BlendMode } = await import("pdf-lib");
  const cut = cutFor(lines, ids);
  const src = await PDFDocument.load(bytes);
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, cut.pages.map((n) => n - 1));
  pages.forEach((page, i) => {
    out.addPage(page);
    for (const [, n, x, y, width, height] of cut.marks) {
      if (n === cut.pages[i]) page.drawRectangle({ x, y, width, height, color: rgb(1, 0.92, 0.2), blendMode: BlendMode.Multiply });
    }
  });
  return { bytes: await out.save(), cut };
}

/** A photo of a challan goes into the file as a PDF page. */
export async function imageToPdf(bytes: Uint8Array, png: boolean): Promise<Uint8Array> {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const img = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const [w, h] = img.width > img.height ? [842, 595] : [595, 842];
  const k = Math.min((w - 40) / img.width, (h - 40) / img.height);
  doc.addPage([w, h]).drawImage(img, { x: (w - img.width * k) / 2, y: (h - img.height * k) / 2, width: img.width * k, height: img.height * k });
  return doc.save();
}

/* ------------------------------------------------------------------ payslips (Form XIX) and wage register */

const DRAFT_NOTE = "DRAFT - payroll for this period is not processed yet; figures can still change.";
const days = (n: number) => String(Math.round(n * 10000) / 10000);

function payLines(r: LayoutRow, d: PayLayoutData) {
  const earn = d.earnCols.map((c) => [c.label, amountOf(r.earned, c)] as const).filter((x) => x[1]);
  if (r.overtime) earn.push(["OverTime Amount", r.overtime]);
  const ded = d.dedCols.map((c) => [c.label, amountOf(r.ded, c)] as const).filter((x, i) => i < 3 || x[1]);
  return Array.from({ length: Math.max(earn.length, ded.length) }, (_, i) => ({ e: earn[i], d: ded[i] }));
}

export async function payslipsPdf(d: PayLayoutData, draft: boolean): Promise<Uint8Array> {
  const { doc, autoTable } = await pdf("p", "a4");
  const s = d.site;
  const bold = { fontStyle: "bold" as const };
  d.rows.forEach((r, i) => {
    if (i) doc.addPage();
    const two = (a: string, b: string, c: string, e: string) => [{ content: a }, { content: latin(b), styles: bold }, { content: c }, { content: latin(e), styles: bold }];
    autoTable(doc, {
      startY: 34, margin: { left: 30, right: 30 }, theme: "grid",
      styles: { font: "helvetica", fontSize: 8.5, cellPadding: 3.2, lineColor: 0, lineWidth: 0.5, textColor: 0, valign: "middle" },
      columnStyles: { 0: { cellWidth: 118 }, 1: { cellWidth: 150 }, 2: { cellWidth: 118 }, 3: { cellWidth: "auto" } },
      body: [
        [{ content: "Form XIX\nWAGE SLIP", colSpan: 2, styles: bold }, { content: "[See Rule 78(1) (b)]\nThe Contract Labour (Regulation & Abolition) Act, 1971", colSpan: 2, styles: { ...bold, halign: "right" } }],
        [{ content: latin(`Name of the contractor\nM/s ${s.company}\n${s.companyAddress}`), colSpan: 2, styles: { valign: "top" } }, { content: latin(`Name of establishment in under which the contract is carried on\n${s.siteName}\n${s.siteAddress}`), colSpan: 2, styles: { valign: "top" } }],
        [{ content: "Name and address of the principal employer" }, { content: latin([s.principalName, s.principalAddress].filter(Boolean).join(", ")), colSpan: 3 }],
        two("Employee name", r.name, "Employee Id", r.code),
        two("Father name", r.person.father, "Designation", r.designation),
        two("Date Of Joining", longDate(r.person.joining), "For the month", wageMonth(d.end)),
        two("UAN", r.person.uan, "ESIC No", r.person.esi),
        two("EPF No", r.person.pf, "Bank Account No", r.person.account),
        two("Duty", days(r.duties), "Overtime / Reliever", `${days(r.otDays)} / ${days(r.relieverDays)}`),
        [{ content: "Earnings", colSpan: 2, styles: { ...bold, halign: "center" } }, { content: "Deductions", colSpan: 2, styles: { ...bold, halign: "center" } }],
        ...payLines(r, d).map((l) => [{ content: l.e ? latin(l.e[0]) : "" }, { content: l.e ? rs(l.e[1]) : "", styles: { halign: "right" as const } }, { content: l.d ? latin(l.d[0]) : "" }, { content: l.d ? rs(l.d[1]) : "", styles: { halign: "right" as const } }]),
        [{ content: "Gross Wages Payable", styles: bold }, { content: `Rs. ${rs(r.gross)}`, styles: { ...bold, halign: "right" } }, { content: "Total Deductions", styles: bold }, { content: `Rs. ${rs(r.totalDed)}`, styles: { ...bold, halign: "right" } }],
        [{ content: `In words: ${inrWords(r.net, true).replace(/^INR /, "Rupees ")}`, colSpan: 2 }, { content: "Actual Wages Paid", styles: bold }, { content: `Rs. ${rs(r.net)}`, styles: { ...bold, halign: "right" } }],
        [{ content: "\n\nSignature of the Contractor or his Representative", colSpan: 4 }],
      ],
    });
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(0).text("This is computer generated payslip hence signature is not required", 32, doc.lastAutoTable.finalY + 12);
    if (draft) doc.setTextColor(176, 0, 0).text(DRAFT_NOTE, 32, doc.lastAutoTable.finalY + 24);
  });
  return bytesOf(doc);
}

export async function wageRegisterPdf(d: PayLayoutData, draft: boolean): Promise<Uint8Array> {
  const { doc, autoTable } = await pdf("l", "a3");
  const sum = (f: (r: LayoutRow) => number) => rs(d.rows.reduce((a, r) => a + f(r), 0));
  const hasOt = d.rows.some((r) => r.overtime);
  const earn = d.earnCols.filter((c) => d.rows.some((r) => amountOf(r.earned, c)));
  const heads = ["Sl", "Emp ID", "Employee Name", "Designation", "UAN", "ESIC No", "Rate", "Duties", "OT", "Reliever", ...earn.map((c) => c.label), ...(hasOt ? ["OverTime Amount"] : []), "Gross", ...d.dedCols.map((c) => c.label), "Total Deductions", "Net Pay", "Bank Acc No", "IFSC", "Signature"];
  const money = (r: LayoutRow) => [...earn.map((c) => amountOf(r.earned, c)), ...(hasOt ? [r.overtime] : []), r.gross, ...d.dedCols.map((c) => amountOf(r.ded, c)), r.totalDed, r.net];
  const first = 10, count = money(d.rows[0]).length;
  autoTable(doc, {
    startY: 76, margin: { left: 20, right: 20, top: 76, bottom: 28 }, theme: "grid",
    styles: { font: "helvetica", fontSize: heads.length > 26 ? 5.8 : 6.8, cellPadding: 2.2, lineColor: 0, lineWidth: 0.4, textColor: 0, valign: "middle", minCellHeight: 20 },
    headStyles: { fillColor: [232, 238, 247], textColor: 0, fontStyle: "bold", halign: "center", lineWidth: 0.4, lineColor: 0 },
    footStyles: { fillColor: [245, 245, 245], textColor: 0, fontStyle: "bold", halign: "right", lineWidth: 0.4, lineColor: 0 },
    head: [heads.map(latin)],
    body: d.rows.map((r, i) => [String(i + 1), r.code, latin(r.name), latin(r.designation), r.person.uan, r.person.esi, rs(r.rate), days(r.duties), days(r.otDays), days(r.relieverDays), ...money(r).map(rs), r.person.account, r.person.ifsc, ""]),
    foot: [["Total", "", "", "", "", "", "", ...[(r: LayoutRow) => r.duties, (r: LayoutRow) => r.otDays, (r: LayoutRow) => r.relieverDays].map((f) => days(d.rows.reduce((a, r) => a + f(r), 0))), ...Array.from({ length: count }, (_, k) => sum((r) => money(r)[k])), "", "", ""]],
    showFoot: "lastPage",
    columnStyles: Object.fromEntries(heads.map((_, c) => [c, c >= 6 && c < first + count ? { halign: "right" as const } : c === heads.length - 1 ? { cellWidth: 60 } : {}])),
    didDrawPage: () => {
      doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(0).text(latin(d.site.company), 20, 26);
      doc.setFontSize(10).text(`WAGE REGISTER STATEMENT FOR ${wageMonth(d.end)}`, 20, 41);
      doc.setFont("helvetica", "normal").setFontSize(9).text(latin(`${d.site.clientCode}  ${d.site.siteName}   |   Period ${dmy(d.start)} to ${dmy(d.end)}   |   EPF ${d.site.epfReg}   ESIC ${d.site.esiReg}`), 20, 55);
      if (draft) doc.setTextColor(176, 0, 0).text(DRAFT_NOTE, 20, 67);
    },
  });
  return bytesOf(doc);
}
