import type { jsPDF } from "jspdf";
import logo from "@/assets/radiant-logo-v2.png";
import { transportFileUrl } from "@/lib/transport";
import { historyTotals, type HistoryDay } from "@/lib/spend-history";
import type { ExportExtraOption, ExportRequestPayload } from "@/lib/csv-export";
import type { ExportProgress } from "@/lib/export-progress";
import { saveFile } from "@/lib/save-file";

export type HistoryPdfPerson = {
  name: string;
  code: string | null;
  kind: string; // "Driver" / "Field officer" / "Office"
  days: HistoryDay[];
};

type RGB = [number, number, number];
const INK: RGB = [17, 17, 17];
const GOLD: RGB = [201, 165, 76];
const BLUE: RGB = [22, 119, 242];
const MUTED: RGB = [118, 118, 118];
const SOFT: RGB = [243, 243, 243];

// jsPDF's built-in fonts have no ₹ sign; "Rs" keeps amounts readable everywhere.
const rs = (n: number) => `Rs ${n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const km = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km`;
const dateLabel = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const timeOf = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "";
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");
const ascii = (s: string) => s.replace(/₹/g, "Rs ").replace(/[–—]/g, "-").replace(/→/g, "->").replace(/·/g, "-").replace(/[^\x20-\x7E\n]/g, "");

/** Draws an image (any size, any type the browser can open) into a small JPEG data URL. */
async function shrinkImage(src: string, maxSide: number, background = "#ffffff"): Promise<{ data: string; w: number; h: number } | null> {
  try {
    const res = await fetch(src);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) return null;
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    return { data: canvas.toDataURL("image/jpeg", 0.72), w, h };
  } catch {
    return null;
  }
}

const MAX_PROOF_PHOTOS = 120;

/**
 * Expense & travel history PDF: Radiant header, totals, then each person day by day (expenses, trips,
 * travel, visits) and finally every proof photo with its caption. Files that are not photos (PDF bills)
 * are listed so nothing is silently missing.
 */
type DocCtx = {
  doc: jsPDF; autoTable: typeof import("jspdf-autotable").default; W: number; H: number; M: number;
  header: () => void; footer: () => void; newPage: () => number;
};

async function startDoc(title: string, subtitle: string, section: string, orientation: "portrait" | "landscape" = "portrait", module = "Transport"): Promise<DocCtx> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation, unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 32;
  const logoImg = await shrinkImage(logo, 160, "#111111");
  const header = () => {
    doc.setFillColor(...INK);
    doc.rect(0, 0, W, 58, "F");
    if (logoImg) doc.addImage(logoImg.data, "JPEG", M, 7, 44, 44);
    doc.setTextColor(...GOLD);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text("RADIANT GUARD SERVICES", M + 54, 27);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(190, 190, 190);
    doc.text(ascii(`${module}  ·  ${section}`), M + 54, 41);
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(ascii(title), W - M, 27, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...GOLD);
    doc.text(ascii(subtitle), W - M, 41, { align: "right" });
    doc.setDrawColor(...GOLD);
    doc.setLineWidth(1.5);
    doc.line(0, 58, W, 58);
  };
  const footer = () => {
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setFontSize(7.5);
      doc.setTextColor(...MUTED);
      doc.text(`Radiant Guard Services Pvt. Ltd. · Generated ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`, M, H - 16);
      doc.text(`Page ${i} of ${n}`, W - M, H - 16, { align: "right" });
    }
  };
  const newPage = () => { doc.addPage(); header(); return 76; };
  header();
  return { doc, autoTable, W, H, M, header, footer, newPage };
}

export type ProofRef = { caption: string; value: string };

