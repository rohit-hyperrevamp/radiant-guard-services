/**
 * My brief: one person's own page of what to do today. Company-wide figures stay on the leadership
 * brief (`morning-brief.ts`); this one shows only the person's own waiting work and, for people who
 * work on sheets, payroll or invoices, the sites they look after. Pure; `use-my-brief.ts` reads the data.
 */
import type { ExpiringContract } from "@/lib/dashboard-master-counts";
import { contractEndsWithin } from "@/lib/contract-renewals";
import type { MyPendingGroup } from "@/lib/my-pending";
import { splitPendingLink } from "@/lib/my-pending";
import {
  count,
  dayLabel,
  daysBetween,
  lateSheetIds,
  type BriefLine,
  type MonthFacts,
} from "@/lib/morning-brief";
import { dashboardRegisterSearch, matchesAttendanceStatus } from "@/lib/register-summary";

const days = (n: number) => `${count(n)} ${n === 1 ? "day" : "days"}`;

/** Which sites the brief covers. Own sites win; everyone's sites only for people whose access covers every client. */
export function briefSiteIds(all: readonly string[], own: ReadonlySet<string>, coversAll: boolean) {
  const mine = all.filter((id) => own.has(id));
  if (mine.length) return { ids: mine, own: true };
  return { ids: coversAll ? [...all] : [], own: false };
}

/** Each part of the brief shows only to people who do that work: they may edit it, or the sites are theirs. */
export function briefParts(a: {
  ownSites: boolean;
  sites: number;
  view: { attendance: boolean; payroll: boolean; invoice: boolean; contracts: boolean };
  edit: { attendance: boolean; payroll: boolean; invoice: boolean; contracts: boolean };
}) {
  const has = a.sites > 0;
  return {
    attendance: has && a.view.attendance && (a.ownSites || a.edit.attendance),
    payroll: has && a.view.payroll && a.edit.payroll,
    invoice: has && a.view.invoice && a.edit.invoice,
    contracts: has && a.view.contracts && (a.ownSites || a.edit.contracts),
  };
}

/** "My pending" as brief lines, urgent first. Unread notices stay with the bell. */
export function myWorkLines(groups: readonly MyPendingGroup[], now = Date.now()): BriefLine[] {
  return groups
    .filter((g) => g.kind !== "notification")
    .flatMap((g) =>
      g.items.map((i) => {
        const due = i.due_at ? Date.parse(i.due_at) - now : null;
        const waited = i.since ? Math.floor((now - Date.parse(i.since)) / 86_400_000) : 0;
        const figure =
          due != null && due < 0
            ? `${days(Math.max(1, Math.round(-due / 86_400_000)))} late`
            : due != null && due < 86_400_000
              ? "Due today"
              : due != null
                ? `Due in ${days(Math.round(due / 86_400_000))}`
                : waited > 0
                  ? days(waited)
                  : "New";
        const bad = i.severity === "high" || (due != null && due < 0);
        return {
          rank: bad ? 0 : 1,
          line: {
            id: i.item_key,
            text: i.title,
            detail: [g.label, i.detail].filter(Boolean).join(" · "),
            figure,
            tone: bad ? ("bad" as const) : ("warn" as const),
            ...splitPendingLink(i.link),
          },
        };
      }),
    )
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.line);
}

const SHEET_TEXT = {
  submitted: "attendance waits for approval",
  in_progress: "attendance is marked but not submitted",
  open: "attendance is not marked",
} as const;

/** My own sites whose period has closed without an approved sheet: one line per site, longest waiting first. */
export function lateSiteLines(
  months: readonly MonthFacts[],
  filled: ReadonlyMap<string, ReadonlySet<string>>,
  siteName: (id: string) => string,
  today: string,
): BriefLine[] {
  return months
    .flatMap((f) =>
      lateSheetIds(f, today).map((id) => {
        const p = f.periods.get(id)!;
        const s = f.statuses.get(id);
        const marked = !!filled.get(f.month.key)?.has(id);
        const stage = (["submitted", "in_progress", "open"] as const).find((k) =>
          matchesAttendanceStatus(s, k, marked),
        );
        const late = daysBetween(p.end, today);
        return {
          late,
          line: {
            id: `sheet:${f.month.key}:${id}`,
            text: `${siteName(id)}: ${SHEET_TEXT[stage ?? "open"]}`,
            detail: `${f.month.label} · period closed on ${dayLabel(p.end)}`,
            figure: `${days(late)} late`,
            tone: "bad" as const,
            to: "/admin/attendance/$unitId",
            params: { unitId: id },
            search: { start: p.start, end: p.end },
          },
        };
      }),
    )
    .sort((a, b) => b.late - a.late || a.line.text.localeCompare(b.line.text))
    .map((x) => x.line);
}

/** Approved sheets whose payroll (or invoice) is still to be made: per site for my own sites, else per month. */
export function toMakeLines(
  kind: "payroll" | "invoice",
  months: readonly MonthFacts[],
  siteName: (id: string) => string,
  perSite: boolean,
): { lines: BriefLine[]; sites: number } {
  const lines: BriefLine[] = [];
  let sites = 0;
  const stages = kind === "payroll" ? (["ready"] as const) : (["ready", "in_progress"] as const);
  for (const f of months) {
    for (const stage of stages) {
      const ids = [...f.periods.keys()].filter((id) => f.statuses.get(id)?.[kind] === stage);
      sites += ids.length;
      const todo =
        kind === "payroll"
          ? "payroll is not processed"
          : stage === "ready"
            ? "no invoice yet"
            : "invoice started, final one not generated";
      if (perSite)
        for (const id of ids)
          lines.push({
            id: `${kind}:${f.month.key}:${id}`,
            text: `${siteName(id)}: ${todo}`,
            detail: `${f.month.label} · attendance is approved`,
            figure: "To do",
            tone: "warn",
            to: `/admin/${kind}/$unitId`,
            params: { unitId: id },
            search: { ...f.periods.get(id)! },
          });
      else if (ids.length)
        lines.push({
          id: `${kind}:${f.month.key}:${stage}`,
          text: `${count(ids.length)} approved ${ids.length === 1 ? "site" : "sites"} for ${f.month.label}: ${todo}`,
          figure: count(ids.length),
          tone: "warn",
          to: `/admin/${kind}`,
          search: dashboardRegisterSearch(f.month.monthIdx, f.month.year, "all", stage),
        });
    }
  }
  return { lines, sites };
}

/** My own sites' agreements ending within 60 days, soonest first. */
export function endingSiteLines(
  expiring: readonly ExpiringContract[],
  siteName: (id: string) => string,
  today: string,
): BriefLine[] {
  return expiring
    .filter((c) => contractEndsWithin({ status: c.status, endDate: c.end_date }, 60, today))
    .sort((a, b) => a.end_date.localeCompare(b.end_date))
    .map((c) => {
      const left = daysBetween(today, c.end_date);
      return {
        id: `ends:${c.id}`,
        text: `${siteName(c.unit_id)}: agreement ends on ${dayLabel(c.end_date)}`,
        detail: "Renew before then or the site drops out of attendance and billing",
        figure: left === 0 ? "Today" : days(left),
        tone: left <= 7 ? ("bad" as const) : ("warn" as const),
        to: "/admin/contracts/client-contracts",
        search: { unit: c.unit_id },
      };
    });
}
