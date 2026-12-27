// Every "!" in Radiant speaks through this file: what is happening, why, and what to do.
// Pure functions, no guesses: a reason is returned only when the rule behind it is known;
// otherwise null, so no "!" is drawn.
import { EXTRA_DUTY_COMPONENT_RE, esiCeilingDecision } from "@/lib/payroll-calc";

export type Why = {
  /** What the person sees, in one line. */
  title: string;
  /** Why it is so. Several lines = several reasons. */
  why: string | string[];
  /** What to do about it; omit when nothing is needed. */
  fix?: string;
  /** info = correct by rule, warn = check it, stop = blocks work. */
  tone?: "info" | "warn" | "stop";
  /** Short labelled facts under the reason ("Where it comes from"). */
  facts?: { label: string; text: string }[];
  /** Words before `fix`; "What to do" when omitted. */
  fixLabel?: string;
};

type Line = { name: string; amount?: number | string | null; capAmount?: unknown };
const inr = (n: number) => `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const amt = (l: Line | undefined) => Number(l?.amount) || 0;
export const ESIC_RE = /\besic?\b|state\s*insurance/i;
const PF_RE = /\be?pf\b|provident/i;
const PT_RE = /professional\s*tax|\bpt\b/i;
const LWF_RE = /\blwf\b|labour\s*welfare/i;

const nice = (keys: string[]) => keys.map((k) => (k.length <= 3 ? k.toUpperCase() : k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()))).join(" + ");

/** ESIC is ₹0 because the wage tested is above the limit; null when the limit is not the cause. */
export function whyEsicLimit(a: {
  deductions: Line[];
  employerContributions: Line[];
  /** Contract rate lines and what was earned; the same list on the contract screen. */
  rateLines: Line[];
  earnedLines?: Line[];
}): Why | null {
  const earnedAll = a.earnedLines ?? a.rateLines;
  const earned = earnedAll.filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name));
  const gross = Math.round(earned.reduce((s, c) => s + amt(c), 0) * 100) / 100;
  const d = esiCeilingDecision({
    deductions: a.deductions as never,
    employerContributions: a.employerContributions as never,
    rateComponents: a.rateLines as never,
    earnedComponents: earned as never,
    earnedGrossExcludingEd: gross,
    savedContractOnly: true,
  });
  if (!d.above || !d.hasSavedCeiling) return null;
  const onParts = d.testedOn.length > 0;
  return {
    title: "ESIC is ₹0 because of the ESIC limit",
    why: [
      `ESIC applies only up to ${inr(d.ceiling)} a month. Here Radiant checks ${onParts ? nice(d.testedOn) : "the full gross"}, which is ${inr(d.tested)}.`,
      "The limit is for salary only. Billing can still show ESIC, because the client pays the agreed rate.",
    ],
    fix: onParts
      ? "Nothing to do if the pay is correct."
      : "If this client's ESIC limit should be checked on Basic + DA only, tell the system team the client code and designation. They will correct it.",
    tone: "info",
  };
}

/** A ₹0 deduction / employer line on a payslip whose contract has that line. */
export function whyPayLineZero(a: {
  names: string[];
  side: "deductions" | "employerContributions";
  contract: { components: Line[]; deductions: Line[]; employerContributions: Line[] };
  wages: { components: Line[]; earnedGross: number };
}): Why | null {
  const label = a.names.join(" ");
  const onContract = a.contract[a.side].find((l) => a.names.includes(l.name));
  if (!onContract) return null;
  if (!(a.wages.earnedGross > 0)) {
    return { title: "No pay this month", why: "There are no paid duties for this person in this period, so nothing is deducted.", fix: "Check the attendance if this person worked.", tone: "info" };
  }
  const regular = a.wages.components.filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name)).reduce((s, c) => s + amt(c), 0);
  if (PT_RE.test(label)) return null; // depends on state slab, gender and other sites: see the payslip details
  if (!(regular > 0)) {
    return { title: "Only extra duty this month", why: "This line has only Extra Duty (OT). PF, ESIC and other contributions are worked out on regular duties.", fix: "If this person did regular duties here, correct the attendance.", tone: "info" };
  }
  if (ESIC_RE.test(label)) {
    return whyEsicLimit({ deductions: a.contract.deductions, employerContributions: a.contract.employerContributions, rateLines: a.contract.components, earnedLines: a.wages.components });
  }
  if (LWF_RE.test(label) && amt(onContract) > 0) {
    return { title: "Labour Welfare Fund is not due this month", why: "It is taken only in the months set for the state, for example June and December.", tone: "info" };
  }
  if (PF_RE.test(label) || amt(onContract) > 0) {
    return amt(onContract) > 0 ? null : { title: "This line is ₹0 on the contract", why: "The salary structure of this designation has this line with no amount.", fix: "Set the amount or formula in the contract's salary structure.", tone: "warn" };
  }
  return { title: "This line is ₹0 on the contract", why: "The salary structure of this designation has this line with no amount.", fix: "Set the amount or formula in the contract's salary structure.", tone: "warn" };
}

export const whyNotOnContract = (designation: string, onContract?: string[]): Why => ({
  title: `"${designation}" is not on this client's contract`,
  why: [
    "There is no rate for it, so it cannot be paid or billed.",
    ...(onContract?.length ? [`The contract has: ${onContract.join(", ")}.`] : []),
  ],
  fix: "Add this designation with its rate to the contract, or move the person to a designation that is on the contract.",
  tone: "stop",
});