/** "Proof photos" pages: two photos per row, each with its caption; non-photos are listed by name. */
async function appendProofPages(ctx: DocCtx, proofs: ProofRef[], progress?: ExportProgress) {
  if (!proofs.length) return;
  const { doc, W, H, M } = ctx;
  let y = ctx.newPage();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...INK);
  doc.text("Proof photos", M, y + 4);
  doc.setFont("helvetica", "normal");
  y += 18;
  const notPhotos: string[] = [];
  const cw = (W - 2 * M - 14) / 2;
  const ch = Math.min(250, (H - 120) / 2);
  let col = 0;
  const take = proofs.slice(0, MAX_PROOF_PHOTOS);
  for (let i = 0; i < take.length; i++) {
    await progress?.step("Adding proof photos", { done: i, total: take.length });
    const url = await transportFileUrl(take[i].value).catch(() => null);
    const img = url ? await shrinkImage(url, 900) : null;
    if (!img) { notPhotos.push(take[i].caption); continue; }
    if (col === 0 && y + ch + 20 > H - 30) y = ctx.newPage();
    const x = M + col * (cw + 14);
    const s = Math.min(cw / img.w, (ch - 18) / img.h);
    doc.setFillColor(...SOFT);
    doc.roundedRect(x, y, cw, ch, 6, 6, "F");
    doc.addImage(img.data, "JPEG", x + (cw - img.w * s) / 2, y + 4, img.w * s, img.h * s);
    doc.setFontSize(7);
    doc.setTextColor(...INK);
    doc.text(doc.splitTextToSize(ascii(take[i].caption), cw - 10).slice(0, 2), x + 5, y + ch - 10);
    col = (col + 1) % 2;
    if (col === 0) y += ch + 12;
  }
  if (col === 1) y += ch + 12;
  const missing = [...notPhotos, ...proofs.slice(MAX_PROOF_PHOTOS).map((p) => p.caption)];
  if (missing.length) {
    if (y > H - 80) y = ctx.newPage();
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    const lines = doc.splitTextToSize(ascii(`Open these in the portal (PDF files, or more than ${MAX_PROOF_PHOTOS} photos): ${missing.join("; ")}`), W - 2 * M);
    doc.text(lines, M, y + 10);
  }
}

/**
 * Any Transport register as a branded PDF table; with `includeProofs` every row's proof files follow as
 * captioned photos (insurance copies, PUC certificates, service photos, toll screenshots, bills…).
 */
