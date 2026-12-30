// What a client reads about a proposal: the standard email and the WhatsApp text. The two PDFs are made in proposal-pdf.ts.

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

export const money = (n: number) => "Rs " + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const dateText = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : "";

export function proposalTotal(lines: ProposalLine[]): number {
  return Math.round(lines.reduce((t, l) => t + (Number(l.quantity) || 0) * (Number(l.billing_rate) || 0), 0) * 100) / 100;
}

/** The standard email to the client (the sales person may edit it before sending). */
export function proposalEmail(doc: ProposalDoc): { subject: string; body: string } {
  const lines = doc.lines.map((l) => `- ${l.quantity} × ${l.designation_label}${l.site_name ? ` at ${l.site_name}` : ""}, ${l.shift_hours}-hour duty: ${money(l.billing_rate)} per person per month`);
  const body = [
    `Dear ${doc.contactName || "Sir/Madam"},`,
    "",
    `Thank you for your time. We are pleased to share our proposal for security services at ${doc.company}.`,
    "",
    ...lines,
    "",
    `Total per month (before GST): ${money(proposalTotal(doc.lines))}`,
    doc.validUntil ? `Valid until: ${dateText(doc.validUntil)}` : "",
    "",
    "Attached are two documents:\n1. Proposal\n2. Rate structure, with the full break-up for each role",
    "",
    "Please reply with your approval, or tell us what you would like changed.",
    "",
    "Regards,",
    doc.repName,
    COMPANY_NAME,
  ].filter((l, i, all) => !(l === "" && all[i - 1] === ""));
  return { subject: `Proposal for security services - ${doc.company} (${doc.quoteNo}${doc.version > 1 ? `, revised v${doc.version}` : ""})`, body: body.join("\n") };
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
    "The proposal and the rate structure are attached. Please let us know if you would like any changes.",
    `${doc.repName} — ${COMPANY_NAME}`,
  ].filter(Boolean).join("\n");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
