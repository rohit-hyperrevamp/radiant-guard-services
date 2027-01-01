import { supabase } from "@/integrations/supabase/client";
import { escapeHtml } from "@/lib/print-document";

/**
 * Names and Sunday weekly offs on a sheet nobody has filled yet (owner 1-Jan-2027).
 * Everything here is a suggestion: nothing is saved, counted, paid or billed until a mark is made.
 */
export type ExpectedPerson = {
  candidate_id: string;
  employee_code: string | null;
  full_name: string | null;
  doj: string | null;
  designation_id: string | null;
  designation_name: string | null;
  shift_hours: number;
  /** On the sheet by itself; false = offered to tick (relievers of last month, old postings). */
  listed: boolean;
  days_here: number;
  days_main: number;
  main_code: string | null;
  /** 0 = Sunday for everyone (owner 1-Jan-2027: the calendar decides); the print window may change it for one printout. */
  weekly_off: number | null;
};

export async function fetchExpectedPeople(unitId: string, start: string, end: string): Promise<ExpectedPerson[]> {
  const { data, error } = await supabase.rpc("attendance_expected_people" as never, { _unit: unitId, _start: start, _end: end } as never);
  if (error) throw error;
  return (data ?? []) as unknown as ExpectedPerson[];
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Is this date the weekly off printed for the person (not before joining)? */
export const isUsualOff = (p: { weekly_off: number | null; doj?: string | null } | undefined, date: string): boolean =>
  !!p && p.weekly_off !== null && weekdayOf(date) === p.weekly_off && !(p.doj && date < p.doj);

/** Grey WO on the screen: every Sunday of the calendar, unless the person's weekly off of that week (Monday to Sunday) is already marked. */
export const isGreySunday = (date: string, doj: string | null | undefined, codeAt: (date: string) => string | null | undefined): boolean =>
  isUsualOff({ weekly_off: 0, doj }, date) &&
  ![1, 2, 3, 4, 5, 6].some((n) => /^WO?$/i.test((codeAt(new Date(Date.parse(date) - n * 864e5).toISOString().slice(0, 10)) ?? "").trim()));

/** Names are filled in while the period still runs, or as long as nobody has marked anything. */
export const sheetTakesNames = (o: { editable: boolean; status: string; periodEnd: string; today: string; marks: number }): boolean =>
  o.editable && (o.status === "draft" || o.status === "rejected") && (o.periodEnd >= o.today || o.marks === 0);

/** One posting line per suggested person: the post and duty length they worked last month, else their first line. */
export function suggestedLine<L extends { designation_id: string | null; shift_hours: number | null; is_primary?: boolean | null }>(
  lines: L[],
  p: Pick<ExpectedPerson, "designation_id" | "shift_hours">,
): L[] {
  if (lines.length < 2) return lines;
  const role = lines.filter((l) => l.designation_id === p.designation_id);
  const best = role.find((l) => Number(l.shift_hours) === p.shift_hours) ?? role[0] ?? lines.find((l) => l.is_primary) ?? lines[0];
  return [best];
}

/** The two lines of every person and the marks, explained under every sheet. */
export const MUSTER_LEGEND = [
  "P = Present",
  "A = Absent",
  "WO = Weekly off",
  "HD = Half day",
  "PH = Paid holiday",
  "L = Leave",
] as const;
export const MUSTER_LINES_NOTE = "First line = Regular duty. Second line = OT / ED (overtime, extra duty): write HOURS only. 1 = 1 hour, 2 = 2 hours, 4 = 4 hours, 8 = 8 hours.";
export const MUSTER_GREY_NOTE = "Grey WO = Sunday. Worked on Sunday? Write P over it. Weekly off on another day? Write WO on that day.";
export const MUSTER_NOTES = [MUSTER_LEGEND.join("   |   "), MUSTER_LINES_NOTE];

export type BlankSheetPerson = { code: string; name: string; post: string; doj?: string | null; weeklyOff: number | null };

/** The sheet to fill by hand: names, IDs and grey weekly offs printed, two lines a person, empty lines at the end. */
export function blankMusterHtml(o: {
  client: string;
  address: string;
  provider: { name: string; address: string };
  month: string;
  period: string;
  dates: string[];
  people: BlankSheetPerson[];
  emptyRows: number;
}): string {
  const e = escapeHtml;
  const days = o.dates.map((d) => ({ d, n: Number(d.slice(8)), w: WEEKDAYS[weekdayOf(d)].slice(0, 2), sun: weekdayOf(d) === 0 }));
  const cols = days.length;
  const row = (i: number, p: BlankSheetPerson | null) => `<tbody><tr>
<td rowspan="2" class="c">${i}</td><td rowspan="2" class="c id">${e(p?.code ?? "")}</td><td rowspan="2" class="nm">${e(p?.name ?? "")}</td><td rowspan="2" class="post">${e(p?.post ?? "")}</td>
<td class="k">Regular</td>${days.map(({ d, sun }) => `<td class="d${sun ? " s" : ""}">${p && isUsualOff({ weekly_off: p.weeklyOff, doj: p.doj }, d) ? '<span class="wo">WO</span>' : ""}</td>`).join("")}<td rowspan="2"></td><td rowspan="2"></td><td rowspan="2"></td></tr>
<tr class="ot"><td class="k">OT / ED<br>hours</td>${days.map(({ sun }) => `<td class="d${sun ? " s" : ""}"></td>`).join("")}</tr></tbody>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${e(`Muster roll ${o.client} ${o.month} (blank)`)}</title><style>
@page{size:A4 landscape;margin:7mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:9px Arial,Helvetica,sans-serif;color:#111}
h1{font-size:13px;margin:0;text-align:center;letter-spacing:.04em}
.sub{text-align:center;margin:1px 0 4px;color:#444}
.top{display:flex;justify-content:space-between;gap:16px;margin-bottom:4px}.top b{font-size:11px}.top div:last-child{text-align:right}
table{width:100%;border-collapse:collapse;table-layout:fixed}
th,td{border:1px solid #555;padding:0;overflow:hidden}
th{background:#eef1f4;height:20px;font-weight:700;font-size:8px}
thead{display:table-header-group}tfoot{display:table-footer-group}tbody{break-inside:avoid}
tr{height:21px}td.d{text-align:center;vertical-align:middle}.ot td.d{border-top-style:dashed}
.s{background:#f5f6f8}th.s{background:#e2e6ea}
.c{text-align:center}.id{font-weight:700}.nm{padding:0 3px;font-weight:700;font-size:9px;overflow-wrap:anywhere}.post{padding:0 3px;font-size:8px}
.k{font-size:7px;text-align:center;color:#333;line-height:1.1}
.wo{color:#b3b8bf;font-size:8px;font-weight:700}
tfoot td{border:0;padding-top:4px;font-size:8.5px;line-height:1.45;vertical-align:top}tfoot b{font-size:9px}
.sign{display:flex;justify-content:space-between;margin-top:26px;font-size:9px}.sign span{border-top:1px solid #333;padding-top:3px;width:30%;text-align:center}
</style></head><body>
<h1>MUSTER ROLL</h1><div class="sub">Form XVI [See Rule 78(1)(a)(i)]</div>
<div class="top"><div><b>${e(o.provider.name)}</b><br>${e(o.provider.address)}</div><div><b>${e(o.client)}</b><br>${e(o.address)}<br><b>${e(o.month)}</b> &nbsp; ${e(o.period)}</div></div>
<table><colgroup><col style="width:5mm"><col style="width:12mm"><col style="width:30mm"><col style="width:20mm"><col style="width:12mm">${"<col>".repeat(cols)}<col style="width:9mm"><col style="width:9mm"><col style="width:10mm"></colgroup>
<thead><tr><th>No.</th><th>Emp ID</th><th>Name</th><th>Post</th><th>Line</th>${days.map((x) => `<th class="${x.sun ? "s" : ""}">${x.n}<br><span style="font-weight:400">${x.w}</span></th>`).join("")}<th>P<br>days</th><th>OT<br>hours</th><th>Total<br>days</th></tr></thead>
<tfoot><tr><td colspan="${cols + 8}"><b>${e(MUSTER_LEGEND.join("  |  "))}</b><br>${e(MUSTER_LINES_NOTE)}<br>${e(MUSTER_GREY_NOTE)}</td></tr></tfoot>
${o.people.map((p, i) => row(i + 1, p)).join("\n")}
${Array.from({ length: o.emptyRows }, (_, i) => row(o.people.length + i + 1, null)).join("\n")}
</table>
<div class="sign"><span>Supervisor: name and sign</span><span>Field officer: name and sign</span><span>Client: sign and stamp</span></div>
</body></html>`;
}