export const whyNoSalaryStructure: Why = {
  title: "No salary structure",
  why: "Billing is ready, but the salary of this designation is not set. Payroll never copies the billing rate by itself.",
  fix: "Open the designation, click Edit, and use Copy billing to salary. Then check the lines and save.",
  tone: "stop",
};

/** Why a site has no money figure on a register or dashboard. */
export function whyNoTotal(reason: string | null | undefined, failed: boolean): Why {
  const text = String(reason ?? "").trim();
  const known = /^(Payroll blocked|Payroll could not|Invoice could not)/i.test(text);
  if (known) {
    const parts = text.replace(/^Payroll blocked\s*[—-]\s*/i, "").split("; ").filter(Boolean);
    return {
      title: /^Payroll blocked/i.test(text) ? "Payroll is blocked for this client" : text,
      why: /^Payroll blocked/i.test(text) ? parts : "The amount is left out of the totals, so a wrong figure is never shown.",
      fix: "Open this client's payroll page. The red box lists each person and what to correct on the contract.",
      tone: "stop",
    };
  }
  return failed
    ? { title: "This amount could not be worked out", why: "The last calculation did not finish. It is left out of the totals.", fix: "Press Retry or refresh the page. If it stays, open the client's payroll page to see what is missing.", tone: "warn" }
    : { title: "This amount is being updated", why: "Attendance, contract or salary changed a short time ago, and Radiant is working it out again.", fix: "Wait a few minutes. It fills by itself.", tone: "info" };
}

/** An amended attendance version that nobody has approved yet: nothing may be invoiced from it. */
export const amendmentPending = (status: string | null | undefined) => status === "open" || status === "submitted";

/** Why "Generate final invoice" cannot be pressed; null when it can. */
export function whyCannotGenerate(a: { attendance: string | null | undefined; amendment?: string | null; failed: boolean; loading: boolean; unbilled: number; nothingLeft: boolean }): Why | null {
  if (a.loading) return null;
  if (a.attendance !== "approved") {
    const now = a.attendance === "submitted" ? "It is submitted and waiting for approval." : a.attendance === "rejected" ? "It was sent back for correction." : "It is still open.";
    return { title: "Attendance is not approved yet", why: `An invoice can be made only after attendance is approved. ${now}`, fix: a.attendance === "submitted" ? "Ask the approver to approve the attendance." : "Complete the attendance, submit it and get it approved.", tone: "stop" };
  }
  if (amendmentPending(a.amendment)) return { title: "Attendance is being amended", why: "A new version of the attendance is open and not approved yet.", fix: a.amendment === "submitted" ? "Ask the approver to approve the amended attendance." : "Submit the amended attendance and get it approved.", tone: "stop" };
  if (a.failed) return { title: "The invoice could not be worked out", why: "Some information for this period did not load.", fix: "Press Retry on this page.", tone: "warn" };
  if (a.unbilled > 0) return { title: "Some duties have no rate", why: `${a.unbilled} ${a.unbilled === 1 ? "line has" : "lines have"} attendance on a designation without a contract rate, so it would be billed as ₹0.`, fix: "See the warning below. Add the rate to the contract, or correct the designation in attendance.", tone: "stop" };
  if (a.nothingLeft) return { title: "Nothing left to generate", why: "The invoice for this period is already made.", tone: "info" };
  return null;
}

/** Why the payroll buttons are locked; null when they are not. */
export const whyPayrollLocked = (exceptions: number, rows: number): Why | null =>
  exceptions > 0
    ? { title: "Payroll is locked", why: `${exceptions} ${exceptions === 1 ? "item needs" : "items need"} correction before anyone can be paid.`, fix: "See the red box on this page. It shows each person and what to correct on the contract.", tone: "stop" }
    : rows === 0
      ? { title: "No one to pay yet", why: "There is no attendance for this period.", fix: "Fill the attendance first.", tone: "warn" }
      : null;

export const whyShortfall = (short: number): Why => ({
  title: "Net pay is ₹0",
  why: `Deductions are ${inr(short)} more than the pay earned. The extra is not carried to next month.`,
  fix: "Check the attendance and the deductions of this person.",
  tone: "warn",
});

export const whyLoss = (reason: string): Why => ({ title: "This client shows a loss", why: `${reason}.`, fix: "Compare the attendance and the billing and salary rates of this client.", tone: "warn" });

export const whyComplianceWaiting = (people: number): Why => ({
  title: "This amount is not final yet",
  why: `Payroll of ${people} ${people === 1 ? "person" : "people"} is not processed, was reopened, or came from an import. It is kept apart from the final amount.`,
  fix: "Process the open payrolls. The amount then moves into the total.",
  tone: "warn",
});

export const whyNoMobile: Why = {
  title: "This person cannot log in",
  why: "Radiant uses the mobile number to log in, and none is saved here.",
  fix: "Edit the employee and add the mobile number.",
  tone: "warn",
};

export const whyBeforeJoining = (doj: string): Why => ({
  title: "Some days are locked",
  why: `This person joined on ${doj}. Days before joining cannot be marked, paid or billed.`,
  fix: "If the person started earlier, correct the joining date in Employees.",
  tone: "info",
});
