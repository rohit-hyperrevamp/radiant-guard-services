import { describe, expect, it } from "vitest";
import {
  daysHeld,
  inIssueTab,
  indiaToday,
  issueFormProblem,
  issueState,
  returnFormProblem,
} from "./asset-issues";
import { notificationModuleKey } from "./notification-access";

describe("asset issues", () => {
  it("uses the India date, not UTC", () => {
    // 20:00 UTC on 12 Dec is 01:30 on 13 Dec in India.
    expect(indiaToday(new Date("2026-12-12T20:00:00Z"))).toBe("2026-12-13");
    expect(indiaToday(new Date("2026-12-12T18:00:00Z"))).toBe("2026-12-12");
  });

  it("counts days held up to the return date or today", () => {
    expect(daysHeld("2026-12-01", null, "2026-12-13")).toBe(12);
    expect(daysHeld("2026-12-01", "2026-12-05", "2026-12-13")).toBe(4);
    expect(daysHeld("2026-12-13", null, "2026-12-13")).toBe(0);
    expect(daysHeld("2026-02-27", "2026-03-01")).toBe(2);
  });

  it("derives open / overdue / returned / lost", () => {
    const today = "2026-12-13";
    expect(
      issueState({ returned_on: null, condition_in: null, expected_return: null }, today),
    ).toBe("open");
    expect(
      issueState({ returned_on: null, condition_in: null, expected_return: "2026-12-13" }, today),
    ).toBe("open");
    expect(
      issueState({ returned_on: null, condition_in: null, expected_return: "2026-12-12" }, today),
    ).toBe("overdue");
    expect(
      issueState(
        { returned_on: "2026-12-10", condition_in: "good", expected_return: "2026-12-01" },
        today,
      ),
    ).toBe("returned");
    expect(
      issueState({ returned_on: "2026-12-10", condition_in: "lost", expected_return: null }, today),
    ).toBe("lost");
  });

  it("splits the register tabs", () => {
    expect(inIssueTab({ returned_on: null }, "open")).toBe(true);
    expect(inIssueTab({ returned_on: null }, "returned")).toBe(false);
    expect(inIssueTab({ returned_on: "2026-12-01" }, "returned")).toBe(true);
    expect(inIssueTab({ returned_on: "2026-12-01" }, "all")).toBe(true);
  });

  it("checks the issue form like the database", () => {
    const ok = { assetId: "a", candidateId: "c", issuedOn: "2026-12-13", expectedReturn: "" };
    expect(issueFormProblem(ok, "2026-12-13")).toBeNull();
    expect(issueFormProblem({ ...ok, candidateId: "" }, "2026-12-13")).toMatch(/who receives/);
    expect(issueFormProblem({ ...ok, issuedOn: "2026-12-14" }, "2026-12-13")).toMatch(/future/);
    expect(issueFormProblem({ ...ok, expectedReturn: "2026-12-12" }, "2026-12-13")).toMatch(
      /before the issue date/,
    );
  });

  it("checks the return form like the database", () => {
    const ok = {
      issuedOn: "2026-12-01",
      returnedOn: "2026-12-13",
      condition: "good",
      note: "",
      recovery: "",
    };
    expect(returnFormProblem(ok, "2026-12-13")).toBeNull();
    expect(returnFormProblem({ ...ok, returnedOn: "2026-11-30" }, "2026-12-13")).toMatch(
      /before the issue date/,
    );
    expect(returnFormProblem({ ...ok, returnedOn: "2026-12-14" }, "2026-12-13")).toMatch(/future/);
    expect(returnFormProblem({ ...ok, condition: "lost" }, "2026-12-13")).toMatch(/what happened/);
    expect(
      returnFormProblem(
        { ...ok, condition: "lost", note: "Lost on bus", recovery: "500" },
        "2026-12-13",
      ),
    ).toBeNull();
    expect(returnFormProblem({ ...ok, recovery: "-1" }, "2026-12-13")).toMatch(/negative/);
  });

  it("employee notices are not hidden behind a module", () => {
    expect(notificationModuleKey("held_asset_issued")).toBeNull();
    expect(notificationModuleKey("held_asset_returned")).toBeNull();
  });
});
