/** Draws a register as PDF or Excel. Everything printed comes from the Register itself, so the file equals the editor. */
import type { jsPDF } from "jspdf";
import type { CellDef, CellHookData, UserOptions } from "jspdf-autotable";
import type { Col, Register, Row } from "@/lib/compliance-registers";

type Doc = jsPDF & { lastAutoTable: { finalY: number } };
type AutoTable = (doc: jsPDF, opts: UserOptions) => void;
/** `date` = the day the file was checked, printed on the letter when none is typed. */
export type Stamp = { png: Uint8Array; date?: string } | null;
/** The PDF's built-in letters have no rupee sign and no Indian scripts. */
const latin = (s: string) => s.replace(/₹\s?/g, "Rs. ").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\u00a0/g, " ");
const SIZE = { a4: [842, 595], a3: [1191, 842], tall: [595, 842] } as const;
const PAD = 24, STAMP_H = 62;
/** The stamp keeps its own shape; at most 130 wide. */
function putStamp(doc: Doc, stamp: { png: Uint8Array }, right: boolean, x: number, y: number) {
  const p = doc.getImageProperties(stamp.png), k = Math.min(STAMP_H / p.height, 130 / p.width);
  doc.addImage(stamp.png, "PNG", right ? x - p.width * k : x, y, p.width * k, p.height * k, "stamp", "FAST");
}

/** Column headings; a run of the same group gets one heading above it. */
function headRows(cols: Col[], size: number, fit: (c: Col) => number): CellDef[][] {
  if (!cols.some((c) => c.group)) return [cols.map((c) => ({ content: c.vertical ? "" : latin(c.label), styles: { fontSize: fit(c) } }))];
  const top: CellDef[] = [], low: CellDef[] = [];
  cols.forEach((c, i) => {
    if (!c.group) { top.push({ content: c.vertical ? "" : latin(c.label), rowSpan: 2, styles: { fontSize: fit(c) } }); return; }
    if (i && cols[i - 1].group === c.group) (top[top.length - 1] as CellDef).colSpan = Number((top[top.length - 1] as CellDef).colSpan ?? 1) + 1;
    else top.push({ content: latin(c.group), colSpan: 1 });
    low.push({ content: latin(c.label), styles: { fontSize: fit(c) } });
  });
  return [top, low];
}

const partOf = (cols: Col[], part: 1 | 2) => cols.filter((c) => (c.part ?? 1) === part);
const NUM: Col = { key: "#", label: "Sl. No.", w: 20, align: "center" };
const cell = (r: Row, c: Col, i: number) => (c.key === "#" ? (r.bold ? "" : String(i + 1)) : (r.cells[c.key] ?? ""));

function drawTable(doc: Doc, autoTable: AutoTable, reg: Register, cols: Col[], startY: number, width: number) {
  const weight = cols.reduce((s, c) => s + (c.w ?? 50), 0), room = width - PAD * 2;
  const size = Math.max(4.4, Math.min(8, (room / weight) * 7));
  const vertical = cols.some((c) => c.vertical), rows = reg.rows.length ? reg.rows : null;
  const blank = 4;
  // A heading is made a little smaller rather than broken in the middle of a word.
  const fit = (c: Col, value?: string) => {
    doc.setFont("helvetica", value === undefined ? "bold" : "normal").setFontSize(size);
    const widest = Math.max(1, ...latin(value ?? c.label).split(/\s+/).map((t) => doc.getTextWidth(t)));
    return c.vertical && value === undefined ? size : Math.min(size, (size * (((c.w ?? 50) / weight) * room - Math.min(2, size / 4) * 2 - 0.8)) / widest);
  };
  autoTable(doc, {
    startY, margin: { left: PAD, right: PAD, top: PAD + 10, bottom: 30 }, theme: "grid", rowPageBreak: "avoid",
    styles: { font: "helvetica", fontSize: size, cellPadding: { horizontal: Math.min(2, size / 4), vertical: size / 3.2 }, lineColor: 0, lineWidth: 0.4, textColor: 0, valign: "middle", overflow: "linebreak", minCellHeight: size * 2 },
    headStyles: { fillColor: [238, 241, 246], textColor: 0, fontStyle: "bold", halign: "center", lineWidth: 0.4, lineColor: 0, ...(vertical ? { minCellHeight: 150 } : {}) },
    columnStyles: Object.fromEntries(cols.map((c, i) => [i, { cellWidth: ((c.w ?? 50) / weight) * room, halign: c.align ?? "left" }])),
    head: headRows(cols, size, fit),
    body: rows
      ? rows.map((r, i) => cols.map((c) => latin(cell(r, c, i))))
      : [cols.map(() => ""), [{ content: latin(reg.nil), colSpan: cols.length, styles: { halign: "center", fontSize: 13, minCellHeight: 24 } }], ...Array.from({ length: blank }, () => cols.map(() => ""))],
    didParseCell: (h: CellHookData) => {
      if (h.section !== "body" || !rows) return;
      const r = rows[h.row.index], text = h.cell.text.join("");
      if (r?.bold) h.cell.styles.fontStyle = "bold";
      // Account numbers and other long words stay on one line.
      else if (cols[h.column.index] && !/^d\d+$/.test(cols[h.column.index].key)) h.cell.styles.fontSize = fit(cols[h.column.index], cell(r, cols[h.column.index], h.row.index));
      if (/^d\d+$/.test(cols[h.column.index]?.key ?? "")) {
        h.cell.styles.cellPadding = { horizontal: 0, vertical: size / 3.2 };
        if (text === "W" || text === "PH") h.cell.styles.fillColor = [200, 200, 200];
        else if (text === "A") h.cell.styles.textColor = [200, 0, 0];
      }
    },
    didDrawCell: (h: CellHookData) => {
      const c = cols[h.column.index];
      if (h.section !== "head" || !c?.vertical) return;
      doc.setFont("helvetica", "bold").setFontSize(6.2).setTextColor(0);
      const lines = doc.splitTextToSize(latin(c.label), h.cell.height - 8) as string[], step = 7.2;
      const x0 = h.cell.x + (h.cell.width - lines.length * step) / 2 + 5.6;
      lines.forEach((t, i) => doc.text(t, x0 + i * step, h.cell.y + h.cell.height - 4, { angle: 90 }));
    },
  });
  return doc.lastAutoTable.finalY;
}

