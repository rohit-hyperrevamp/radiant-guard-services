// Client proposal document: one printable A4 page (browser print → "Save as PDF", vector text,
// like the app's other document exports) and a prefilled email. There is no mail server, so the
// rep downloads the PDF, the email opens in their own mail app, and the app records "sent".
import { runExport } from "@/lib/export-progress";
import { COMPANY_LOGO_URL } from "@/lib/company-documents";

export const COMPANY_NAME = "Radiant Guard Services Pvt. Ltd.";
export const COMPANY_ADDRESS = "818, Clover Hills Plaza, NIBM Road, Kondhwa, Pune - 411048";

export type ProposalLine = {
  designation_label: string;
  site_name: string;
  quantity: number;
  shift_hours: number;
  billing_rate: number;
  notes?: string;
};

export type ProposalDoc = {
  quoteNo: string;
  version: number;
  date: string; // ISO date
  validUntil: string | null;
  company: string;
  contactName: string;
  city: string;
  notes: string;
  repName: string;
  lines: ProposalLine[];
};

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const money = (n: number) => "Rs " + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const dateText = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : "";

export function proposalTotal(lines: ProposalLine[]): number {
  return Math.round(lines.reduce((t, l) => t + (Number(l.quantity) || 0) * (Number(l.billing_rate) || 0), 0) * 100) / 100;
}

