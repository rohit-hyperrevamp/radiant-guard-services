import { describe, expect, it } from "vitest";
import {
  briefParts,
  briefSiteIds,
  endingSiteLines,
  lateSiteLines,
  myWorkLines,
  toMakeLines,
} from "./my-brief";
import { briefMonths, type MonthFacts } from "./morning-brief";
import type { MyPendingGroup } from "./my-pending";
import type { PeriodStatus } from "./period-status";

const TODAY = "2026-12-25";
const NOW = Date.parse("2026-12-25T06:00:00Z");
const [dec] = briefMonths(TODAY);
const st = (attendance: string, payroll = "open", invoice = "open") =>
  ({ attendance, payroll, invoice }) as unknown as PeriodStatus;
const facts = (rows: Record<string, PeriodStatus>, end = "2026-12-20"): MonthFacts => ({
  month: dec,
  periods: new Map(Object.keys(rows).map((id) => [id, { start: "2026-11-21", end }])),
  statuses: new Map(Object.entries(rows)),
});
const name = (id: string) => `Site ${id}`;

describe("my brief", () => {
  it("own sites win; without any, only people covering every client see all", () => {
    expect(briefSiteIds(["a", "b", "c"], new Set(["b", "x"]), true)).toEqual({
      ids: ["b"],
      own: true,
    });
    expect(briefSiteIds(["a", "b"], new Set(), true)).toEqual({ ids: ["a", "b"], own: false });
    expect(briefSiteIds(["a", "b"], new Set(), false)).toEqual({ ids: [], own: false });
  });

  it("shows a part only to people who do that work", () => {
    const yes = { attendance: true, payroll: true, invoice: true, contracts: true };
    const no = { attendance: false, payroll: false, invoice: false, contracts: false };
    // Views everything, edits nothing, has no sites of their own: nothing to do.
    expect(briefParts({ ownSites: false, sites: 9, view: yes, edit: no })).toEqual(no);
    // Own sites: their sheets and renewals, never payroll or invoice without the right to make them.
    expect(briefParts({ ownSites: true, sites: 2, view: yes, edit: no })).toEqual({
      ...no,
      attendance: true,
      contracts: true,
    });
    expect(
      briefParts({ ownSites: false, sites: 9, view: { ...no, invoice: true }, edit: yes }),
    ).toEqual({ ...no, invoice: true });
    expect(briefParts({ ownSites: false, sites: 0, view: yes, edit: yes })).toEqual(no);
  });

  it("my work: urgent first, unread notices left to the bell", () => {
    const item = (item_key: string, over = {}) => ({
      kind: "task",
      item_key,
      title: item_key,
      detail: null,
      count: 1,
      due_at: null,
      since: null,
      link: "/admin/tasks?a=1",
      severity: "normal",
      ref: null,
      ...over,
    });
    const group = (kind: string, items: ReturnType<typeof item>[]): MyPendingGroup => ({
      kind,
      label: kind,
      total: 1,
      high: 0,
      items,
    });
    const lines = myWorkLines(
      [
        group("task", [
          item("later", { due_at: "2026-12-28T06:00:00Z" }),
          item("late", { due_at: "2026-12-23T06:00:00Z" }),
        ]),
        group("notification", [item("bell")]),
      ],
      NOW,
    );
    expect(lines.map((l) => [l.id, l.figure])).toEqual([
      ["late", "2 days late"],
      ["later", "Due in 3 days"],
    ]);
    expect(lines[0]).toMatchObject({ to: "/admin/tasks", search: { a: "1" } });
  });

  it("late sheets: one line per own site, opening that sheet", () => {
    const f = facts({ a: st("draft"), b: st("submitted"), c: st("approved") });
    const lines = lateSiteLines([f], new Map([[dec.key, new Set(["a"])]]), name, TODAY);
    expect(lines.map((l) => l.text)).toEqual([
      "Site a: attendance is marked but not submitted",
      "Site b: attendance waits for approval",
    ]);
    expect(lines[0]).toMatchObject({
      figure: "5 days late",
      params: { unitId: "a" },
      search: { start: "2026-11-21", end: "2026-12-20" },
    });
    expect(lateSiteLines([facts({ a: st("open") }, "2026-12-31")], new Map(), name, TODAY)).toEqual(
      [],
    );
  });

  it("payroll and invoices to make: per site for own sites, per month for everyone", () => {
    const f = facts({
      a: st("approved", "ready", "ready"),
      b: st("approved", "processed", "in_progress"),
      c: st("open"),
    });
    expect(toMakeLines("payroll", [f], name, true)).toMatchObject({
      sites: 1,
      lines: [{ to: "/admin/payroll/$unitId", params: { unitId: "a" } }],
    });
    const inv = toMakeLines("invoice", [f], name, false);
    expect(inv.sites).toBe(2);
    expect(inv.lines.map((l) => l.search?.status)).toEqual(["ready", "in_progress"]);
  });

  it("agreements of own sites, soonest first", () => {
    const c = (id: string, end_date: string) => ({
      id,
      contract_code: id,
      unit_id: id,
      status: "active",
      end_date,
    });
    const lines = endingSiteLines(
      [c("b", "2027-01-20"), c("a", "2026-12-28"), c("z", "2027-06-01")],
      name,
      TODAY,
    );
    expect(lines.map((l) => [l.figure, l.tone])).toEqual([
      ["3 days", "bad"],
      ["26 days", "warn"],
    ]);
  });
});