function drawHead(doc: Doc, autoTable: AutoTable, reg: Register, width: number): number {
  const v = (k: string) => latin(reg.fields.find((f) => f.key === k)?.value ?? "");
  let y = 30;
  doc.setTextColor(0);
  if (v("form")) { doc.setFont("helvetica", "bold").setFontSize(11).text(v("form"), width / 2, y, { align: "center" }); y += 12; }
  if (v("rule")) { doc.setFont("helvetica", "normal").setFontSize(8.5).text(v("rule"), width / 2, y, { align: "center" }); y += 12; }
  doc.setFont("helvetica", "bold").setFontSize(10.5).text(v("title"), width / 2, y, { align: "center" });
  const rest = reg.fields.filter((f) => !["form", "rule", "title", "paid_on"].includes(f.key));
  const pairs: CellDef[][] = [];
  const bold = { fontStyle: "bold" as const };
  for (let i = 0; i < rest.length; i += 2) {
    const [a, b] = [rest[i], rest[i + 1]];
    pairs.push([{ content: latin(a.label), styles: bold }, { content: latin(a.value), colSpan: b ? 1 : 3 }, ...(b ? [{ content: latin(b.label), styles: bold }, { content: latin(b.value) }] : [])]);
  }
  const room = width - PAD * 2, lab = Math.min(130, room * 0.16);
  autoTable(doc, {
    startY: y + 8, margin: { left: PAD, right: PAD }, theme: "grid", body: pairs,
    styles: { font: "helvetica", fontSize: 7.5, cellPadding: 2.6, lineColor: 0, lineWidth: 0.4, textColor: 0, valign: "top" },
    columnStyles: { 0: { cellWidth: lab }, 1: { cellWidth: room / 2 - lab }, 2: { cellWidth: lab }, 3: { cellWidth: room / 2 - lab } },
  });
  return doc.lastAutoTable.finalY;
}

function letter(doc: Doc, reg: Register, stamp: Stamp) {
  const v = (k: string) => latin(reg.fields.find((f) => f.key === k)?.value ?? ""), [w] = SIZE.tall;
  let y = 90;
  const put = (t: string, gap = 16) => { for (const line of doc.splitTextToSize(t, w - 130) as string[]) { doc.text(line, 65, y); y += 16; } y += gap; };
  doc.setFont("helvetica", "normal").setFontSize(11).setTextColor(0);
  put(`Date: ${v("date") || latin(stamp?.date ?? "")}`);
  doc.setFont("helvetica", "bold").text(v("title"), w / 2, y, { align: "center" });
  y += 30;
  put(`Sub: ${v("subject")}`);
  doc.setFont("helvetica", "normal");
  for (const p of v("body").split(/\n{2,}/)) put(p, 10);
  y += 24;
  doc.setFont("helvetica", "bold");
  if (stamp) putStamp(doc, stamp, false, 65, y);
  if (stamp) { const [first, ...rest] = v("sign").split("\n").filter(Boolean); put(first ?? "", 52); put(rest.join("\n"), 0); }
  else for (const line of v("sign").split("\n")) { doc.text(line, 65, y); y += 16; }
}

