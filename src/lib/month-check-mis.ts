/**
 * Compare a client's own MIS Excel with our invoice figures. The file stays in the browser's memory:
 * it is never uploaded or saved. A row is matched only on certain evidence (client code, SAP code, exact
 * name); anything uncertain is listed as not matched with the reason.
 */
import { misBranchName } from "@/lib/guard-mis";
import { roundDutyDays } from "@/lib/duty-days";
import { INVOICE_SYNC_TOLERANCE } from "@/lib/finance-totals";

export type Cell = string | number | boolean | Date | null | undefined;
export type MisField = "code" | "sap" | "name" | "duties" | "ot" | "rate" | "amount" | "otAmount";
export const MIS_FIELDS: { key: MisField; label: string; hint: string }[] = [
  { key: "code", label: "Client code", hint: "Our CLI code, if the file has it" },
  { key: "sap", label: "SAP / branch code", hint: "The client's own branch code" },
  { key: "name", label: "Branch name", hint: "Site, branch or location name" },
  { key: "duties", label: "Duties", hint: "Days or duties worked" },
  { key: "ot", label: "OT duties", hint: "In duties, not hours. Leave empty if already in Duties" },
  { key: "rate", label: "Rate", hint: "Per duty or per month" },
  { key: "amount", label: "Amount", hint: "Before GST" },
  { key: "otAmount", label: "OT amount", hint: "Before GST. Leave empty if already in Amount" },
];
/** Column index per field; missing = the file has no such column. */
export type MisColumns = Partial<Record<MisField, number>>;

const text = (v: Cell) => (v == null ? "" : v instanceof Date ? v.toISOString() : String(v)).replace(/\s+/g, " ").trim();
const head = (v: Cell) => text(v).toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim()
  .replace(/\b(without|before|excluding|excl|ex) (tax|gst)\b/g, "taxable");

/** Best header wins per field: earlier patterns are more certain. Tax and grand-total columns are never the amount. */
const GUESS: Record<MisField, { yes: RegExp[]; no?: RegExp }> = {
  code: { yes: [/^cli\b/, /\bcli (id|code|no)\b/, /^client (code|id)$/, /^(site|unit) (code|id)$/] },
  sap: { yes: [/\bsap\b/, /^(branch|location|store|sol) (code|id)$/], no: /employee|emp\b/ },
  name: { yes: [/^(branch|site|location|unit|store) names?$/, /^location branch name$/, /\b(branch|site|location|store) name\b/, /^(branch|site|location|store|unit|client name|branch location)$/], no: /employee|guard name|code/ },
  duties: { yes: [/^(total )?(billed |billable )?duties$/, /^total (duty|days|shifts|mandays|man days)$/, /\b(working|worked|present|payable|paid|billed|billable) (days|duties|shifts)\b/, /^(man ?days|duty|days|shifts|attendance)$/, /^(days|duties|shifts) worked$/, /\b(duties|mandays)\b/], no: /\bot\b|\bover ?time\b|extra|month days|days in|amount|rate/ },
  ot: { yes: [/^(ot|extra|ed|over ?time) (duties|days|duty|shifts)$/, /\b(ot|extra duty|night|over ?time)\b.*\b(duties|days|shifts)\b/, /^(ot|ed|extra duty|over ?time)$/], no: /amount|rate|invoice|hour|hrs|gst|date/ },
  rate: { yes: [/^(per day|per duty|duty|day) rate$/, /\brate per (day|duty|shift)\b/, /^(billing |monthly |unit )?rate$/, /\brate\b/], no: /\bot\b|over ?time|gst|tax|%|extra/ },
  amount: { yes: [/\btaxable\b/, /^(total )?(billing|bill|billed|basic|net) (amt|amount|value)$/, /^total billing (amt|amount)$/, /^(amount|amt|value)$/, /^total (amount|amt|value)$/, /\b(billing|charges?) claimed$/, /\b(amount|amt)\b/], no: /gst|tax(?!able)|grand|\bot\b|over ?time|extra|round|incl/ },
  otAmount: { yes: [/\b(ot|over ?time|extra duty)\b.*\b(amount|amt|value)\b/], no: /gst|tax(?!able)|rate|incl/ },
};