/** Self-contained HTML for one proposal (all values escaped). */
export function proposalHtml(doc: ProposalDoc, logoUrl = COMPANY_LOGO_URL): string {
  const total = proposalTotal(doc.lines);
  const showSite = doc.lines.some((l) => (l.site_name ?? "").trim() !== "");
  const rows = doc.lines.map((l, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${esc(l.designation_label)}${l.notes ? `<div class="sub">${esc(l.notes)}</div>` : ""}</td>
      ${showSite ? `<td>${esc(l.site_name || "—")}</td>` : ""}
      <td class="num">${esc(l.quantity)}</td>
      <td class="num">${esc(l.shift_hours)} hrs</td>
      <td class="num">${money(l.billing_rate)}</td>
      <td class="num">${money((Number(l.quantity) || 0) * (Number(l.billing_rate) || 0))}</td>
    </tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Proposal ${esc(doc.quoteNo)} v${esc(doc.version)} — ${esc(doc.company)}</title>
<style>
@page{size:A4;margin:16mm 14mm}
*{box-sizing:border-box}
body{font:10.5pt/1.45 Arial,Helvetica,sans-serif;color:#111;margin:0}
.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:8pt;margin-bottom:12pt}
.head img{height:38pt}
.co{text-align:right;font-size:9pt;color:#333}
.co b{font-size:11pt;color:#111}
h1{font-size:15pt;margin:0 0 2pt}
.meta{display:flex;justify-content:space-between;gap:12pt;margin:8pt 0 12pt;font-size:9.5pt}
table{width:100%;border-collapse:collapse;font-size:9.5pt}
th,td{border:0.6pt solid #999;padding:4pt 5pt;vertical-align:top;text-align:left}
th{background:#f1f1f1}
.num{text-align:right;white-space:nowrap}
.sub{color:#555;font-size:8.5pt}
tfoot td{font-weight:bold}
.notes{margin-top:10pt;font-size:9.5pt;white-space:pre-wrap}
.terms{margin-top:12pt;font-size:8.5pt;color:#444}
.sign{margin-top:28pt;display:flex;justify-content:space-between;font-size:9.5pt}
</style></head><body>
<div class="head"><img src="${esc(logoUrl)}" alt=""><div class="co"><b>${esc(COMPANY_NAME)}</b><br>${esc(COMPANY_ADDRESS)}</div></div>
<h1>Proposal for security services</h1>
<div class="meta">
  <div><b>To:</b> ${esc(doc.company)}${doc.contactName ? `<br>Attn: ${esc(doc.contactName)}` : ""}${doc.city ? `<br>${esc(doc.city)}` : ""}</div>
  <div style="text-align:right"><b>Ref:</b> ${esc(doc.quoteNo)} (version ${esc(doc.version)})<br><b>Date:</b> ${esc(dateText(doc.date))}${doc.validUntil ? `<br><b>Valid until:</b> ${esc(dateText(doc.validUntil))}` : ""}</div>
</div>
<table>
  <thead><tr><th>#</th><th>Designation</th>${showSite ? "<th>Site</th>" : ""}<th class="num">People</th><th class="num">Shift</th><th class="num">Rate / person / month</th><th class="num">Amount / month</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td colspan="${showSite ? 6 : 5}" class="num">Total per month (before GST)</td><td class="num">${money(total)}</td></tr></tfoot>
</table>
${doc.notes ? `<div class="notes"><b>Notes:</b> ${esc(doc.notes)}</div>` : ""}
<div class="terms">GST extra as applicable.</div>
<div class="sign"><div>For <b>${esc(COMPANY_NAME)}</b><br><br><br>${esc(doc.repName)}</div><div style="text-align:right">Accepted by client<br><br><br>Name, signature &amp; stamp</div></div>
</body></html>`;
}

/** Prints the proposal through a hidden frame; the browser's "Save as PDF" makes the file. */
export const printProposal = (doc: ProposalDoc) =>
  runExport({ title: "Proposal", kind: "print" }, async (progress) => {
    await progress.step("Preparing the pages");
    await printProposalPages(doc);
  });

async function printProposalPages(doc: ProposalDoc): Promise<void> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  const d = frame.contentDocument!;
  d.open();
  d.write(proposalHtml(doc, new URL(COMPANY_LOGO_URL, window.location.origin).toString()));
  d.close();
  await new Promise((r) => setTimeout(r, 50));
  await Promise.all(Array.from(d.images).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 60_000);
}

/** mailto: link with subject and body filled in (the rep attaches the PDF). */
export function proposalMailto(doc: ProposalDoc, to: string): string {
  const total = proposalTotal(doc.lines);
  const subject = `Proposal for security services — ${doc.company} (${doc.quoteNo} v${doc.version})`;
  const lines = doc.lines.map((l) => `- ${l.quantity} × ${l.designation_label}${l.site_name ? ` at ${l.site_name}` : ""}, ${l.shift_hours}-hour shift: ${money(l.billing_rate)} per person per month`);
  const body = [
    `Dear ${doc.contactName || "Sir/Madam"},`,
    "",
    "Thank you for your time. Please find our proposal attached (PDF).",
    "",
    ...lines,
    "",
    `Total per month (before GST): ${money(total)}`,
    doc.validUntil ? `Valid until: ${dateText(doc.validUntil)}` : "",
    "",
    "Please let us know if you would like any changes.",
    "",
    "Regards,",
    doc.repName,
    COMPANY_NAME,
  ].filter((l, i, all) => !(l === "" && all[i - 1] === ""));
  return `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.join("\n"))}`;
}

/** wa.me link to the client's phone with the proposal summary ready to send (the rep attaches the PDF and presses send). */
export function proposalWhatsApp(doc: ProposalDoc, phone: string): string | null {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 11) return null;
  const total = proposalTotal(doc.lines);
  const lines = doc.lines.map((l) => `• ${l.quantity} × ${l.designation_label}${l.site_name ? ` at ${l.site_name}` : ""}, ${l.shift_hours}-hour shift: ${money(l.billing_rate)} per person per month`);
  const text = [
    `Dear ${doc.contactName || "Sir/Madam"},`,
    `Our proposal for security services (${doc.quoteNo} v${doc.version}):`,
    ...lines,
    `Total per month (before GST): ${money(total)}`,
    doc.validUntil ? `Valid until: ${dateText(doc.validUntil)}` : "",
    "The PDF is attached. Please let us know if you would like any changes.",
    `${doc.repName} — ${COMPANY_NAME}`,
  ].filter(Boolean).join("\n");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
