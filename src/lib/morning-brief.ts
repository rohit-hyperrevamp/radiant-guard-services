/**
 * Morning brief: turns the app's existing feeds into short lines — what is late, which money is
 * stuck, who must act, what may go wrong soon. No rule of its own: register statuses, saved finance
 * totals, the pending feed, the payment board and the shortfall / renewal helpers decide every count.
 * Nothing here reads data; `use-morning-brief.ts` does.
 */
import { addDaysISO, contractEndsWithin } from "@/lib/contract-renewals";
import type { ExpiringContract } from "@/lib/dashboard-master-counts";
import { shortDutySites, type DutySiteRow } from "@/lib/duty-shortfall";
import type { BoardRow } from "@/lib/invoice-payment-board";
import { isPendingLate, pendingHours } from "@/lib/pending-age";
import type { PeriodStatus } from "@/lib/period-status";
import { dashboardRegisterSearch, matchesAttendanceStatus } from "@/lib/register-summary";
import { taskDueState } from "@/lib/task-ui";

export type BriefTone = "bad" | "warn" | "plain";
export type BriefLine = {
  id: string;
  text: string;
  detail?: string;
  /** The figure on the right, already formatted. */
  figure: string;
  tone: BriefTone;
  to: string;
  params?: Record<string, string>;
  search?: Record<string, unknown>;
};