function guessRow(row: Cell[]): { columns: MisColumns; score: number } {
  const columns: MisColumns = {};
  const used = new Set<number>();
  let score = 0;
  // SAP before the client code: "Site code" is ours only when no clearer SAP column claims it.
  for (const field of ["sap", "code", "name", "ot", "duties", "rate", "amount", "otAmount"] as MisField[]) {
    const { yes, no } = GUESS[field];
    let best: { col: number; rank: number } | null = null;
    row.forEach((v, col) => {
      const h = head(v);
      if (!h || h.length > 60 || used.has(col) || no?.test(h)) return;
      const rank = yes.findIndex((re) => re.test(h));
      if (rank >= 0 && (!best || rank < best.rank)) best = { col, rank };
    });
    const hit = best as { col: number; rank: number } | null;
    if (hit) {
      columns[field] = hit.col;
      used.add(hit.col);
      score += 1;
    }
  }
  return { columns, score };
}

/** The header row (first 40 rows) and the columns its words point to. Null when nothing looks like a header. */
export function guessMisColumns(rows: Cell[][]): { headerRow: number; columns: MisColumns } | null {
  let best: { headerRow: number; columns: MisColumns; score: number } | null = null;
  rows.slice(0, 40).forEach((row, i) => {
    const g = guessRow(row ?? []);
    const useful = (g.columns.code != null || g.columns.sap != null || g.columns.name != null) && (g.columns.duties != null || g.columns.amount != null);
    if (useful && (!best || g.score > best.score)) best = { headerRow: i, ...g };
  });
  const hit = best as { headerRow: number; columns: MisColumns } | null;
  if (!hit) return null;
  const { otAmount, ...columns } = hit.columns;
  return { headerRow: hit.headerRow, columns: otAmount != null && amountLeavesOutOt(rows.slice(hit.headerRow + 1), hit.columns) ? hit.columns : columns };
}

/** Do the rows with OT prove that Amount is duties × rate only? If not proven, the person decides. */
function amountLeavesOutOt(rows: Cell[][], c: MisColumns): boolean {
  if (c.amount == null || c.duties == null || c.rate == null || c.otAmount == null) return false;
  const withOt = rows.filter((r) => (misNumber(r?.[c.otAmount!]) ?? 0) > 0 && (misNumber(r[c.duties!]) ?? 0) > 0);
  const proven = withOt.filter((r) => Math.abs(misNumber(r[c.duties!])! * (misNumber(r[c.rate!]) ?? 0) - (misNumber(r[c.amount!]) ?? 0)) <= 1);
  return proven.length > 0 && proven.length > withOt.length / 2;
}

/** "₹1,23,456.50" → 123456.5, "(120)" → -120, "-" → null. Null = not a number. */
export function misNumber(v: Cell): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let t = text(v).replace(/₹|rs\.?|inr|,|\s|\/-$/gi, "");
  if (!t || /^-+$/.test(t)) return null;
  const negative = /^\(.*\)$/.test(t);
  if (negative) t = t.slice(1, -1);
  if (!/^[+-]?\d*\.?\d+$|^[+-]?\d+\.$/.test(t)) return null;
  return negative ? -Number(t) : Number(t);
}

export type MisRow = { line: number; code: string; sap: string; name: string; duties: number | null; ot: number | null; rate: number | null; amount: number | null };
export type MisRead = { rows: MisRow[]; /** Rows without a client (totals, blank lines). */ skipped: number; /** Cells in a number column that are not numbers. */ unread: number };

const TOTAL = /^(grand |sub ?|net )?total\b/i;