export async function downloadProofRegisterPdf(opts: {
  title: string;
  subtitle: string;
  fileName: string;
  head: string[];
  rows: { cells: (string | number)[]; caption: string; proofs: { label: string; value: string }[] }[];
  includeProofs: boolean;
  progress?: ExportProgress;
  /** Named at the top of every page; Transport unless said otherwise. */
  module?: string;
  /** Totals printed above the list. */
  summary?: { head: string[]; rows: string[][] };
}): Promise<void> {
  const ctx = await startDoc(opts.title, opts.subtitle, opts.title, "landscape", opts.module);
  if (opts.summary) ctx.autoTable(ctx.doc, { startY: 74, margin: { left: ctx.M, right: ctx.M, top: 76 }, head: [opts.summary.head.map(ascii)], body: opts.summary.rows.map((r) => r.map(ascii)), styles: { fontSize: 8.5, cellPadding: 3.5 }, headStyles: { fillColor: INK, textColor: GOLD } });
  const below = opts.summary ? ((ctx.doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60) + 14 : 74;
  const proofs: ProofRef[] = [];
  ctx.autoTable(ctx.doc, {
    startY: below,
    margin: { left: ctx.M, right: ctx.M, top: 76 },
    head: [[...opts.head.map(ascii), "Proof"]],
    body: opts.rows.map((r) => [...r.cells.map((c) => ascii(String(c ?? ""))), r.proofs.length ? r.proofs.map((p) => p.label).join(", ") : "-"]),
    styles: { fontSize: 7.8, cellPadding: 3.5, valign: "top" },
    headStyles: { fillColor: INK, textColor: GOLD },
    didDrawPage: () => ctx.header(),
  });
  if (opts.includeProofs) {
    for (const r of opts.rows) for (const p of r.proofs) proofs.push({ caption: `${r.caption} · ${p.label}`, value: p.value });
    await appendProofPages(ctx, proofs, opts.progress);
  }
  ctx.footer();
  await opts.progress?.step("Saving the file");
  await saveFile(ctx.doc.output("blob"), opts.fileName);
}

export async function downloadTransportHistoryPdf(opts: {
  title: string;
  periodLabel: string;
  from: string;
  to: string;
  people: HistoryPdfPerson[];
  includeProofs: boolean;
  fileName: string;
  progress?: ExportProgress;
}): Promise<void> {
  const ctx = await startDoc(opts.title, `${opts.periodLabel} · ${dateLabel(opts.from)} to ${dateLabel(opts.to)}`, "Expense & travel history");
  const { doc, autoTable, W, H, M, header } = ctx;
  const newPage = ctx.newPage;
  let y = 78;

  // Summary across everyone in the report.
  const all = opts.people.map((p) => ({ p, t: historyTotals(p.days) }));
  const sum = (k: "spend" | "waiting" | "owed" | "paidBack" | "km") => all.reduce((s, x) => s + x.t[k], 0);
  const tiles: [string, string][] = [
    ["Total spend", rs(sum("spend"))],
    ["Waiting review", rs(sum("waiting"))],
    ["Owed (to pay back)", rs(sum("owed"))],
    ["Paid back", rs(sum("paidBack"))],
    ["Distance", km(sum("km"))],
  ];
  const tw = (W - 2 * M - 4 * 8) / 5;
  tiles.forEach(([label, value], i) => {
    const x = M + i * (tw + 8);
    doc.setFillColor(...(i === 0 ? INK : SOFT));
    doc.roundedRect(x, y, tw, 46, 6, 6, "F");
    doc.setFontSize(7.5);
    doc.setTextColor(...(i === 0 ? GOLD : MUTED));
    doc.text(label, x + 8, y + 15);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11.5);
    doc.setTextColor(...(i === 0 ? ([255, 255, 255] as RGB) : INK));
    doc.text(value, x + 8, y + 34);
    doc.setFont("helvetica", "normal");
  });
  y += 60;

  if (opts.people.length > 1) {
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M, top: 76 },
      head: [["Person", "Type", "Days", "Expenses", "Spend", "Waiting", "Owed", "Paid back", "Distance"]],
      body: all.map(({ p, t }) => [ascii(`${p.name}${p.code ? ` (${p.code})` : ""}`), p.kind, t.days, t.expenseCount, rs(t.spend), rs(t.waiting), rs(t.owed), rs(t.paidBack), km(t.km)]),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: INK, textColor: GOLD },
      didDrawPage: () => header(),
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
  }

  const proofs: { caption: string; value: string }[] = [];

  for (const [personIdx, { p, t }] of all.entries()) {
    await opts.progress?.step("Writing people", { done: personIdx, total: all.length });
    if (y > H - 140) y = newPage();
    doc.setFillColor(...BLUE);
    doc.roundedRect(M, y, W - 2 * M, 30, 6, 6, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(ascii(`${p.name}${p.code ? `  ·  ${p.code}` : ""}  ·  ${p.kind}`), M + 10, y + 19);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text(ascii(`Spend ${rs(t.spend)}  ·  Owed ${rs(t.owed)}  ·  ${km(t.km)}  ·  ${t.tripCount} trips  ·  ${t.visitCount} visits`), W - M - 10, y + 19, { align: "right" });
    y += 40;

    for (const d of p.days) {
      const body: string[][] = [];
      for (const e of d.expenses) {
        const n = e.proofs.length;
        body.push([
          hhmm(e.entry_time),
          ascii(`${e.label} · ${e.vehicle}`),
          ascii([e.detail, e.where, e.reject_reason ? `Rejected: ${e.reject_reason}` : ""].filter(Boolean).join("\n")),
          e.km ? km(e.km) : "",
          e.amount_known ? rs(e.amount) : "Rate not set",
          ascii(`${e.payment}\n${e.status_label}`),
          n ? `${n} photo${n === 1 ? "" : "s"}` : "",
        ]);
        for (const pr of e.proofs) proofs.push({ caption: ascii(`${p.name} · ${dateLabel(d.date)} ${hhmm(e.entry_time)} · ${e.label} ${e.amount_known ? rs(e.amount) : ""} · ${pr.label}`), value: pr.value });
      }
      for (const tr of d.trips) {
        body.push([
          [hhmm(tr.start_time), hhmm(tr.end_time)].filter(Boolean).join("-"),
          ascii(`Trip · ${tr.vehicle}`),
          ascii(`${tr.from || "-"} -> ${tr.to || "-"}\n${tr.purpose}${tr.decline_reason ? `\nDeclined: ${tr.decline_reason}` : ""}`),
          tr.km != null ? km(tr.km) : "",
          "",
          ascii(tr.status),
          "",
        ]);
      }
      for (const tv of d.travel) {
        body.push([
          [timeOf(tv.started_at), timeOf(tv.ended_at)].filter(Boolean).join("-"),
          ascii(`Own travel · ${tv.vehicle_type}`),
          ascii([tv.kind === "tracked" ? "GPS tracked" : "Entered by hand", tv.note].filter(Boolean).join("\n")),
          km(tv.km),
          "",
          "",
          tv.proof_path ? "1 photo" : "",
        ]);
        if (tv.proof_path) proofs.push({ caption: ascii(`${p.name} · ${dateLabel(d.date)} · Travel ${km(tv.km)} · Odometer`), value: tv.proof_path });
      }
      for (const v of d.visits) {
        body.push([
          [timeOf(v.check_in_at), timeOf(v.check_out_at)].filter(Boolean).join("-"),
          "Client visit",
          ascii([v.place, v.purpose, v.outcome].filter(Boolean).join("\n")),
          "", "", "", "",
        ]);
      }
      autoTable(doc, {
        startY: y,
        margin: { left: M, right: M, top: 76 },
        head: [[{ content: ascii(`${dateLabel(d.date)}   ·   Spend ${rs(d.spend)}   ·   ${km(d.km)}`), colSpan: 7, styles: { fillColor: SOFT, textColor: INK, fontStyle: "bold" } }],
          ["Time", "What", "Details / where", "Km", "Amount", "Paid by / status", "Proof"]],
        body,
        styles: { fontSize: 7.8, cellPadding: 3.5, valign: "top" },
        headStyles: { fillColor: INK, textColor: [255, 255, 255], fontSize: 7.8 },
        columnStyles: { 0: { cellWidth: 58 }, 1: { cellWidth: 92 }, 2: { cellWidth: "auto" }, 3: { cellWidth: 46, halign: "right" }, 4: { cellWidth: 62, halign: "right" }, 5: { cellWidth: 74 }, 6: { cellWidth: 44 } },
        didDrawPage: () => header(),
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 12;
    }
    if (!p.days.length) {
      doc.setFontSize(9);
      doc.setTextColor(...MUTED);
      doc.text("Nothing recorded in this period.", M, y + 10);
      y += 24;
    }
  }

  if (opts.includeProofs) await appendProofPages(ctx, proofs, opts.progress);

  ctx.footer();
  await opts.progress?.step("Saving the file");
  await saveFile(doc.output("blob"), opts.fileName);
}

/**
 * Export chooser extras for a Transport register: the normal PDF is labelled "without proofs" and a
 * second PDF adds every proof photo. Pass to `downloadCsv(…, extra)`.
 */
export function proofExportChoice(opts: {
  title: string;
  subtitle: string;
  fileBase: string;
  head: string[];
  rows: () => { cells: (string | number)[]; caption: string; proofs: { label: string; value: string }[] }[];
}): Pick<ExportRequestPayload, "extraOptions" | "labels"> {
  const option: ExportExtraOption = {
    key: "pdf_proofs",
    title: "PDF with proof photos",
    desc: "The list followed by every attached photo",
    icon: "pdf",
    run: (progress) => downloadProofRegisterPdf({
      title: opts.title, subtitle: opts.subtitle, fileName: `${opts.fileBase}-with-proofs.pdf`,
      head: opts.head, rows: opts.rows(), includeProofs: true, progress,
    }),
  };
  return {
    labels: { pdf: { title: "PDF without proofs", desc: "Just the list, printable" } },
    extraOptions: [option],
  };
}
