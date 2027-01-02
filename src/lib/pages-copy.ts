/**
 * Copies the rest of the old Pages Payroll account into Radiant, job by job (`pages_copy_jobs`, server only).
 * A job names one list or one monthly file and where its parts stand; Pages is only ever read.
 */
export type CopySpec = {
  /** Address in Pages, starting with "/". */
  path: string;
  /** list: save every record. check: only note the records Radiant lacks. file: save the file itself. */
  what: "list" | "check" | "file";
  kind: string;
  module?: "employees" | "payroll" | "contracts" | "inventory" | "inventory_cost" | "invoice";
  /** Where each column stands in the record, e.g. "employee.employee_id"; several places are tried in order. */
  at?: Partial<Record<"id" | "employee" | "client" | "name" | "date" | "title" | "amount" | "status" | "file", string[]>>;
  /** Shown as the detail when the record has none. */
  title?: string;
  /** Lists without their own number series: added to the record's number. */
  offset?: number;
  /** Nothing after this month is copied, "2026-11". */
  until?: string;
  /** file: the month of the register. */
  month?: string;
  per?: number;
  /** Parts of the record that only repeat another list; left out to keep the copy small. */
  drop?: string[];
  /** The list is asked through its search form (only Pages' "paginated" lists, which never save anything). */
  search?: boolean;
};

const NEVER = /generate|create|delete|destroy|remove|approve|reject|send|sync|upload|import|duplicate|logout|\.\.|\/\//i;
/** Only reading addresses on Pages itself; anything that could change something there is refused. */
export const safePagesPath = (path: string) => /^\/(api|paysheet-reports|attendance\/reports|employee-reports|client-reports|employee-termination-reports|employee-deduction-reports|inventory\/reports)\//.test(path) && !NEVER.test(path.split("?")[0]);

/** Hidden personal details, logins, file addresses and passwords never enter the old lists. */
const DROP = /pass(word|code)|username|token|secret|aadha|adhaar|(^|_)bank_|bank_acc|licen[cs]e_no|voter|passport|with_contact|emergency|caste|religion|disab|vaccin|pf_(no|contribution)|(^|_)pan(_|$)|uan|epf|esic|(^|_)dob|birth|mobile|phone|email|account|ifsc|upi|_path|url|image|landline|fax|(^|_)age$|one_time|user$|user_id|deleted_at|resource_approval/i;
const HIDDEN = /(?<![\dA-Z])(?:\+?91[- ]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)|(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)|\b[A-Z]{5}\d{4}[A-Z]\b|[\w.+-]+@[\w-]+\.[\w.]+/g;
const masked = (t: string) => t.replace(HIDDEN, "(hidden)").split("\u0000").join("");

/** The day in India a Pages value stands for; Pages saves midnight in India as 18:30 the day before. */
export function pagesDay(v: unknown): string | null {
  const s = String(v ?? "");
  if (/^\d{4}-\d\d$/.test(s)) return `${s}-01`;
  if (/^\d{4}-\d\d-\d\dT/.test(s)) {
    const d = new Date(Date.parse(`${s.slice(0, 19)}Z`) + 330 * 60_000);
    return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2001 ? null : d.toISOString().slice(0, 10);
  }
  return /^\d{4}-\d\d-\d\d/.test(s) ? s.slice(0, 10) : null;
}

export function cleanRecord(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(cleanRecord);
  if (x && typeof x === "object")
    return Object.fromEntries(Object.entries(x).filter(([k, v]) => !DROP.test(k) && v != null && v !== "" && !(typeof v === "object" && !Object.keys(v as object).length)).map(([k, v]) => [k, cleanRecord(v)]));
  if (typeof x === "string") return /^\d{4}-\d\d-\d\dT/.test(x) ? pagesDay(x) : masked(x);
  if (typeof x === "number" && Number.isInteger(x) && masked(String(x)) !== String(x)) return "(hidden)";
  return x;
}

const at = (r: unknown, path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), r);
const first = (r: unknown, paths: string[] = []) => {
  for (const p of paths) {
    const v = at(r, p);
    if (v != null && v !== "") return typeof v === "object" ? ((v as { label?: unknown; name?: unknown }).label ?? (v as { name?: unknown }).name ?? null) : v;
  }
  return null;
};
const text = (v: unknown) => (v == null || v === "" ? null : masked(String(v)).trim().slice(0, 400) || null);