export type MisSheet = {
  name: string;
  rows: Cell[][];
  /** The same rows with vertically merged cells repeated: read only for the client columns, never for numbers. */
  filled?: Cell[][];
  /** Excel row number of the first row. */
  firstRow?: number;
};

export function readMisRows({ rows, filled, firstRow = 1 }: Omit<MisSheet, "name">, headerRow: number, columns: MisColumns): MisRead {
  const out: MisRead = { rows: [], skipped: 0, unread: 0 };
  const cell = (row: Cell[], f: MisField) => (columns[f] == null ? undefined : row[columns[f]!]);
  const num = (row: Cell[], f: MisField) => {
    const v = cell(row, f);
    const n = misNumber(v);
    if (n == null && text(v) && !/^-+$/.test(text(v))) out.unread += 1;
    return n;
  };
  rows.slice(headerRow + 1).forEach((row, i) => {
    if (!row?.some((v) => text(v))) return;
    const who = filled?.[headerRow + 1 + i] ?? row;
    const code = text(cell(who, "code")), sap = text(cell(who, "sap")), name = text(cell(who, "name"));
    if ((!code && !sap && !name) || [code, sap, name].some((t) => TOTAL.test(t))) {
      out.skipped += 1;
      return;
    }
    const base = num(row, "amount");
    const otAmount = columns.amount == null ? null : num(row, "otAmount");
    const r: MisRow = { line: firstRow + headerRow + 1 + i, code, sap, name, duties: num(row, "duties"), ot: num(row, "ot"), rate: num(row, "rate"), amount: otAmount == null ? base : (base ?? 0) + otAmount };
    if (r.duties == null && r.ot == null && r.amount == null) {
      out.skipped += 1;
      return;
    }
    out.rows.push(r);
  });
  return out;
}

/** Our side of one client for the month. `amount` null = our figure is not available. */
export type MisSite = {
  id: string; code: string; name: string; alias: string | null; sap: string | null; customerId: string; customer: string;
  duties: number | null; ot: number | null; amount: number | null;
  rates: number[];
};

const key = (v: string | null | undefined) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
/** "00123" and "123" are the same SAP code (Excel drops leading zeros). */
const codeKey = (v: string | null | undefined) => key(v).replace(/^0+(?=.)/, "");
const active = (s: MisSite) => (s.duties ?? 0) > 0 || (s.amount ?? 0) > 0;

const LEGAL = /\b(limited|ltd|llp|private|pvt|holdings?|the)\b/gi;
/** "ABC FINANCE LTD - RIVER PARK-(X1 (GL))" → company "abcfinance", branch "RIVER PARK": a client's own file writes the branch alone. */
function companyAndBranch(s: MisSite): { company: string; branch: string } {
  const bare = s.name.trim().replace(/[\s-]*\((?:[^()]|\([^()]*\))*\)\s*$/, "");
  const m = /^(.*?\b(?:limited|ltd|llp)\b)\.?[\s,_–-]+(.+)$/i.exec(bare);
  const own = misBranchName(s.name, s.customer);
  return { company: key((m ? m[1] : s.customer).replace(LEGAL, " ")), branch: m ? m[2] : own === s.name.trim() ? "" : own };
}

export type Matcher = (row: Pick<MisRow, "code" | "sap" | "name">) => { site: MisSite; by: "code" | "sap" | "name" } | { site: null; reason: string };

/**
 * A branch name alone ("Main Road") may belong to any company, so it counts only inside the company this
 * file is from: the one most rows prove by code or full name, else the one most branch names fall in.
 */
