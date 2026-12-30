// The two documents a client gets with a proposal: the Proposal (roles, people, price) and the Rate structure (every line of
// the price per role). Billing side only: the salary structure is never in a client document.
import type { jsPDF as Pdf } from "jspdf";
import { isBillingAddOn } from "./contract-billing-addons";
import type { DealDraft, CrmQuoteLine, RateStructure } from "./crm";
import { COMPANY_ADDRESS, COMPANY_NAME, dateText, proposalTotal, type ProposalDoc } from "./crm-proposal";
import { compareRoleBilling, type RoleCompare } from "./rate-revision-compare";
import { ascii, GOLD, INK, logoData, MUTED, rs, type RGB } from "./rate-revision-pdf";

const M = 36;
const CREAM: RGB = [245, 240, 225];

/** One role's billing, line by line, exactly as saved with the rates (or on the contract, for older proposals). */
export function clientRoles(lines: CrmQuoteLine[], drafts: DealDraft[]): RoleCompare[] {
  return lines.flatMap((l) => {
    const site = (l.site_name ?? "").trim().toLowerCase();
    const saved = drafts.find((d) => d.quote_id === l.quote_id && d.site_name.trim().toLowerCase() === site)
      ?.lines.find((x) => x.designation === l.designation_label && Number(x.shift_hours) === Number(l.shift_hours));
    const s: RateStructure | null = l.structure ?? (saved?.has_rate_card
      ? { components: saved.components, benefits: saved.benefits, employerContributions: saved.employer_contributions, roundOffFinal: saved.round_off_final, roundOffTotals: saved.round_off_totals }
      : null);
    if (!s) return [];
    const role = compareRoleBilling(`${l.designation_label}${l.site_name ? ` - ${l.site_name}` : ""}`, Number(l.shift_hours), l.quantity, s as never, s as never);
    // Lines at zero are left out. Without a reliever or fee line the total cost is already the price: not printed twice.
    const addOn = [...(s.benefits ?? []), ...(s.employerContributions ?? [])].some((x) => isBillingAddOn(x));
    return [{ ...role, rows: role.rows.filter((r) => (r.total || r.current !== 0) && (addOn || r.name !== "Total CTC")) }];
  });
}

async function paper(title: string, doc: ProposalDoc) {
  const [{ default: jsPDF }, { default: autoTable }, img] = await Promise.all([import("jspdf"), import("jspdf-autotable"), logoData()]);
  const pdf: Pdf = new jsPDF({ unit: "pt", format: "a4" });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const text = (t: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: RGB; right?: boolean } = {}) => {
    pdf.setFont("helvetica", o.bold ? "bold" : "normal").setFontSize(o.size ?? 9.5).setTextColor(...(o.color ?? INK));
    pdf.text(ascii(t), x, y, o.right ? { align: "right" } : undefined);
  };
  const head = () => {
    pdf.setFillColor(...INK).rect(0, 0, W, 58, "F");
    if (img) pdf.addImage(img, "JPEG", M, 7, 44, 44);
    text("RADIANT GUARD SERVICES", M + 54, 27, { size: 14, bold: true, color: GOLD });
    text(title, M + 54, 41, { size: 8.5, color: [190, 190, 190] });
    text(`${doc.quoteNo} - version ${doc.version}`, W - M, 27, { size: 10, bold: true, color: [255, 255, 255], right: true });
    text(dateText(doc.date), W - M, 41, { size: 8.5, color: GOLD, right: true });
  };
  head();
  const end = () => (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  const finish = () => {
    const n = pdf.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      pdf.setPage(i);
      text(`${COMPANY_NAME}, ${COMPANY_ADDRESS}`, M, H - 16, { size: 7.5, color: MUTED });
      text(`Page ${i} of ${n}`, W - M, H - 16, { size: 7.5, color: MUTED, right: true });
    }
    return pdf.output("blob");
  };
  const wrap = (t: string, y: number, size = 9.5, color: RGB = INK) => {
    pdf.setFont("helvetica", "normal").setFontSize(size).setTextColor(...color);
    const rows = pdf.splitTextToSize(ascii(t), W - 2 * M) as string[];
    pdf.text(rows, M, y);
    return y + rows.length * size * 1.35;
  };
  const room = (y: number, need: number) => { if (y + need < H - 40) return y; pdf.addPage(); head(); return 84; };
  return { pdf, autoTable, text, wrap, head, end, finish, room, W, H };
}

