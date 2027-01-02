// One combined sheet for one guard: every site of a salary period, side by side, with what is regular and
// what is OT. Reads the same feed and the same count payroll uses, so sheet and salary cannot differ.
import { countGuardDuties, presentValue, type DutyCode, type DutyFeed, type CountedRow, type GuardCount } from "./guard-duty-count";

export type SheetCell = { code: string; ot: number; double: boolean };
export type SheetSite = { unitId: string; code: string; name: string; designation: string; on: boolean; isMain: boolean; cells: Map<string, SheetCell>; duties: number; regular: number; overtime: number; /** This site's rows as the salary counts them (empty while the option is off). */ counted: CountedRow[] };
export type DutySheet = {
  start: string; end: string; dates: string[]; sites: SheetSite[];
  duties: number;
  /** What the salary counts today. */
  regular: number; overtime: number; base: number | null; baseFrom: string | null;
  /** true = counted over all sites (contract option), false = each site on its own. */
  together: boolean;
  /** With the option off: what it would be if all these sites counted together. */
  preview: { regular: number; overtime: number; base: number | null } | null;
  /** 5th Sunday(s) paid as P, and regular duties at sites that do not count together. */
  sundays: string[]; usedElsewhere: number;
  doubleDays: { date: string; sites: string[] }[];
};
const r4 = (n: number) => Math.round(n * 10000) / 10000;

export function buildDutySheets(feed: DutyFeed, candidateId: string, codeList: DutyCode[]): DutySheet[] {
  const codes = new Map(codeList.map((c) => [String(c.code).trim(), c]));
  const rows = feed.rows.filter((r) => r.candidateId === candidateId);
  const live = countGuardDuties({ ...feed, rows }, codeList).get(candidateId) ?? [];
  const all = countGuardDuties({ ...feed, rows }, codeList, { assumeOn: true }).get(candidateId) ?? [];
  const periods = new Map<string, DutyFeed["sites"]>();
  for (const s of feed.sites) if (rows.some((r) => r.unitId === s.unitId)) periods.set(`${s.start}|${s.end}`, [...(periods.get(`${s.start}|${s.end}`) ?? []), s]);
  return [...periods].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, sites]) => {
    const [start, end] = key.split("|");
    const is = (g: GuardCount) => g.start === start && g.end === end;
    const count = live.find(is) ?? null, whatIf = all.find(is) ?? null;
    const dates: string[] = [];
    for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
    const perDay = new Map<string, Set<string>>();
    const built = sites.map((s): SheetSite => {
      const mine = rows.filter((r) => r.unitId === s.unitId);
      const counted = count?.siteOrder.includes(s.unitId) ? count.rows.filter((r) => r.unitId === s.unitId) : null;
      // The count lists this site's rows in the feed's order.
      const countedOf = new Map(counted && counted.length === mine.length ? mine.map((r, i) => [r, counted[i]] as const) : []);
      const cells = new Map<string, SheetCell>();
      let duties = 0, regular = 0, overtime = 0;
      for (const r of mine) {
        // Shown as marked on the client's sheet (before the main-site rule), never an invented code.
        // A reliever line saved as OT only, counted as his regular duty, reads P so the row matches its total.
        const c = countedOf.get(r);
        const asRegular = c && c.regular > 0 && !(r.origCode ?? r.code).trim() ? c : null;
        const code = asRegular?.newCode ?? r.origCode ?? r.code, ot = asRegular?.newOt ?? r.origOt ?? r.ot;
        const cur = cells.get(r.date);
        cells.set(r.date, { code: cur?.code || code, ot: r4((cur?.ot ?? 0) + ot), double: false });
        const d = presentValue(code, codes) + ot;
        duties += d;
        if (d > 0) perDay.set(r.date, (perDay.get(r.date) ?? new Set()).add(s.unitId));
        if (!counted) { regular += presentValue(r.code, codes); overtime += r.ot; }
      }
      if (counted) for (const r of counted) { regular += r.regular; overtime += r.overtime; }
      // The 5th Sunday the main site pays as P is a paid regular day too.
      if (counted && count!.mainUnitId === s.unitId) regular += count!.sundays.length;
      const names = [...new Set(mine.map((r) => feed.lines.find((l) => l.unitId === s.unitId && l.designationId === r.designationId)?.designation ?? ""))].filter(Boolean);
      return { unitId: s.unitId, code: s.code, name: s.name, designation: names.join(", "), on: s.on, isMain: (count ?? whatIf)?.mainUnitId === s.unitId, cells, duties: r4(duties), regular: r4(regular), overtime: r4(overtime), counted: counted ?? [] };
    }).sort((a, b) => Number(b.isMain) - Number(a.isMain) || b.duties - a.duties || a.code.localeCompare(b.code));
    const doubleDays = [...perDay].filter(([, u]) => u.size > 1).sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, u]) => ({ date, sites: built.filter((s) => u.has(s.unitId)).map((s) => s.code) }));
    for (const d of doubleDays) for (const s of built) { const c = s.cells.get(d.date); if (c && d.sites.includes(s.code)) c.double = true; }
    const sum = (k: "duties" | "regular" | "overtime") => r4(built.reduce((n, s) => n + s[k], 0));
    const main = built[0];
    const line = feed.lines.find((l) => l.unitId === main?.unitId);
    const regular = sum("regular"), overtime = sum("overtime");
    const preview = !count && whatIf ? { regular: whatIf.regular + whatIf.sundays.length, overtime: whatIf.overtime, base: whatIf.base } : null;
    return { start, end, dates, sites: built, duties: sum("duties"), regular, overtime, base: count ? count.base : (whatIf?.base ?? line?.base ?? null), baseFrom: line?.days ?? null, together: !!count, preview, doubleDays, sundays: count?.sundays ?? [], usedElsewhere: count?.usedElsewhere ?? 0 };
  });
}

