// Rate revision › Send to client › attachment 1: "Rate comparison" PDF — for every revised role the line-by-line
// Current rate | Revised rate | Difference (per person per month), then the monthly total for all roles.
import logo from "@/assets/radiant-logo-v2.png";
import { compareTotals, type RoleCompare } from "./rate-revision-compare";

export type RGB = [number, number, number];
export const INK: RGB = [17, 17, 17];
export const GOLD: RGB = [201, 165, 76];
export const MUTED: RGB = [110, 110, 110];
const UP: RGB = [176, 52, 32];
const DOWN: RGB = [20, 120, 70];

// jsPDF's built-in fonts have no ₹ sign.
export const rs = (n: number) =>
  `Rs ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const diffText = (n: number) => (n === 0 ? "-" : `${n > 0 ? "+" : "-"} ${rs(Math.abs(n))}`);
export const ascii = (s: string) =>
  s
    .replace(/₹/g, "Rs ")
    .replace(/[–—]/g, "-")
    .replace(/→/g, "->")
    .replace(/·/g, "-")
    .replace(/[^\x20-\x7E\n]/g, "");
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

export async function logoData(): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(await (await fetch(logo)).blob());
    const c = document.createElement("canvas");
    const s = Math.min(1, 160 / Math.max(bmp.width, bmp.height));
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#111111";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
}

export async function rateComparisonPdf(input: {
  client: string;
  contractCode: string;
  effectiveFrom: string;
  roles: RoleCompare[];
}): Promise<Blob> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 36;
  const img = await logoData();
  const header = () => {
    doc.setFillColor(...INK);
    doc.rect(0, 0, W, 58, "F");
    if (img) doc.addImage(img, "JPEG", M, 7, 44, 44);
    doc.setTextColor(...GOLD);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text("RADIANT GUARD SERVICES", M + 54, 27);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(190, 190, 190);
    doc.text("Rate comparison - current vs revised", M + 54, 41);
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(ascii(input.client), W - M, 27, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...GOLD);
    doc.text(
      ascii(`Contract ${input.contractCode} - revised from ${longDate(input.effectiveFrom)}`),
      W - M,
      41,
      { align: "right" },
    );
  };
  header();

  const t = compareTotals(input.roles);
  let y = 84;
  doc.setTextColor(...INK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("Summary - per month, before GST", M, y);
  autoTable(doc, {
    startY: y + 8,
    margin: { left: M, right: M, top: 76 },
    head: [["Designation", "People", "Current rate", "Revised rate", "Difference"]],
    body: [
      ...input.roles.map((r) => [
        ascii(`${r.role} (${r.shiftHours}-hour duty)`),
        String(r.quantity),
        rs(r.current),
        rs(r.revised),
        diffText(Math.round((r.revised - r.current) * 100) / 100),
      ]),
      [
        { content: "Total per month (rate x people)", colSpan: 2, styles: { fontStyle: "bold" } },
        rs(t.current),
        rs(t.revised),
        diffText(t.diff),
      ],
    ],
    styles: { font: "helvetica", fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: INK, textColor: GOLD },
    columnStyles: {
      1: { halign: "right" },
      2: { halign: "right" },
      3: { halign: "right", fontStyle: "bold" },
      4: { halign: "right" },
    },
    didParseCell: (d) => {
      if (d.section === "body" && d.row.index === input.roles.length)
        d.cell.styles.fillColor = [245, 240, 225];
      if (
        d.section === "body" &&
        d.column.index === 4 &&
        typeof d.cell.raw === "string" &&
        d.cell.raw !== "-"
      )
        d.cell.styles.textColor = d.cell.raw.startsWith("+") ? UP : DOWN;
    },
    willDrawPage: header,
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((doc as any).lastAutoTable?.finalY ?? y) + 10;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  doc.text(
    ascii(`Change: ${t.pct > 0 ? "+" : ""}${t.pct}% per month. GST extra as applicable.`),
    M,
    y + 4,
  );
  y += 24;

  for (const r of input.roles) {
    if (y > H - 160) {
      doc.addPage();
      header();
      y = 84;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11.5);
    doc.setTextColor(...INK);
    doc.text(
      ascii(
        `${r.role} - ${r.shiftHours}-hour duty - ${r.quantity} ${r.quantity === 1 ? "person" : "people"}`,
      ),
      M,
      y,
    );
    let lastSection = "";
    const body = r.rows.map((row) => {
      const sec = row.section !== lastSection && !row.total ? row.section : "";
      lastSection = row.section;
      return { sec, row };
    });
    autoTable(doc, {
      startY: y + 6,
      margin: { left: M, right: M, top: 76 },
      head: [["Item (per person per month)", "Current rate", "Revised rate", "Difference"]],
      body: body.flatMap(({ sec, row }) => [
        ...(sec
          ? [
              [
                {
                  content: ascii(sec),
                  colSpan: 4,
                  styles: {
                    fontStyle: "bold" as const,
                    textColor: MUTED,
                    fillColor: [250, 250, 250] as RGB,
                    fontSize: 8,
                  },
                },
              ],
            ]
          : []),
        [ascii(row.name), rs(row.current), rs(row.revised), diffText(row.diff)],
      ]),
      styles: { font: "helvetica", fontSize: 9, cellPadding: 4.5 },
      headStyles: { fillColor: INK, textColor: GOLD },
      columnStyles: {
        1: { halign: "right", cellWidth: 105 },
        2: { halign: "right", cellWidth: 105 },
        3: { halign: "right", cellWidth: 105 },
      },
      didParseCell: (d) => {
        if (d.section !== "body") return;
        const raw = d.row.raw as unknown[];
        const label = typeof raw?.[0] === "string" ? raw[0] : "";
        const isTotal = r.rows.some((x) => x.total && ascii(x.name) === label);
        if (isTotal) {
          d.cell.styles.fontStyle = "bold";
          d.cell.styles.fillColor = label.startsWith("Rate per person")
            ? [245, 240, 225]
            : [243, 243, 243];
        }
        if (d.column.index === 4 - 1 && typeof d.cell.raw === "string" && d.cell.raw !== "-")
          d.cell.styles.textColor = d.cell.raw.startsWith("+") ? UP : DOWN;
      },
      willDrawPage: header,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY ?? y) + 26;
  }

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(
      `Radiant Guard Services Pvt. Ltd. - prepared ${new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}`,
      M,
      H - 16,
    );
    doc.text(`Page ${i} of ${n}`, W - M, H - 16, { align: "right" });
  }
  return doc.output("blob");
}
