import { describe, expect, it } from "vitest";
import {
  istDate,
  keepWhoStillWorks,
  planPagesSync,
  type OurEmployee,
  type PagesEmployee,
  type PagesExit, pagesDesignation } from "./pages-employee-sync";

const pe = (o: Partial<PagesEmployee>): PagesEmployee => ({
  pid: 1,
  code: "50001",
  name: "A",
  mobile: "9000000001",
  active: true,
  ...o,
});
const our = (o: Partial<OurEmployee>): OurEmployee => ({
  id: "x",
  code: "50001",
  pid: null,
  mobile: "9000000001",
  status: "active",
  enabled: true,
  noHire: false,
  exitedInRadiant: false,
  joining: null,
  ...o,
});
const ex = (o: Partial<PagesExit>): PagesExit => ({
  pid: 1,
  code: "50001",
  mobile: null,
  date: "2026-11-29T18:30:00.000000Z",
  type: "Absconding",
  reason: "",
  status: "terminated",
  ...o,
});

describe("pages employee sync plan", () => {
  it("reads Pages dates as India dates", () => {
    expect(istDate("2026-11-29T18:30:00.000000Z")).toBe("2026-11-30");
    expect(istDate("2026-12-19")).toBe("2026-12-19");
  });
  it("creates active Pages employees missing here; a known mobile is the same person", () => {
    const plan = planPagesSync(
      [
        pe({ pid: 1, code: "50001", mobile: "9000000001" }),
        pe({ pid: 2, code: "50002", mobile: "9000000009" }),
        pe({ pid: 3, code: "50003", mobile: "9000000003", active: false }),
      ],
      [],
      [our({ id: "o9", code: "999", mobile: "9000000009" })],
    );
    expect(plan.create.map((p) => p.code)).toEqual(["50001"]);
    expect(plan.skipped).toHaveLength(0);
  });
  it("adds a new joiner Pages has verified but not switched on yet", () => {
    const plan = planPagesSync([pe({ pid: 7, code: "50746", mobile: "9000000007", active: false, joiner: true })], [], []);
    expect(plan.create.map((p) => p.code)).toEqual(["50746"]);
  });
  it("reports a joiner who already has an old record instead of adding them twice", () => {
    const plan = planPagesSync(
      [pe({ pid: 8, code: "50750", mobile: "9000000008", active: false, joiner: true })],
      [],
      [our({ id: "old", code: "48390", pid: 32906, mobile: "9000000008", status: "inactive" })],
    );
    expect(plan.create).toHaveLength(0);
    expect(plan.skipped.map((x) => x.why)).toEqual(["Rejoined in Pages with a new ID (was 48390)"]);
  });
  it("skips two new Pages employees sharing one mobile", () => {
    const plan = planPagesSync([pe({ pid: 1, code: "1" }), pe({ pid: 2, code: "2" })], [], []);
    expect(plan.create).toHaveLength(0);
    expect(plan.skipped).toHaveLength(2);
  });
  it("matches by Pages id, then employee ID, then mobile", () => {
    const plan = planPagesSync(
      [pe({ pid: 7, code: "X", mobile: "9111111111" })],
      [],
      [our({ id: "a", pid: 7, code: "OTHER", mobile: "9222222222" })],
    );
    expect(plan.create).toHaveLength(0);
  });
  it("exits people Pages marks terminated, with the India date and reason", () => {
    const plan = planPagesSync([pe({ active: false })], [ex({})], [our({ id: "a" })]);
    expect(plan.exit).toEqual([
      { id: "a", date: "2026-11-30", reason: "Absconding", note: "", pid: 1 },
    ]);
  });
  it("keeps a person with duties after the Pages exit and reports them", () => {
    const plan = planPagesSync([pe({ active: false })], [ex({})], [our({ id: "a" })]);
    const later = keepWhoStillWorks(plan, new Map([["a", { date: "2026-12-20", code: "1", name: "A" }]]));
    expect(later.exit).toHaveLength(0);
    expect(later.skipped.at(-1)?.why).toBe("Worked in Radiant until 2026-12-20, after the Pages exit 2026-11-30");
    expect(keepWhoStillWorks(plan, new Map([["a", { date: "2026-11-30", code: "1", name: "A" }]])).exit).toHaveLength(1);
  });
  it("uses the latest exit record and ignores reactivated ones", () => {
    const plan = planPagesSync(
      [pe({ active: false })],
      [ex({ status: "reactivated", date: "2026-12-05" }), ex({ date: "2026-11-01" })],
      [our({ id: "a" })],
    );
    expect(plan.exit).toHaveLength(0);
  });
  it("does not exit someone who rejoined here later, or whom Pages lists active", () => {
    expect(
      planPagesSync([pe({ active: false })], [ex({})], [our({ id: "a", joining: "2026-12-10" })])
        .exit,
    ).toHaveLength(0);
    expect(planPagesSync([pe({ active: true })], [ex({})], [our({ id: "a" })]).exit).toHaveLength(
      0,
    );
  });
  it("reactivates active Pages employees, but never a blacklisted or Radiant-exited one", () => {
    const pages = [
      pe({ pid: 1, code: "1", mobile: "9000000001" }),
      pe({ pid: 2, code: "2", mobile: "9000000002" }),
      pe({ pid: 3, code: "3", mobile: "9000000003" }),
    ];
    const ours = [
      our({ id: "a", code: "1", mobile: "9000000001", status: "inactive", enabled: false }),
      our({
        id: "b",
        code: "2",
        mobile: "9000000002",
        status: "inactive",
        enabled: false,
        noHire: true,
      }),
      our({
        id: "c",
        code: "3",
        mobile: "9000000003",
        status: "inactive",
        enabled: false,
        exitedInRadiant: true,
      }),
    ];
    const plan = planPagesSync(pages, [], ours);
    expect(plan.reactivate).toEqual([{ id: "a", pid: 1 }]);
    expect(plan.skipped.map((s) => s.code).sort()).toEqual(["2", "3"]);
  });
});

describe("an old ID's exit", () => {
  it("never switches off the person who came back with a new ID or now owns the number", () => {
    const ours = [our({ id: "new", code: "200", pid: 200, mobile: "9000000001", joining: null })];
    const old = { pid: 100, code: "100", mobile: "9000000001", date: "2027-01-02", type: "Absconding", reason: null, status: "terminated" };
    expect(planPagesSync([pe({ pid: 200, code: "200", mobile: "9000000001" })], [old], ours).exit).toEqual([]);
    const plan = planPagesSync([], [old], ours);
    expect(plan.exit).toEqual([]);
    expect(plan.skipped[0]?.why).toContain("another ID");
    expect(planPagesSync([], [{ ...old, pid: 200, code: "200" }], ours).exit).toHaveLength(1);
  });
});

describe("pagesDesignation", () => {
  it("drops the employee ID Pages adds behind office posts", () => {
    expect(pagesDesignation("Field Officer (50001)")).toBe("Field Officer");
    expect(pagesDesignation("CC TV Operator (LT3)")).toBe("CC TV Operator (LT3)");
    expect(pagesDesignation(null)).toBe("");
  });
});