type SavedMark = { candidate_id: string; entry_date: string; designation_id?: string | null; shift_hours?: number | null; is_reliever?: boolean | null; code?: string | null; ot_hours?: number | string | null };

/**
 * The client's sheet shows a duty the way the salary counts it: at a second client P until his number is full,
 * OT above it. Only for guards counted together; a mark newer than the count stays as saved until it is read again.
 */
export function markAsPaid<E extends SavedMark>(saved: E, sheet: DutySheet | undefined, unitId: string): E {
  if (!sheet?.together) return saved;
  const c = sheet.sites.find((s) => s.unitId === unitId)?.counted.find((r) =>
    r.date === saved.entry_date && (r.designationId ?? null) === (saved.designation_id ?? null) && (r.shift ?? 0) === (Number(saved.shift_hours) || 0) &&
    r.isReliever === Boolean(saved.is_reliever) && r.code === String(saved.code ?? "") && Math.abs(r.ot - (Number(saved.ot_hours) || 0)) < 1e-6);
  if (!c || (c.newCode === c.code && Math.abs(c.newOt - c.ot) < 1e-6)) return saved;
  return { ...saved, code: c.newCode, ot_hours: c.newOt };
}

type MarkValue = { code?: string | null; ot_hours?: number | string | null } | null | undefined;
const otOf = (m: MarkValue) => Number(m?.ot_hours) || 0;

/**
 * OT that stays on a day when its CODE is changed. The sheet shows the day as the salary counts it, which can
 * differ from the row that is saved: a duty stored as OT only but shown as P must not survive as OT behind the
 * new code; a saved P shown as OT carries no OT of its own.
 */
export function otKeptWithNewCode(saved: MarkValue, shown: MarkValue): number {
  const storedAsOt = !String(saved?.code ?? "").trim() && !!String(shown?.code ?? "").trim();
  return otOf(storedAsOt ? shown : saved);
}

/** The row to save when a day's OT is set to `ot` (what the person sees): a saved code is never lost. */
export function markWithNewOt(saved: MarkValue, shown: MarkValue, ot: number): { code: string; ot_hours: number } {
  const savedCode = String(saved?.code ?? "");
  if (!savedCode.trim()) return { code: String(shown?.code ?? ""), ot_hours: ot };
  // The part of the saved code the count shows as OT is already inside the code.
  const counted = Math.max(0, otOf(shown) - otOf(saved));
  return { code: savedCode, ot_hours: Math.max(0, r4(ot - counted)) };
}
