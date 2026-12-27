import { describe, expect, it } from "vitest";
import {
  amountStillToInvoice,
  briefLink,
  briefMonths,
  endingContractLines,
  freshDocumentLines,
  lateAttendanceLines,
  lateWaitingLines,
  marginFalls,
  missingAmounts,
  missingFigures,
  missingRateLines,
  notInvoiced,
  overdueTaskLines,
  overLimitLines,
  peopleToAct,
  rolesWithoutRate,
  shortSiteLines,
  unpaidByAge,
  type BriefFinanceRow,
  type BriefPending,
  type BriefTask,
  type MonthFacts,
} from "./morning-brief";
import type { PeriodStatus } from "./period-status";

const TODAY = "2026-12-25";
const NOW = Date.parse("2026-12-25T06:00:00Z");
const [dec, nov, oct] = briefMonths(TODAY);
const status = (attendance: string, invoice = "open") =>
  ({ attendance, payroll: "open", invoice }) as unknown as PeriodStatus;
const facts = (
  month: typeof dec,
  rows: Record<string, [string, string, PeriodStatus]>,
): MonthFacts => ({
  month,
  periods: new Map(Object.entries(rows).map(([id, [start, end]]) => [id, { start, end }])),
  statuses: new Map(Object.entries(rows).map(([id, r]) => [id, r[2]])),
});
const fin = (unit_id: string, over: Partial<BriefFinanceRow> = {}): BriefFinanceRow => ({
  unit_id,
  internal: false,
  totals_status: "ready",
  committed_duties: 100,
  billed_duties: 100,
  period_start: "2026-11-21",
  period_end: "2026-12-20",
  invoice_amount: 1000,
  variance: 100,
  variance_pct: 10,
  invoice_parts: [],
  ...over,
});
const waiting = (over: Partial<BriefPending>): BriefPending => ({
  kind: "approval",
  id: "a",
  title: "Item",
  workflow: "Flow",
  step: "Step",
  waiting_on: ["Person One"],
  waiting_count: 1,
  since: "2026-12-20T06:00:00Z",
  link: "/admin/approvals",
  mine_to_act: false,
  ...over,
});
const task = (over: Partial<BriefTask>): BriefTask => ({
  id: "t",
  title: "Task",
  status: "open",
  review_status: null,
  due_at: "2026-12-20T06:00:00Z",
  assignment_group_id: null,
  assignee_id: "p1",
  ...over,
});
const name = (id: string) => `Site ${id}`;