/** Register months looked at: this month and the three before it. */
export const BRIEF_MONTHS = 4;
/** A margin counts as falling from this many percentage points. */
export const MARGIN_FALL_POINTS = 2;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const inr = (n: number) =>
  `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const count = (n: number) => n.toLocaleString("en-IN");
const oneDp = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const upTo2 = (n: number) => String(Math.round(n * 100) / 100);
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const dayLabel = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};
export const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) /
      86_400_000,
  );

export type BriefMonth = { year: number; monthIdx: number; key: string; label: string };

/** Register months, newest first. */
export function briefMonths(today: string, howMany = BRIEF_MONTHS): BriefMonth[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: howMany }, (_, i) => {
    const at = y * 12 + (m - 1) - i;
    const year = Math.floor(at / 12);
    const monthIdx = at % 12;
    return {
      year,
      monthIdx,
      key: `${year}-${String(monthIdx + 1).padStart(2, "0")}`,
      label: `${MONTHS[monthIdx]} ${year}`,
    };
  });
}

export type MonthFacts = {
  month: BriefMonth;
  periods: ReadonlyMap<string, { start: string; end: string }>;
  statuses: ReadonlyMap<string, PeriodStatus>;
};

/* ------------------------------------------------------------------ Late */

/** Sites whose own period has ended and whose sheet is not approved. */
export function lateSheetIds(f: MonthFacts, today: string): string[] {
  return [...f.periods]
    .filter(([id, p]) => {
      const s = f.statuses.get(id);
      return !!s && p.end < today && s.attendance !== "approved";
    })
    .map(([id]) => id);
}

const LATE_STAGES = [
  {
    status: "submitted",
    text: (n: number, m: string) =>
      `${plural(n, "attendance sheet")} for ${m} ${n === 1 ? "waits" : "wait"} for approval`,
  },
  {
    status: "in_progress",
    text: (n: number, m: string) =>
      `${plural(n, "site")} marked attendance for ${m} but did not submit it`,
  },
  {
    status: "open",
    text: (n: number, m: string) =>
      `${plural(n, "site")} ${n === 1 ? "has" : "have"} no attendance marked for ${m}`,
  },
] as const;

/**
 * One line per month and stage. While some payroll windows of a month are still running, closed
 * windows get their own line, so the register link (month + window + status) lists the same sites.
 * Most site-days late first.
 */
export function lateAttendanceLines(
  months: MonthFacts[],
  filled: ReadonlyMap<string, ReadonlySet<string>>,
  windowOf: (unitId: string) => { key: string; label: string },
  today: string,
): BriefLine[] {
  const out: (BriefLine & { weight: number })[] = [];
  for (const f of months) {
    const allClosed = [...f.periods.values()].every((p) => p.end < today);
    const groups = new Map<string, { label: string; ids: string[] }>();
    for (const id of lateSheetIds(f, today)) {
      const w = allClosed ? { key: "all", label: "" } : windowOf(id);
      const g = groups.get(w.key) ?? { label: w.label, ids: [] };
      g.ids.push(id);
      groups.set(w.key, g);
    }
    const marked = filled.get(f.month.key) ?? new Set<string>();
    for (const [key, g] of groups) {
      const when = g.label ? `${f.month.label} (${g.label})` : f.month.label;
      for (const stage of LATE_STAGES) {
        const ids = g.ids.filter((id) =>
          matchesAttendanceStatus(f.statuses.get(id), stage.status, marked.has(id)),
        );
        if (!ids.length) continue;
        const end = ids
          .map((id) => f.periods.get(id)!.end)
          .sort()
          .at(-1)!;
        const late = daysBetween(end, today);
        out.push({
          id: `att:${f.month.key}:${key}:${stage.status}`,
          text: stage.text(ids.length, when),
          detail: `Period closed on ${dayLabel(end)}, ${plural(late, "day")} ago`,
          figure: count(ids.length),
          tone: "bad",
          to: "/admin/attendance",
          search: dashboardRegisterSearch(f.month.monthIdx, f.month.year, key, stage.status),
          weight: ids.length * late,
        });
      }
    }
  }
  return out.sort((a, b) => b.weight - a.weight).map(({ weight: _w, ...line }) => line);
}

export type BriefPending = {
  kind: string;
  id: string;
  title: string;
  workflow: string;
  step: string | null;
  waiting_on: string[];
  waiting_count: number;
  since: string;
  link: string;
  mine_to_act: boolean;
};

/** Server link ("/admin/x?a=1") as router `to` + `search`. */
export function briefLink(link: string): Pick<BriefLine, "to" | "search"> {
  const [to, query = ""] = link.split("?");
  return { to, search: Object.fromEntries(new URLSearchParams(query)) };
}

const waitedDays = (since: string, now: number) =>
  plural(Math.max(0, Math.round(pendingHours(since, now) / 24)), "day");

const waitsOn = (i: BriefPending) =>
  i.waiting_on.length
    ? `Waits on ${i.waiting_on.slice(0, 2).join(" or ")}${i.waiting_count > 2 ? ` or ${i.waiting_count - 2} more` : ""}`
    : i.mine_to_act
      ? "Waits on you"
      : "No approver is set — fix it in Workflow Manager";

/** Exactly the Pending tracker's "over 3 days" items, oldest first. */
export function lateWaitingLines(items: readonly BriefPending[], now = Date.now()): BriefLine[] {
  return items
    .filter((i) => isPendingLate(i.since, now))
    .sort((a, b) => a.since.localeCompare(b.since))
    .map((i) => ({
      id: `wait:${i.kind}:${i.id}`,
      text: i.title,
      detail: `${i.workflow} · ${waitsOn(i)}`,
      figure: waitedDays(i.since, now),
      tone: "bad" as const,
      ...briefLink(i.link),
    }));
}

/** Documents to verify, shown on their own only while they are not already in the "over 3 days" list. */
export function freshDocumentLines(items: readonly BriefPending[], now = Date.now()): BriefLine[] {
  return items
    .filter((i) => i.kind === "documents" && !isPendingLate(i.since, now))
    .map((i) => ({
      id: "documents",
      text: i.title,
      detail: waitsOn(i),
      figure: waitedDays(i.since, now),
      tone: "warn" as const,
      ...briefLink(i.link),
    }));
}

export type BriefTask = {
  id: string;
  title: string;
  status: string;
  review_status: string | null;
  due_at: string | null;
  assignment_group_id: string | null;
  assignee_id: string | null;
};

/** Past-due tasks, one per assignment (as the Tasks page counts them), longest overdue first. */
export function overdueTaskLines(
  tasks: readonly BriefTask[],
  nameOf: (id: string) => string | undefined,
  now = Date.now(),
): BriefLine[] {
  const groups = new Map<string, BriefTask[]>();
  for (const t of overdueTasks(tasks, now)) {
    const k = t.assignment_group_id || t.id;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  return [...groups.values()]
    .sort((a, b) => a[0].due_at!.localeCompare(b[0].due_at!))
    .map((g) => {
      const who = g.map((t) => (t.assignee_id && nameOf(t.assignee_id)) || "Someone");
      return {
        id: `task:${g[0].id}`,
        text: g[0].title,
        detail: `With ${who.slice(0, 2).join(", ")}${who.length > 2 ? ` and ${who.length - 2} more` : ""} · was due ${dayLabel(new Date(Date.parse(g[0].due_at!) + 330 * 60_000).toISOString())}`,
        figure: `${waitedDays(g[0].due_at!, now)} late`,
        tone: "bad" as const,
        to: "/admin/tasks",
        search: { task: g[0].id },
      };
    });
}

export const overdueTasks = (tasks: readonly BriefTask[], now = Date.now()) =>
  tasks
    .filter((t) => taskDueState(t as never, now).kind === "overdue")
    .sort((a, b) => a.due_at!.localeCompare(b.due_at!));

/* ----------------------------------------------------------------- Money */

/** The dashboard's own finance row (`dashboardFinanceRows`), narrowed to what the brief reads. */
export type BriefFinanceRow = DutySiteRow & {
  unit_id: string;
  invoice_amount: number;
  variance: number;
  variance_pct: number;
  invoice_parts?: { key: string; taxable: number; computed?: number; issued?: boolean }[];
};

/** What is still to be invoiced at a site: its live amount less any split part already issued. */
export function amountStillToInvoice(row: BriefFinanceRow): number {
  const issued = (row.invoice_parts ?? [])
    .filter((p) => p.issued)
    .reduce((s, p) => s + (p.computed ?? p.taxable), 0);
  return Math.max(0, Math.round((row.invoice_amount - issued) * 100) / 100);
}

export type NotInvoiced = {
  lines: BriefLine[];
  sites: number;
  /** Sum of the known amounts (before GST); null while none is known. */
  value: number | null;
  calculating: number;
  blocked: number;
};

const STAGE_TEXT = {
  ready: (n: number, m: string) =>
    `${plural(n, "site")} approved for ${m} ${n === 1 ? "has" : "have"} no invoice yet`,
  in_progress: (n: number, m: string) =>
    `${plural(n, "site")} for ${m} ${n === 1 ? "has an invoice" : "have invoices"} started but the final invoice is not generated`,
} as const;

/** Approved attendance without a main final invoice — the invoice register's Ready and In progress stages. */
export function notInvoiced(
  months: MonthFacts[],
  finance: ReadonlyMap<string, ReadonlyMap<string, BriefFinanceRow>>,
): NotInvoiced {
  const lines: (BriefLine & { weight: number })[] = [];
  const total = { sites: 0, value: 0, known: 0, calculating: 0, blocked: 0 };
  for (const f of months) {
    const rows = finance.get(f.month.key);
    for (const stage of ["ready", "in_progress"] as const) {
      const ids = [...f.periods.keys()].filter((id) => f.statuses.get(id)?.invoice === stage);
      if (!ids.length) continue;
      let value = 0,
        known = 0,
        blocked = 0;
      for (const id of ids) {
        const row = rows?.get(id);
        if (row?.totals_status === "ready") {
          value += amountStillToInvoice(row);
          known++;
        } else if (row?.totals_status === "failed") blocked++;
      }
      const calculating = ids.length - known - blocked;
      total.sites += ids.length;
      total.value += value;
      total.known += known;
      total.calculating += calculating;
      total.blocked += blocked;
      lines.push({
        id: `inv:${f.month.key}:${stage}`,
        text: STAGE_TEXT[stage](ids.length, f.month.label),
        detail: ["Before GST", missingAmounts(calculating, blocked)].filter(Boolean).join(" · "),
        figure: known ? inr(value) : calculating ? "Calculating" : "No amount",
        tone: "warn",
        to: "/admin/invoice",
        search: dashboardRegisterSearch(f.month.monthIdx, f.month.year, "all", stage),
        weight: value,
      });
    }
  }
  return {
    lines: lines.sort((a, b) => b.weight - a.weight).map(({ weight: _w, ...l }) => l),
    sites: total.sites,
    value: total.known ? Math.round(total.value * 100) / 100 : null,
    calculating: total.calculating,
    blocked: total.blocked,
  };
}

/** Client sites whose figures are missing: still being worked out, or blocked (the engine saved a reason). */
export function missingFigures(rows: Iterable<BriefFinanceRow>): {
  calculating: number;
  blocked: number;
} {
  const out = { calculating: 0, blocked: 0 };
  for (const r of rows) {
    if (r.internal || r.totals_status === "ready") continue;
    if (r.totals_status === "failed") out.blocked++;
    else out.calculating++;
  }
  return out;
}

/** Never let a partial sum read as the whole. */
export function missingAmounts(calculating: number, blocked: number): string {
  return [
    calculating ? `${plural(calculating, "site")} still being calculated` : "",
    blocked ? `${plural(blocked, "site")} cannot be calculated` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export const UNPAID_AGES = [
  { key: "90", label: "Over 90 days", from: 91, to: Infinity },
  { key: "61", label: "61–90 days", from: 61, to: 90 },
  { key: "31", label: "31–60 days", from: 31, to: 60 },
  { key: "0", label: "0–30 days", from: 0, to: 30 },
] as const;

/** Invoices with money still to come, grouped by days since the invoice date (oldest group first). */
export function unpaidByAge(rows: readonly BoardRow[], today: string) {
  return UNPAID_AGES.map((a) => {
    const list = rows
      .filter((r) => {
        const d = Math.max(0, daysBetween(r.invoice_date, today));
        return d >= a.from && d <= a.to;
      })
      .sort((x, y) => y.due - x.due);
    return {
      ...a,
      due: Math.round(list.reduce((s, r) => s + r.due, 0) * 100) / 100,
      lines: list.map(
        (r): BriefLine => ({
          id: `due:${r.id}`,
          text: `${r.party_name || r.invoice_no} has not paid ${r.due < r.total ? "the rest of " : ""}invoice ${r.invoice_no}`,
          detail: `Invoice date ${dayLabel(r.invoice_date)}, ${plural(Math.max(0, daysBetween(r.invoice_date, today)), "day")} ago`,
          figure: inr(r.due),
          tone: a.from > 30 ? "bad" : "warn",
          to: "/admin/invoice/$unitId",
          params: { unitId: r.unit_id },
          search: { start: r.period_start, end: r.period_end },
        }),
      ),
    };
  });
}

/** The payroll engine's wording for a role without a rate, as saved in `finance_period_totals.last_error`. */
export const MISSING_RATE_TEXT = "No saved contract rate";

/** "Payroll blocked — Role A: No saved contract rate …; Role B: …" → ["Role A", "Role B"]. */
export function rolesWithoutRate(reason: string): string[] {
  const roles = reason
    .replace(/^Payroll blocked\s*—\s*/, "")
    .split(/;\s*/)
    .filter((p) => p.includes(MISSING_RATE_TEXT))
    .map((p) =>
      p
        .split(":")[0]
        .replace(/\s*\([^)]*\)\s*$/, "")
        .trim(),
    )
    .filter(Boolean);
  return [...new Set(roles)];
}

export function missingRateLines(
  blocked: readonly { unit_id: string; month: BriefMonth; reason: string }[],
  siteName: (id: string) => string,
): BriefLine[] {
  const sites = new Map<string, { months: Map<string, string>; roles: Set<string> }>();
  for (const b of blocked) {
    const s = sites.get(b.unit_id) ?? {
      months: new Map<string, string>(),
      roles: new Set<string>(),
    };
    s.months.set(b.month.key, b.month.label);
    rolesWithoutRate(b.reason).forEach((r) => s.roles.add(r));
    sites.set(b.unit_id, s);
  }
  return [...sites]
    .sort(
      (a, b) => b[1].months.size - a[1].months.size || siteName(a[0]).localeCompare(siteName(b[0])),
    )
    .map(([id, s]) => ({
      id: `rate:${id}`,
      text: `${siteName(id)} has no rate for ${[...s.roles].join(", ") || "a role that worked"}`,
      detail: `${[...s.months]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, l]) => l)
        .join(", ")} — pay and invoice cannot be calculated`,
      figure: plural(s.months.size, "month"),
      tone: "bad" as const,
      to: "/admin/contracts/client-contracts",
      search: { unit: id },
    }));
}

/* ---------------------------------------------------------- Who must act */

export type PendingPerson = {
  kind: string;
  id: string;
  person_id: string;
  full_name: string;
  designation: string | null;
};
export type PersonToAct = {
  id: string;
  name: string;
  designation: string | null;
  items: { line: BriefLine; since: string }[];
};

/** Per person: every waiting item they can decide, plus their own past-due tasks. Most items first, then oldest. */
export function peopleToAct(
  pending: readonly BriefPending[],
  people: readonly PendingPerson[],
  tasks: readonly BriefTask[],
  nameOf: (id: string) => string | undefined,
  now = Date.now(),
): PersonToAct[] {
  const byItem = new Map(pending.map((i) => [`${i.kind}:${i.id}`, i]));
  const out = new Map<string, PersonToAct>();
  const add = (
    id: string,
    name: string,
    designation: string | null,
    since: string,
    line: BriefLine,
  ) => {
    const p = out.get(id) ?? { id, name, designation, items: [] };
    p.designation ??= designation;
    p.items.push({ since, line });
    out.set(id, p);
  };
  for (const w of people) {
    const i = byItem.get(`${w.kind}:${w.id}`);
    if (!i) continue;
    add(w.person_id, w.full_name, w.designation, i.since, {
      id: `${w.kind}:${w.id}`,
      text: i.title,
      detail: [i.workflow, i.step].filter(Boolean).join(" · "),
      figure: waitedDays(i.since, now),
      tone: isPendingLate(i.since, now) ? "bad" : "warn",
      ...briefLink(i.link),
    });
  }
  for (const t of overdueTasks(tasks, now)) {
    if (!t.assignee_id) continue;
    add(t.assignee_id, nameOf(t.assignee_id) ?? "Someone", null, t.due_at!, {
      id: `task:${t.id}`,
      text: t.title,
      detail: "Task past its due date",
      figure: `${waitedDays(t.due_at!, now)} late`,
      tone: "bad",
      to: "/admin/tasks",
      search: { task: t.id },
    });
  }
  for (const p of out.values()) p.items.sort((a, b) => a.since.localeCompare(b.since));
  return [...out.values()].sort(
    (a, b) =>
      b.items.length - a.items.length ||
      a.items[0].since.localeCompare(b.items[0].since) ||
      a.name.localeCompare(b.name),
  );
}

/* -------------------------------------------------------- Early warnings */

/** Same sites as the dashboard's "Sites short on duty"; most missing duties first, unmarked sheets last. */
export function shortSiteLines(
  rows: readonly BriefFinanceRow[],
  siteName: (id: string) => string,
  today: string,
) {
  const { short, checked } = shortDutySites(rows, today);
  const lines = [...short]
    .sort((a, b) => Number(a.s.actual === 0) - Number(b.s.actual === 0) || a.s.gap - b.s.gap)
    .map(
      ({ r, s }): BriefLine => ({
        id: `short:${r.unit_id}`,
        text:
          s.actual === 0
            ? `${siteName(r.unit_id)} has no duty marked for this period`
            : `${siteName(r.unit_id)} is short by ${plural(Math.round(-s.gap), "duty", "duties")}`,
        detail:
          s.actual === 0
            ? `${count(Math.round(s.expected))} duties agreed — fill the attendance first`
            : `${count(Math.round(s.actual))} done of ${count(Math.round(s.expected))} agreed${s.partial ? " so far" : ""}`,
        figure: `−${Math.abs(Math.round((s.pct ?? 0) * 100))}%`,
        tone: s.actual === 0 ? "warn" : "bad",
        to: "/admin/invoice/$unitId",
        params: { unitId: r.unit_id },
        search: { start: r.period_start, end: r.period_end },
      }),
    );
  return { lines, checked };
}

/**
 * Margin of each site's latest completed period against the completed period before it (completed =
 * attendance approved and the total calculated). Most rupees lost first.
 */
export function marginFalls(
  months: MonthFacts[],
  finance: ReadonlyMap<string, ReadonlyMap<string, BriefFinanceRow>>,
  siteName: (id: string) => string,
) {
  const done = new Map<string, { month: BriefMonth; row: BriefFinanceRow }[]>();
  for (const f of months) {
    for (const [id, row] of finance.get(f.month.key) ?? []) {
      if (
        f.statuses.get(id)?.attendance !== "approved" ||
        row.internal ||
        row.totals_status !== "ready" ||
        !(row.invoice_amount > 0)
      )
        continue;
      const list = done.get(id) ?? [];
      if (list.length < 2) done.set(id, [...list, { month: f.month, row }]);
    }
  }
  let compared = 0;
  const falls: { line: BriefLine; lost: number }[] = [];
  for (const [id, [now, before]] of done) {
    if (!before) continue;
    compared++;
    const fall = before.row.variance_pct - now.row.variance_pct;
    if (fall < MARGIN_FALL_POINTS) continue;
    // The percentage is on our cost, and cost = invoice ÷ (1 + margin).
    const lost = (fall / 100) * (now.row.invoice_amount / (1 + now.row.variance_pct / 100));
    falls.push({
      lost,
      line: {
        id: `margin:${id}`,
        text: `${siteName(id)} margin fell from ${oneDp(before.row.variance_pct)}% to ${oneDp(now.row.variance_pct)}%`,
        detail: `${before.month.label} to ${now.month.label} · about ${inr(Math.round(lost * 100) / 100)} less profit`,
        figure: `−${oneDp(fall)} pts`,
        tone: now.row.variance_pct < 0 ? "bad" : "warn",
        to: "/admin/invoice/$unitId",
        params: { unitId: id },
        search: { start: now.row.period_start, end: now.row.period_end },
      },
    });
  }
  return {
    lines: falls.sort((a, b) => b.lost - a.lost).map((f) => f.line),
    compared,
    single: done.size - compared,
  };
}

/** Agreements ending within 7 / 30 / 60 days; each link lists exactly the contracts counted. */
export function endingContractLines(
  expiring: readonly ExpiringContract[],
  today: string,
): BriefLine[] {
  return [7, 30, 60].flatMap((days): BriefLine[] => {
    const list = expiring.filter((c) =>
      contractEndsWithin({ status: c.status, endDate: c.end_date }, days, today),
    );
    if (!list.length) return [];
    const first = list.map((c) => c.end_date).sort()[0];
    return [
      {
        id: `ends:${days}`,
        text: `${plural(list.length, "client agreement")} ${list.length === 1 ? "ends" : "end"} by ${dayLabel(addDaysISO(today, days))} (${days} days)`,
        detail: `First one ends on ${dayLabel(first)} — renew before then or the site drops out of attendance and billing`,
        figure: count(list.length),
        tone: days === 7 ? "bad" : days === 30 ? "warn" : "plain",
        to: "/admin/contracts/client-contracts",
        search: { renewals: days },
      },
    ];
  });
}

export type OverworkedPerson = {
  candidate_id: string;
  employee_code: string | null;
  full_name: string | null;
  duties: number;
  site_count: number;
};

/** People above the attendance page's duty limit for one month (its "Compliance" tile). */
export function overLimitLines(
  months: readonly { month: BriefMonth; people: readonly OverworkedPerson[] }[],
  limit: number,
): BriefLine[] {
  return months
    .flatMap(({ month, people }) => people.map((p) => ({ month, p, duties: Number(p.duties) })))
    .filter((x) => x.duties > limit)
    .sort((a, b) => b.duties - a.duties)
    .map(({ month, p, duties }) => ({
      id: `over:${month.key}:${p.candidate_id}`,
      text: `${p.full_name || p.employee_code || "A guard"} has ${upTo2(duties)} duties in ${month.label}`,
      detail: `${upTo2(duties - limit)} above the limit of ${limit}, at ${plural(p.site_count, "site")} — check for double marking`,
      figure: upTo2(duties),
      tone: "warn" as const,
      to: "/admin/attendance",
      search: {
        ...dashboardRegisterSearch(month.monthIdx, month.year, "all"),
        ...(p.employee_code ? { over: p.employee_code } : {}),
      },
    }));
}