/** One Pages record as a line of `pages_record_archive`; null when it has no number or lies after `until`. */
export function copyRow(spec: CopySpec, r: unknown, index = 0) {
  const a = spec.at ?? {};
  const own = Number(first(r, a.id ?? ["id"]) ?? NaN);
  const id = Number.isFinite(own) ? own : spec.offset ? index + 1 : NaN;
  if (!Number.isFinite(id)) return null;
  // Some lists carry the payroll month as two numbers, "month" and "year".
  const split = a.date?.includes("year+month") ? `${Number(at(r, "year"))}-${String(Number(at(r, "month"))).padStart(2, "0")}` : null;
  const date = pagesDay(split && /^20\d\d-(0[1-9]|1[0-2])$/.test(split) ? split : first(r, a.date));
  if (spec.until && date && date.slice(0, 7) > spec.until) return null;
  const amount = first(r, a.amount);
  const n = amount == null ? NaN : Number(String(amount).replace(/,/g, ""));
  const code = (v: unknown) => (v == null || v === "" ? null : String(v).slice(0, 40));
  return {
    kind: spec.kind, module: spec.module ?? "payroll", source_id: id + (spec.offset ?? 0),
    employee_code: code(first(r, a.employee)), client_code: code(first(r, a.client)),
    name: text(first(r, a.name)), record_date: date, title: text(first(r, a.title)) ?? spec.title ?? null,
    amount: Number.isFinite(n) ? n : null, status: text(first(r, a.status)),
    details: cleanRecord(spec.drop ? Object.fromEntries(Object.entries(r as object).filter(([k]) => !spec.drop!.includes(k))) : r) as Record<string, unknown>,
  };
}

/** The records of an answer and how many parts the list has. */
export function pageOf(j: unknown): { rows: unknown[]; last: number; total: number } {
  const o = (j ?? {}) as Record<string, any>;
  const box = o.meta?.last_page != null ? o.meta : o.last_page != null ? o : o.data?.last_page != null ? o.data : null;
  const rows: unknown[] = Array.isArray(j) ? j : Array.isArray(o.data) ? o.data : Array.isArray(o.data?.data) ? o.data.data : [];
  return { rows, last: Number(box?.last_page ?? 1), total: Number(box?.total ?? rows.length) };
}

/**
 * One part of a list. A single broken record makes Pages refuse the whole part, so a refused part is
 * asked again in halves until only the broken record is left out. `broken` holds their places in the list.
 */
export async function readPart(ask: (per: number, page: number) => Promise<unknown>, per: number, page: number): Promise<{ rows: unknown[]; last: number; total: number; broken: number[] }> {
  const inner = async (size: number, no: number): Promise<{ rows: unknown[]; total: number; broken: number[] }> => {
    try {
      const p = pageOf(await ask(size, no));
      return { rows: p.rows, total: p.total, broken: [] };
    } catch (e) {
      if (!/\(500\)/.test(String((e as Error)?.message ?? e))) throw e;
      if (size === 1) return { rows: [], total: 0, broken: [no] };
      const a = await inner(size / 2, no * 2 - 1);
      const b = await inner(size / 2, no * 2);
      return { rows: [...a.rows, ...b.rows], total: Math.max(a.total, b.total), broken: [...a.broken, ...b.broken] };
    }
  };
  if (per & (per - 1)) {
    const p = pageOf(await ask(per, page));
    return { ...p, broken: [] };
  }
  const r = await inner(per, page);
  // Everything refused, down to single records: Pages itself is not answering.
  if (r.broken.length === per && per > 1) throw new Error("Pages refused the whole part");
  return { ...r, last: Math.max(1, Math.ceil(r.total / per)) };
}

/** What a downloaded file really is, by its first bytes; null = not a file (an error page or nothing). */
export function fileKind(b: Uint8Array): "xlsx" | "pdf" | "xls" | "png" | "jpg" | "csv" | null {
  if (b.length < 20) return null;
  if (b[0] === 0x50 && b[1] === 0x4b) return "xlsx";
  if (b[0] === 0x25 && b[1] === 0x50) return "pdf";
  if (b[0] === 0xd0 && b[1] === 0xcf) return "xls";
  if (b[0] === 0x89 && b[1] === 0x50) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  const head = new TextDecoder().decode(b.slice(0, 200)).trim();
  return !head || /^[<{[]/.test(head) ? null : "csv";
}