export async function registerPdf(regs: Register[], opts: { stamp: Stamp }): Promise<Uint8Array> {
  const [{ jsPDF: JsPdf }, { default: table }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const autoTable = table as unknown as AutoTable;
  const sizeOf = (r: Register) => SIZE[r.wide ?? "tall"];
  const [w, h] = sizeOf(regs[0]);
  const doc = new JsPdf({ orientation: w > h ? "l" : "p", unit: "pt", format: [w, h], compress: true }) as Doc;
  regs.forEach((reg, i) => {
    if (i) doc.addPage([w, h], w > h ? "l" : "p");
    if (reg.doc === "undertaking") { letter(doc, reg, opts.stamp); return; }
    const first = [...(reg.numbered && reg.cols.length ? [NUM] : []), ...partOf(reg.cols, 1)], second = partOf(reg.cols, 2);
    let y = drawTable(doc, autoTable, reg, first, drawHead(doc, autoTable, reg, w), w);
    if (second.length) {
      let at = y + 14;
      if (reg.split) { doc.addPage([w, h], w > h ? "l" : "p"); at = drawHead(doc, autoTable, reg, w); }
      y = drawTable(doc, autoTable, reg, [NUM, ...second], at, w);
    }
    const need = (reg.foot ? 14 : 0) + STAMP_H + 26;
    if (y + need > h - 16) { doc.addPage([w, h], w > h ? "l" : "p"); y = 30; }
    if (reg.foot) { doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(60).text(latin(reg.foot), PAD, y + 11); y += 14; }
    if (opts.stamp) putStamp(doc, opts.stamp, true, w - PAD - 30, y + 4);
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(0).text("Signature of contractor or authorised signatory", w - PAD, y + STAMP_H + 16, { align: "right" });
  });
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p).setFont("helvetica", "normal").setFontSize(7);
    if (pages > 1) doc.setTextColor(110).text(`Page ${p} of ${pages}`, w - PAD, h - 10, { align: "right" });
  }
  return new Uint8Array(doc.output("arraybuffer"));
}

/** Numbers stay numbers, so the client can add them up. */
const value = (s: string): string | number => (/^-?\d{1,3}(,\d{2,3})*(\.\d+)?$|^-?\d+\.\d+$|^-?\d{1,9}$/.test(s) ? Number(s.replace(/,/g, "")) : s);
export async function registerXlsx(regs: Register[]): Promise<Uint8Array> {
  const XLSX = await import("xlsx-js-style");
  const wb = XLSX.utils.book_new(), used = new Set<string>();
  const line = { style: "thin", color: { rgb: "000000" } }, border = { top: line, bottom: line, left: line, right: line };
  for (const reg of regs) {
    const cols = [...(reg.numbered && reg.cols.length ? [NUM] : []), ...reg.cols.filter((c) => !["code2", "name2", "pt2", "ot2", "duty2"].includes(c.key))];
    const v = (k: string) => reg.fields.find((f) => f.key === k)?.value ?? "";
    const heads = reg.fields.filter((f) => !["form", "rule", "title", "paid_on"].includes(f.key));
    const aoa: (string | number)[][] = [[v("form")], [v("rule")], [v("title")], ...heads.map((f) => [f.label, "", "", f.value.replace(/\n/g, ", ")]), []];
    const at = aoa.length;
    aoa.push(cols.map((c) => c.label));
    if (reg.rows.length) reg.rows.forEach((r, i) => aoa.push(cols.map((c) => (["ip", "uan", "bank", "code"].includes(c.key) ? cell(r, c, i) : value(cell(r, c, i))))));
    else aoa.push([reg.nil]);
    const ws = XLSX.utils.aoa_to_sheet(aoa), last = Math.max(cols.length - 1, 3);
    aoa.forEach((row, ri) => row.forEach((x, ci) => {
      const c = ws[XLSX.utils.encode_cell({ r: ri, c: ci })];
      if (!c) return;
      c.s = { font: { name: "Calibri", sz: ri < 3 ? 13 : 10, bold: ri < 3 || ri === at || (ri > at && !!reg.rows[ri - at - 1]?.bold) || (ri < at && !ci) }, ...(ri >= at ? { border } : {}), alignment: { vertical: "center", wrapText: ri === at, ...(ri < 3 || ri === at || (ri > at && !reg.rows.length) ? { horizontal: "center" } : {}) }, ...(ri === at ? { fill: { fgColor: { rgb: "EEF1F6" } } } : {}) };
      if (ri > at && typeof x === "number" && !Number.isInteger(x)) c.z = "#,##0.00##";
    }));
    ws["!merges"] = [0, 1, 2].map((r) => ({ s: { r, c: 0 }, e: { r, c: last } }));
    heads.forEach((_, i) => ws["!merges"]!.push({ s: { r: 3 + i, c: 0 }, e: { r: 3 + i, c: 2 } }, { s: { r: 3 + i, c: 3 }, e: { r: 3 + i, c: last } }));
    if (!reg.rows.length) ws["!merges"].push({ s: { r: at + 1, c: 0 }, e: { r: at + 1, c: last } });
    ws["!cols"] = cols.map((c) => ({ wch: Math.max(4, Math.min(44, (c.w ?? 50) / 4.6)) }));
    let name = (reg.sheet?.label ?? v("title") ?? "Register").replace(/[\\/?*[\]:]/g, " ").slice(0, 28).trim() || "Register";
    while (used.has(name.toLowerCase())) name = `${name.slice(0, 26)} ${used.size}`;
    used.add(name.toLowerCase());
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer);
}
