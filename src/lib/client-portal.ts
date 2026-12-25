/**
 * Client login (/client): shared types and pure rules. Nothing here reads the database.
 * What a client's browser may receive is exactly the `Client*` types below.
 */
export const CLIENT_CODE_LENGTH = 8;
export const CLIENT_NOTE_MAX = 1000;

export type ClientReview = {
  status: "approved" | "query";
  note: string;
  at: string;
  mine: boolean;
  /** A query Radiant has closed. */
  closed: boolean;
  /** The sheet is no longer the one that was approved or queried. */
  changed: boolean;
};
export type ClientSite = { id: string; name: string; code: string; city: string; to_check: number };
export type ClientHome = { name: string; sites: ClientSite[] };
export type ClientPeriod = { start: string; end: string; review: ClientReview | null };
export type ClientInvoice = {
  no: string;
  date: string;
  start: string;
  end: string;
  /** Sites on this invoice. */
  sites: number;
  /** Null when the invoice also covers a site this person was not given. */
  amounts: {
    taxable: number;
    tax: number;
    total: number;
    payment: "unpaid" | "part" | "paid";
    due: number;
  } | null;
};
export type ClientSiteDetail = {
  site: { id: string; name: string; code: string };
  periods: ClientPeriod[];
  invoices: ClientInvoice[];
};
export type ClientSheetTotals = {
  present: number;
  weeklyOff: number;
  holiday: number;
  extra: number;
  total: number;
};
export type ClientSheetRow = {
  name: string;
  employeeId: string;
  designation: string;
  shiftHours: number;
  relief: boolean;
  /** One code per date, "" when nothing is marked. */
  marks: string[];
  /** Extra duty per date, in duties. */
  extra: number[];
  totals: ClientSheetTotals;
};
export type ClientSheet = {
  site: { id: string; name: string; code: string };
  start: string;
  end: string;
  fingerprint: string;
  review: ClientReview | null;
  dates: string[];
  codes: { code: string; label: string }[];
  rows: ClientSheetRow[];
  totals: ClientSheetTotals;
};

export type ClientFail = {
  reason: "signed_out" | "refused" | "changed" | "error";
  message: string;
};

/** Database refusals → plain words. Anything unexpected stays generic so no internals leak out. */
export function clientFailure(message: string | null | undefined): ClientFail {
  const m = message ?? "";
  if (m.includes("CLIENT_SIGNED_OUT"))
    return { reason: "signed_out", message: "Please log in again." };
  if (m.includes("CLIENT_NO_ACCESS"))
    return { reason: "refused", message: "This page is not available on your login." };
  if (m.includes("CLIENT_NOT_APPROVED"))
    return {
      reason: "refused",
      message: "This attendance is not ready to view yet. Please check again later.",
    };
  if (m.includes("CLIENT_SHEET_CHANGED"))
    return {
      reason: "changed",
      message: "The attendance changed while you had it open. Please check it again.",
    };
  if (m.includes("CLIENT_NOTE_NEEDED"))
    return { reason: "refused", message: "Write what should be checked." };
  if (m.includes("CLIENT_NOTE_LONG"))
    return { reason: "refused", message: `Keep the note under ${CLIENT_NOTE_MAX} letters.` };
  if (m.includes("CLIENT_TOO_MANY"))
    return { reason: "refused", message: "Too many replies in one hour. Please try later." };
  return { reason: "error", message: "Something went wrong. Please try again." };
}

/**
 * A request may only come from our own page. Browsers always send Sec-Fetch-Site or, on older ones,
 * Origin with a POST; a request with neither is refused. (The cookie is SameSite=Strict as well.)
 */
export function sameOriginRequest(h: {
  site?: string | null;
  origin?: string | null;
  host?: string | null;
}): boolean {
  if (h.site) return h.site === "same-origin";
  if (!h.origin || !h.host) return false;
  try {
    return new URL(h.origin).host === h.host;
  } catch {
    return false;
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 2026-09-21 → 21 Sep 2026 */
export function clientDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : "—";
}
export function clientPeriod(start: string, end: string): string {
  const from = clientDate(start);
  return `${start.slice(0, 4) === end.slice(0, 4) ? from.replace(/ \d{4}$/, "") : from} – ${clientDate(end)}`;
}
export const clientMoney = (n: number) =>
  `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function reviewLabel(r: ClientReview | null): {
  text: string;
  tone: "todo" | "ok" | "warn";
} {
  if (!r) return { text: "Please check", tone: "todo" };
  if (r.status === "approved")
    return r.changed
      ? { text: "Changed since you approved", tone: "warn" }
      : { text: "Approved", tone: "ok" };
  if (r.closed)
    return { text: r.changed ? "Corrected, please check" : "Query closed", tone: "todo" };
  return { text: r.changed ? "Changed since your query" : "Query sent", tone: "warn" };
}