export function misMatcher(sites: MisSite[], rows: Pick<MisRow, "code" | "sap" | "name">[] = []): Matcher {
  const index = (keysOf: (s: MisSite) => string[]) => {
    const m = new Map<string, MisSite[]>();
    for (const s of sites) for (const k of new Set(keysOf(s))) if (k) m.set(k, [...(m.get(k) ?? []), s]);
    return m;
  };
  const byCode = index((s) => [codeKey(s.code)]);
  const bySap = index((s) => [codeKey(s.sap)]);
  const byFullName = index((s) => [key(s.name), key(s.alias)]);
  const parts = new Map(sites.map((s) => [s.id, companyAndBranch(s)]));
  const byBranch = index((s) => [key(parts.get(s.id)!.branch)]);
  const top = (lists: (MisSite[] | undefined)[]) => {
    const n = new Map<string, number>();
    for (const list of lists) for (const c of new Set((list ?? []).map((s) => parts.get(s.id)!.company))) n.set(c, (n.get(c) ?? 0) + 1);
    const [first, second] = [...n].sort((a, b) => b[1] - a[1]);
    return first && first[1] > (second?.[1] ?? 0) ? first[0] : null;
  };
  const company = top(rows.map((r) => (r.code && byCode.get(codeKey(r.code))) || (r.sap && bySap.get(codeKey(r.sap))) || byFullName.get(key(r.name)) || undefined))
    ?? top(rows.map((r) => byBranch.get(key(r.name))));
  const namedSites = (name: string) => {
    const full = byFullName.get(key(name));
    return full?.length ? full : (byBranch.get(key(name)) ?? []).filter((s) => parts.get(s.id)!.company === company);
  };
  /** One client only: the sole match, or the sole one with attendance this month (an old and a renewed ID share a code). */
  const only = (list: MisSite[]) => {
    if (list.length === 1) return list[0];
    const working = list.filter(active);
    return working.length === 1 ? working[0] : null;
  };
  return (row) => {
    const names = namedSites(row.name);
    for (const [by, value, map] of [["code", row.code, byCode], ["sap", row.sap, bySap], ["sap", row.code, bySap], ["code", row.sap, byCode]] as const) {
      const list = value ? map.get(codeKey(value)) : undefined;
      if (!list?.length) continue;
      const named = list.filter((s) => names.includes(s));
      const site = named.length === 1 ? named[0] : only(list);
      if (!site) return { site: null, reason: `Code ${value} is used by ${list.length} of our clients` };
      if (names.length && !names.includes(site)) return { site: null, reason: `Code ${value} and the name point to different clients` };
      return { site, by };
    }
    if (names.length) {
      const site = only(names);
      return site ? { site, by: "name" } : { site: null, reason: `${names.length} of our clients have this name` };
    }
    return { site: null, reason: row.code || row.sap ? "Code and name not found in Radiant" : "Name not found in Radiant" };
  };
}

export type MisTotals = { duties: number | null; ot: number | null; amount: number | null; rates: number[]; lines: number[] };
export type MisDifference = "duties" | "rate" | "amount";
export type MisCompared = {
  site: MisSite;
  by: "code" | "sap" | "name";
  theirs: MisTotals;
  /** Theirs minus ours; null when one side is missing. */
  dutyGap: number | null;
  amountGap: number | null;
  differs: MisDifference[];
  /** We have nothing to compare with (attendance or contract missing). */
  oursMissing: boolean;
};
export type MisUnmatched = { label: string; reason: string; theirs: MisTotals };
export type MisResult = { compared: MisCompared[]; onlyInMis: MisUnmatched[]; onlyInRadiant: MisSite[] };

const r2 = (n: number) => Math.round(n * 100) / 100;
const blank = (): MisTotals => ({ duties: null, ot: null, amount: null, rates: [], lines: [] });

function addRow(t: MisTotals, r: MisRow, dutiesIncludeOt: boolean) {
  const plus = (a: number | null, b: number | null) => (b == null ? a : (a ?? 0) + b);
  t.duties = plus(plus(t.duties, r.duties), dutiesIncludeOt ? null : r.ot);
  if (t.duties != null) t.duties = roundDutyDays(t.duties);
  t.ot = plus(t.ot, r.ot);
  t.amount = plus(t.amount, r.amount);
  if (t.amount != null) t.amount = r2(t.amount);
  if (r.rate != null && r.rate > 0 && !t.rates.includes(r2(r.rate))) t.rates.push(r2(r.rate));
  t.lines.push(r.line);
}