describe("morning brief", () => {
  it("walks back over a year end", () => {
    expect(briefMonths("2027-02-03").map((m) => m.key)).toEqual([
      "2027-02",
      "2027-01",
      "2026-12",
      "2026-11",
    ]);
  });

  it("late attendance: only closed periods, split by window while a month is running", () => {
    const lines = lateAttendanceLines(
      [
        facts(dec, {
          a: ["2026-11-21", "2026-12-20", status("open")],
          b: ["2026-11-21", "2026-12-20", status("approved")],
          c: ["2026-12-01", "2026-12-31", status("open")],
        }),
        facts(nov, {
          a: ["2026-10-21", "2026-11-20", status("submitted")],
          b: ["2026-10-21", "2026-11-20", status("open")],
        }),
      ],
      new Map([
        ["2026-12", new Set<string>()],
        ["2026-11", new Set(["b"])],
      ]),
      () => ({ key: "21-20", label: "21 to 20" }),
      TODAY,
    );
    expect(lines.map((l) => [l.figure, l.search])).toEqual([
      ["1", expect.objectContaining({ month: 10, window: "all", status: "submitted" })],
      ["1", expect.objectContaining({ month: 10, window: "all", status: "in_progress" })],
      ["1", expect.objectContaining({ month: 11, window: "21-20", status: "open" })],
    ]);
  });

  it("waiting list keeps only items over 3 days and names who holds them", () => {
    const items = [
      waiting({}),
      waiting({ id: "new", since: "2026-12-24T06:00:00Z" }),
      waiting({ id: "none", waiting_on: [], waiting_count: 0 }),
      waiting({ id: "many", waiting_on: ["A", "B", "C"], waiting_count: 7 }),
      waiting({
        id: "doc",
        kind: "documents",
        title: "2 documents",
        since: "2026-12-24T06:00:00Z",
      }),
    ];
    const lines = lateWaitingLines(items, NOW);
    expect(lines).toHaveLength(3);
    expect(lines[0].figure).toBe("5 days");
    expect(lines.find((l) => l.id.endsWith("none"))!.detail).toContain("No approver is set");
    expect(lines.find((l) => l.id.endsWith("many"))!.detail).toContain("A or B or 5 more");
    expect(freshDocumentLines(items, NOW).map((l) => l.text)).toEqual(["2 documents"]);
    expect(briefLink("/admin/x?a=1&b=2")).toEqual({ to: "/admin/x", search: { a: "1", b: "2" } });
  });

  it("past-due tasks count one per assignment; finished ones never", () => {
    const lines = overdueTaskLines(
      [
        task({ id: "1", assignment_group_id: "g" }),
        task({ id: "2", assignment_group_id: "g", assignee_id: "p2" }),
        task({ id: "3", status: "completed" }),
        task({ id: "4", due_at: "2026-12-30T00:00:00Z" }),
      ],
      (id) => id,
      NOW,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].detail).toContain("p1, p2");
  });

  it("money to invoice never hides what is still being calculated", () => {
    const months = [
      facts(dec, {
        a: ["2026-11-21", "2026-12-20", status("approved", "ready")],
        b: ["2026-11-21", "2026-12-20", status("approved", "ready")],
        c: ["2026-11-21", "2026-12-20", status("approved", "ready")],
        d: ["2026-11-21", "2026-12-20", status("approved", "processed")],
      }),
    ];
    const rows = new Map([
      ["a", fin("a", { invoice_parts: [{ key: "x", taxable: 200, issued: true }] })],
      ["b", fin("b", { totals_status: "failed" })],
    ]);
    const r = notInvoiced(months, new Map([["2026-12", rows]]));
    expect(r).toMatchObject({ sites: 3, value: 800, calculating: 1, blocked: 1 });
    expect(r.lines[0].detail).toBe(
      "Before GST · 1 site still being calculated, 1 site cannot be calculated",
    );
    const none = notInvoiced(months, new Map());
    expect(none.value).toBeNull();
    expect(none.lines[0].figure).toBe("Calculating");
    expect(amountStillToInvoice(fin("a"))).toBe(1000);
    expect(missingAmounts(0, 0)).toBe("");
    expect(
      missingFigures([
        fin("a"),
        fin("b", { totals_status: "failed" }),
        fin("c", { totals_status: "pending" }),
        fin("d", { totals_status: "pending", internal: true }),
      ]),
    ).toEqual({ calculating: 1, blocked: 1 });
  });

  it("unpaid invoices fall in exactly one age group", () => {
    const row = (id: string, invoice_date: string) => ({
      id,
      invoice_no: id,
      party_name: "Client",
      invoice_date,
      total: 100,
      due: 40,
      unit_id: "u",
      period_start: "2026-08-21",
      period_end: "2026-09-20",
    });
    const ages = unpaidByAge(
      [
        row("d0", TODAY),
        row("d30", "2026-11-25"),
        row("d31", "2026-11-24"),
        row("d91", "2026-09-25"),
        row("future", "2026-12-28"),
      ],
      TODAY,
    );
    expect(ages.map((a) => a.lines.length)).toEqual([1, 0, 1, 3]);
    expect(ages[3].due).toBe(120);
  });

  it("missing rate: one line per site with its roles and months", () => {
    const reason =
      "Payroll blocked — Guard (12h): No saved contract rate for this role; Gunman: No saved contract rate for this role; Other: something else";
    expect(rolesWithoutRate(reason)).toEqual(["Guard", "Gunman"]);
    const lines = missingRateLines(
      [
        { unit_id: "a", month: dec, reason },
        { unit_id: "a", month: oct, reason },
      ],
      name,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].detail).toMatch(/^Oct 2026, Dec 2026/);
    expect(lines[0].search).toEqual({ unit: "a" });
  });

  it("who must act: a shared item counts for each person, busiest first", () => {
    const people = peopleToAct(
      [waiting({}), waiting({ id: "b", since: "2026-12-10T06:00:00Z" })],
      [
        { kind: "approval", id: "a", person_id: "p1", full_name: "One", designation: null },
        { kind: "approval", id: "b", person_id: "p1", full_name: "One", designation: null },
        { kind: "approval", id: "a", person_id: "p2", full_name: "Two", designation: "Lead" },
        { kind: "approval", id: "gone", person_id: "p3", full_name: "Three", designation: null },
      ],
      [task({ assignee_id: "p1" })],
      () => "One",
      NOW,
    );
    expect(people.map((p) => [p.name, p.items.length])).toEqual([
      ["One", 3],
      ["Two", 1],
    ]);
    expect(people[0].items[0].line.id).toBe("approval:b");
  });

  it("short sites: most missing duties first, unmarked closed sheets last", () => {
    const { lines, checked } = shortSiteLines(
      [
        fin("a", { billed_duties: 80 }),
        fin("b", { billed_duties: 0 }),
        fin("c", { committed_duties: 1000, billed_duties: 700 }),
        fin("d", { billed_duties: 95 }),
      ],
      name,
      TODAY,
    );
    expect(checked).toBe(4);
    expect(lines.map((l) => l.id)).toEqual(["short:c", "short:a", "short:b"]);
    expect(lines[2].text).toContain("no duty marked");
  });

  it("margin compares the two latest approved periods and skips unapproved months", () => {
    const months = [
      facts(dec, {
        a: ["2026-11-21", "2026-12-20", status("approved")],
        b: ["2026-11-21", "2026-12-20", status("approved")],
      }),
      facts(nov, { a: ["2026-10-21", "2026-11-20", status("open")] }),
      facts(oct, { a: ["2026-09-21", "2026-10-20", status("approved")] }),
    ];
    const finance = new Map([
      [
        "2026-12",
        new Map([
          ["a", fin("a", { variance_pct: 6 })],
          ["b", fin("b")],
        ]),
      ],
      ["2026-11", new Map([["a", fin("a", { variance_pct: 50 })]])],
      ["2026-10", new Map([["a", fin("a", { variance_pct: 9 })]])],
    ]);
    const r = marginFalls(months, finance, name);
    expect(r).toMatchObject({ compared: 1, single: 1 });
    expect(r.lines[0].text).toBe("Site a margin fell from 9.00% to 6.00%");
    expect(r.lines[0].detail).toContain("₹30.00 less");
  });

  it("agreements ending: 7, 30 and 60 days, each including the shorter ones", () => {
    const c = (id: string, end_date: string) => ({
      id,
      contract_code: id,
      unit_id: id,
      status: "active",
      end_date,
    });
    const lines = endingContractLines(
      [c("a", "2026-12-28"), c("b", "2027-01-10"), c("c", "2027-02-20")],
      TODAY,
    );
    expect(lines.map((l) => [l.figure, l.search?.renewals])).toEqual([
      ["1", 7],
      ["2", 30],
      ["3", 60],
    ]);
    expect(endingContractLines([], TODAY)).toEqual([]);
  });

  it("guards over the limit open the attendance page on that person", () => {
    const p = (candidate_id: string, duties: number) => ({
      candidate_id,
      employee_code: candidate_id,
      full_name: "Guard",
      duties,
      site_count: 2,
    });
    const lines = overLimitLines([{ month: dec, people: [p("10", 31), p("11", 40.5)] }], 31);
    expect(lines).toHaveLength(1);
    expect(lines[0].figure).toBe("40.5");
    expect(lines[0].search).toMatchObject({ over: "11", window: "all" });
  });
});
