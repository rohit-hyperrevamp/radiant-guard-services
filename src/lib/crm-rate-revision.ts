// Revised-rate letter for an existing client (Sales › Clients › Rate revision): one printable page
// (browser print → "Save as PDF"), a prefilled email and a WhatsApp message. Rates come only from the
// drafted revisions (present vs revised per role) — nothing is invented here.
import { COMPANY_LOGO_URL } from "@/lib/company-documents";
import { COMPANY_ADDRESS, COMPANY_NAME, money } from "@/lib/crm-proposal";

export type RevisionLine = { role: string; shiftHours: number; quantity: number; present: number; revised: number };
export type RevisionDoc = {
  client: string;
  contractCode: string;
  effectiveFrom: string; // ISO date
  repName: string;
  lines: RevisionLine[];
};

export type RateRevisionStatus = "asked" | "drafting" | "sent" | "changes" | "accepted" | "submitted" | "approved" | "refused" | "cancelled";
export const REVISION_OPEN: RateRevisionStatus[] = ["asked", "drafting", "sent", "changes", "accepted", "submitted"];
/** Drafts can be changed while the revision is with the rep (not with the client's answer recorded as accepted, nor with leadership). */
export const REVISION_DRAFTABLE: RateRevisionStatus[] = ["drafting", "sent", "changes"];

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dateText = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : "";
const shift = (h: number) => `${h}-hour duty`;

export function revisionTotals(lines: RevisionLine[]) {
  const present = lines.reduce((t, l) => t + l.present * l.quantity, 0);
  const revised = lines.reduce((t, l) => t + l.revised * l.quantity, 0);
  return { present: Math.round(present * 100) / 100, revised: Math.round(revised * 100) / 100 };
}

export function revisionHtml(doc: RevisionDoc, logoUrl = COMPANY_LOGO_URL): string {
  const t = revisionTotals(doc.lines);
  const rows = doc.lines.map((l) => `<tr><td>${esc(l.role)}<div class="s">${esc(shift(l.shiftHours))}</div></td><td class="n">${l.quantity}</td>
    <td class="n">${esc(money(l.present))}</td><td class="n"><b>${esc(money(l.revised))}</b></td><td class="n">${esc(money(l.revised - l.present))}</td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Revised rates — ${esc(doc.client)}</title><style>
  @page{size:A4;margin:16mm} body{font:12px/1.5 Arial,sans-serif;color:#111} h1{font-size:18px;margin:18px 0 4px}
  .head{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #111;padding-bottom:8px}
  .head img{height:46px} .co{text-align:right;font-size:11px} table{width:100%;border-collapse:collapse;margin-top:12px}
  th,td{border:1px solid #bbb;padding:6px 8px;text-align:left;vertical-align:top} th{background:#f2f2f2;font-size:11px}
  .n{text-align:right;white-space:nowrap} .s{color:#555;font-size:10px} tfoot td{font-weight:bold;background:#fafafa}
  .note{margin-top:14px;font-size:11px;color:#333}</style></head><body>
  <div class="head"><img src="${esc(logoUrl)}" alt=""><div class="co"><b>${esc(COMPANY_NAME)}</b><br>${esc(COMPANY_ADDRESS)}</div></div>
  <h1>Revised rates</h1>
  <div>To: <b>${esc(doc.client)}</b> · Contract ${esc(doc.contractCode)}</div>
  <div>Revised rates apply from <b>${esc(dateText(doc.effectiveFrom))}</b> · Date: ${esc(dateText(new Date().toISOString()))}</div>
  <table><thead><tr><th>Designation</th><th class="n">People</th><th class="n">Present rate / person / month</th><th class="n">Revised rate / person / month</th><th class="n">Change</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td>Total per month (before GST)</td><td></td><td class="n">${esc(money(t.present))}</td><td class="n">${esc(money(t.revised))}</td><td class="n">${esc(money(t.revised - t.present))}</td></tr></tfoot></table>
  <p class="note">GST extra as applicable. Please confirm your acceptance, or let us know the changes you would like.</p>
  <p class="note">Regards,<br>${esc(doc.repName)}<br>${esc(COMPANY_NAME)}</p></body></html>`;
}

export async function printRevision(doc: RevisionDoc): Promise<void> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  const d = frame.contentDocument!;
  d.open();
  d.write(revisionHtml(doc, new URL(COMPANY_LOGO_URL, window.location.origin).toString()));
  d.close();
  await new Promise((r) => setTimeout(r, 50));
  await Promise.all(Array.from(d.images).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 60_000);
}

function revisionText(doc: RevisionDoc): string[] {
  const t = revisionTotals(doc.lines);
  return [
    "Dear Sir/Madam,",
    "",
    `Please find our revised rates for contract ${doc.contractCode}, applicable from ${dateText(doc.effectiveFrom)} (PDF attached):`,
    ...doc.lines.map((l) => `- ${l.quantity} × ${l.role} (${shift(l.shiftHours)}): ${money(l.present)} → ${money(l.revised)} per person per month`),
    "",
    `Total per month (before GST): ${money(t.present)} → ${money(t.revised)}`,
    "",
    "Please confirm your acceptance, or let us know the changes you would like.",
    "",
    "Regards,",
    doc.repName,
    COMPANY_NAME,
  ];
}

export function revisionMailto(doc: RevisionDoc, to: string): string {
  const subject = `Revised rates from ${dateText(doc.effectiveFrom)} — ${doc.client} (${doc.contractCode})`;
  return `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(revisionText(doc).join("\n"))}`;
}

export function revisionWhatsApp(doc: RevisionDoc, phone: string): string | null {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 11) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(revisionText(doc).filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n"))}`;
}