export async function proposalPdf(doc: ProposalDoc): Promise<Blob> {
  const p = await paper("Proposal for security services", doc);
  p.text("To", M, 86, { size: 8.5, color: MUTED });
  p.text(doc.company, M, 101, { size: 12, bold: true });
  let y = 116;
  for (const t of [doc.contactName && `Attn: ${doc.contactName}`, doc.city].filter(Boolean)) { p.text(t, M, y); y += 13; }
  if (doc.validUntil) p.text(`Valid until ${dateText(doc.validUntil)}`, p.W - M, 101, { right: true });
  const sites = doc.lines.some((l) => l.site_name.trim());
  const right = { halign: "right" as const };
  p.autoTable(p.pdf, {
    startY: y + 6, margin: { left: M, right: M, top: 76 }, willDrawPage: p.head,
    head: [["Role", ...(sites ? ["Site"] : []), "People", "Duty", "Rate per person", "Amount per month"]],
    body: doc.lines.map((l) => [ascii(`${l.designation_label}${l.notes ? `\n${l.notes}` : ""}`), ...(sites ? [ascii(l.site_name || "-")] : []),
      String(l.quantity), `${l.shift_hours} hours`, rs(l.billing_rate), rs(Math.round(l.quantity * l.billing_rate * 100) / 100)]),
    foot: [[{ content: "Total per month, before GST", colSpan: sites ? 5 : 4 }, { content: rs(proposalTotal(doc.lines)), styles: right }]],
    showFoot: "lastPage",
    styles: { font: "helvetica", fontSize: 9.5, cellPadding: 6 }, headStyles: { fillColor: INK, textColor: GOLD }, footStyles: { fillColor: CREAM, textColor: INK },
    columnStyles: Object.fromEntries([1, 2, 3, 4].map((n) => [n + (sites ? 1 : 0), right])),
    didParseCell: (d) => { if (d.section === "head" && d.column.index > (sites ? 1 : 0)) d.cell.styles.halign = "right"; },
  });
  y = p.wrap("GST is extra as applicable. The full break-up of each rate is in the attached rate structure.", p.end() + 18, 8.5, MUTED);
  if (doc.notes.trim()) y = p.wrap(`Notes: ${doc.notes.trim()}`, y + 8);
  y = p.room(y, 110) + 26;
  p.text("For Radiant Guard Services Pvt. Ltd.", M, y);
  p.text("Accepted by client", p.W - M, y, { right: true });
  p.text(doc.repName, M, y + 54, { bold: true });
  p.text("Name, signature and stamp", p.W - M, y + 54, { color: MUTED, right: true });
  return p.finish();
}

export async function rateStructurePdf(doc: ProposalDoc, roles: RoleCompare[]): Promise<Blob> {
  const p = await paper("Rate structure", doc);
  p.text(doc.company, M, 90, { size: 12, bold: true });
  p.text("Per person per month, before GST", M, 105, { color: MUTED });
  let y = 132;
  for (const r of roles) {
    y = p.room(y, 40 + r.rows.length * 20 > 640 ? 200 : 40 + r.rows.length * 20);
    p.text(`${r.role} - ${r.shiftHours}-hour duty - ${r.quantity} ${r.quantity === 1 ? "person" : "people"}`, M, y, { size: 11, bold: true });
    let last = "";
    p.autoTable(p.pdf, {
      startY: y + 6, margin: { left: M, right: M, top: 76 }, willDrawPage: p.head,
      head: [["Item", { content: "Amount", styles: { halign: "right" } }]],
      body: r.rows.flatMap((row) => {
        const section = !row.total && row.section !== last ? row.section : "";
        if (!row.total) last = row.section;
        const final = row.total && row.name.startsWith("Rate per person");
        const look = row.total ? { fontStyle: "bold" as const, fillColor: final ? CREAM : ([243, 243, 243] as RGB) } : {};
        return [
          ...(section ? [[{ content: ascii(section), colSpan: 2, styles: { fontStyle: "bold" as const, textColor: MUTED, fontSize: 8 } }]] : []),
          [{ content: ascii(row.name === "Total CTC" ? "Total cost" : row.name), styles: look }, { content: rs(row.current), styles: { ...look, halign: "right" as const } }],
        ];
      }),
      styles: { font: "helvetica", fontSize: 9, cellPadding: 4.5 }, headStyles: { fillColor: INK, textColor: GOLD }, columnStyles: { 1: { cellWidth: 130 } },
    });
    y = p.end() + 28;
  }
  return p.finish();
}
