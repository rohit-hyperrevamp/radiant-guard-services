// Rate revision › Send to client: the client's comparison of the present rate vs the revised rate, line by line
// (Current | Revised | Difference) for every drafted role, plus the monthly total. Billing side only (what the
// client pays) — amounts come straight from the saved lines and the one billing formula (contractBillingTotals),
// nothing is invented or rounded here. Also the default (editable) email text.
import { contractBillingTotals, type ContractBillingInput } from "./contract-rate-display";
import { isBillingAddOn, isMgmtFeeLine, isRelieverLine } from "./contract-billing-addons";
import { mergePayItems } from "./pay-item-names";

type Line = { name?: unknown; amount?: unknown };
export type CompareRow = {
  section: string;
  name: string;
  current: number;
  revised: number;
  diff: number;
  total?: boolean;
};
export type RoleCompare = {
  role: string;
  shiftHours: number;
  quantity: number;
  rows: CompareRow[];
  current: number; // per person per month
  revised: number;
};

const p2 = (n: number) => Math.round(n * 100) / 100;
const named = (lines: Line[] | undefined) =>
  (lines ?? []).map((l) => ({ name: String(l?.name ?? ""), amount: l?.amount }));

function section(name: string, cur: Line[], rev: Line[]): CompareRow[] {
  const a = mergePayItems(named(cur));
  const b = mergePayItems(named(rev));
  const names = Array.from(new Set([...a, ...b].map((x) => x.name)));
  return names.map((n) => {
    const current = p2(a.find((x) => x.name === n)?.amount ?? 0);
    const revised = p2(b.find((x) => x.name === n)?.amount ?? 0);
    return { section: name, name: n, current, revised, diff: p2(revised - current) };
  });
}

const total = (
  sectionName: string,
  name: string,
  current: number,
  revised: number,
): CompareRow => ({
  section: sectionName,
  name,
  current: p2(current),
  revised: p2(revised),
  diff: p2(revised - current),
  total: true,
});

/** One role: earnings, employer contributions, reliever / management fee, and each total, current vs revised. */
export function compareRoleBilling(
  role: string,
  shiftHours: number,
  quantity: number,
  current: ContractBillingInput,
  revised: ContractBillingInput,
): RoleCompare {
  const earn = (r: ContractBillingInput) => [
    ...r.components,
    ...(r.benefits ?? []).filter((l) => !isBillingAddOn(l)),
  ];
  const er = (r: ContractBillingInput) =>
    (r.employerContributions ?? []).filter((l) => !isBillingAddOn(l));
  const addOns = (r: ContractBillingInput) => [
    ...(r.benefits ?? []),
    ...(r.employerContributions ?? []),
  ];
  const tc = contractBillingTotals(current);
  const tr = contractBillingTotals(revised);
  const rows: CompareRow[] = [
    ...section("Earnings", earn(current), earn(revised)),
    total("Earnings", "Gross wages", tc.gross, tr.gross),
    ...section("Employer contributions", er(current), er(revised)),
    total("Employer contributions", "Total CTC", tc.ctc, tr.ctc),
  ];
  const rel = section(
    "Charges",
    addOns(current).filter(isRelieverLine),
    addOns(revised).filter(isRelieverLine),
  );
  const fee = section(
    "Charges",
    addOns(current).filter(isMgmtFeeLine),
    addOns(revised).filter(isMgmtFeeLine),
  );
  rows.push(...rel, ...fee);
  rows.push(total("Charges", "Rate per person per month", tc.final, tr.final));
  return { role, shiftHours, quantity, rows, current: tc.final, revised: tr.final };
}

export function compareTotals(roles: RoleCompare[]) {
  const current = p2(roles.reduce((t, r) => t + r.current * r.quantity, 0));
  const revised = p2(roles.reduce((t, r) => t + r.revised * r.quantity, 0));
  return {
    current,
    revised,
    diff: p2(revised - current),
    pct: current ? p2(((revised - current) / current) * 100) : 0,
  };
}

const money = (n: number) =>
  `Rs ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const longDate = (iso: string) =>
  iso
    ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";

/** Default email — the rep edits it freely before sending. */
export function defaultRevisionEmail(input: {
  client: string;
  contractCode: string;
  effectiveFrom: string;
  reason: string;
  repName: string;
  roles: RoleCompare[];
  noticeCount: number;
}): { subject: string; body: string } {
  const t = compareTotals(input.roles);
  const subject = `Revised rates from ${longDate(input.effectiveFrom)} — ${input.client} (${input.contractCode})`;
  const lines = [
    "Dear Sir/Madam,",
    "",
    `Greetings from Radiant Guard Services.`,
    "",
    `This is to inform you that the rates for our services under contract ${input.contractCode} are being revised with effect from ${longDate(input.effectiveFrom)}.`,
    input.reason ? `Reason for the revision: ${input.reason}` : "",
    "",
    "Revised rate per person per month (before GST):",
    ...input.roles.map(
      (r) =>
        `- ${r.role} (${r.shiftHours}-hour duty, ${r.quantity} ${r.quantity === 1 ? "person" : "people"}): ${money(r.current)} → ${money(r.revised)}`,
    ),
    "",
    `Total per month (before GST): ${money(t.current)} → ${money(t.revised)} (difference ${money(t.diff)}).`,
    "",
    "Attached:",
    "1. Rate comparison — current rate, revised rate and the difference, line by line.",
    input.noticeCount > 0
      ? `2. Notification${input.noticeCount === 1 ? "" : "s"} of the statutory / government change (${input.noticeCount} document${input.noticeCount === 1 ? "" : "s"}).`
      : "",
    "",
    "Kindly confirm your acceptance of the revised rates, or let us know if you would like to discuss any change.",
    "",
    "Regards,",
    input.repName,
    "Radiant Guard Services Pvt. Ltd.",
  ];
  return {
    subject,
    body: lines
      .filter((l, i, a) => !(l === "" && a[i - 1] === "") && l !== undefined)
      .join("\n")
      .replace(/\n{3,}/g, "\n\n"),
  };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
/** Plain-text email body → simple HTML (paragraphs, line breaks, "- " bullets kept as lines). */
export function emailBodyHtml(body: string): string {
  return `<div style="font:14px/1.55 Arial,sans-serif;color:#111">${body
    .split(/\n{2,}/)
    .map((para) => `<p style="margin:0 0 12px">${esc(para).replace(/\n/g, "<br>")}</p>`)
    .join("")}</div>`;
}

/** Comma / space / semicolon separated addresses → clean list (invalid ones returned separately). */
export function parseEmails(text: string): { ok: string[]; bad: string[] } {
  const ok: string[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const e = raw.trim().toLowerCase();
    if (!e) continue;
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) {
      if (!ok.includes(e)) ok.push(e);
    } else bad.push(raw.trim());
  }
  return { ok, bad };
}