/** Adds the file up per client and compares. Clients only on our side are listed for the organizations in the file. */
export function compareMis(rows: MisRow[], sites: MisSite[], opts: { dutiesIncludeOt?: boolean } = {}): MisResult {
  const match = misMatcher(sites, rows);
  const matched = new Map<string, { site: MisSite; by: "code" | "sap" | "name"; theirs: MisTotals }>();
  const unmatched = new Map<string, MisUnmatched>();
  for (const r of rows) {
    const hit = match(r);
    if (hit.site) {
      const m = matched.get(hit.site.id) ?? { site: hit.site, by: hit.by, theirs: blank() };
      addRow(m.theirs, r, !!opts.dutiesIncludeOt);
      matched.set(hit.site.id, m);
    } else {
      const label = [r.code, r.sap, r.name].filter(Boolean).join(" · ");
      const u = unmatched.get(label) ?? { label, reason: hit.reason, theirs: blank() };
      addRow(u.theirs, r, !!opts.dutiesIncludeOt);
      unmatched.set(label, u);
    }
  }
  const compared = [...matched.values()].map(({ site, by, theirs }): MisCompared => {
    const dutyGap = theirs.duties == null || site.duties == null ? null : roundDutyDays(theirs.duties - site.duties);
    const amountGap = theirs.amount == null || site.amount == null ? null : r2(theirs.amount - site.amount);
    const differs: MisDifference[] = [];
    if (dutyGap != null && Math.abs(dutyGap) > 0.01) differs.push("duties");
    if (theirs.rates.length && site.rates.length && theirs.rates.some((t) => !site.rates.some((o) => Math.abs(o - t) <= 0.011))) differs.push("rate");
    if (amountGap != null && Math.abs(amountGap) >= INVOICE_SYNC_TOLERANCE) differs.push("amount");
    return { site, by, theirs, dutyGap, amountGap, differs, oursMissing: site.duties == null && site.amount == null };
  });
  const organizations = new Set(compared.map((c) => c.site.customerId));
  return {
    compared: compared.sort((a, b) => Math.abs(b.amountGap ?? 0) - Math.abs(a.amountGap ?? 0) || a.site.name.localeCompare(b.site.name)),
    onlyInMis: [...unmatched.values()],
    onlyInRadiant: sites.filter((s) => organizations.has(s.customerId) && !matched.has(s.id) && active(s)).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Reads the workbook in memory; nothing is uploaded. */
const MAX_COLUMNS = 200;

export async function readMisFile(file: File): Promise<MisSheet[]> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
  return wb.SheetNames.flatMap((name) => {
    const ws = wb.Sheets[name];
    if (!ws?.["!ref"]) return [];
    // Formatted but empty cells can stretch a sheet to thousands of columns: read only the used part.
    const origin = XLSX.utils.decode_range(ws["!ref"]).s;
    const end = { r: -1, c: -1 };
    for (const [address, cell] of Object.entries(ws)) {
      if (address.startsWith("!") || !text((cell as { v?: Cell }).v)) continue;
      const at = XLSX.utils.decode_cell(address);
      end.r = Math.max(end.r, at.r);
      end.c = Math.max(end.c, at.c);
    }
    if (end.r < 0) return [];
    end.c = Math.min(end.c, origin.c + MAX_COLUMNS - 1);
    const rows = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: true, range: { s: origin, e: end } });
    const filled = rows.map((r) => [...r]);
    for (const m of ws["!merges"] ?? []) {
      const col = m.s.c - origin.c;
      const value = rows[m.s.r - origin.r]?.[col];
      if (value == null || col >= MAX_COLUMNS) continue;
      for (let r = m.s.r + 1; r <= m.e.r; r++) if (filled[r - origin.r]) filled[r - origin.r][col] = value;
    }
    return [{ name, rows, filled, firstRow: origin.r + 1 }];
  });
}
