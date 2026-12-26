import { describe, expect, it } from "vitest";
import { DAILY_JOBS_MAX, dailyJobs, type DailyJobAccess } from "@/lib/daily-jobs";

const none: DailyJobAccess = {
  can: () => false,
  canSub: () => false,
  canAction: () => false,
  canSwitch: () => false,
  canExplicit: () => false,
  canWidget: () => false,
  canProcessPayroll: false,
};
const all: DailyJobAccess = {
  can: () => true,
  canSub: () => true,
  canAction: () => true,
  canSwitch: () => true,
  canExplicit: () => true,
  canWidget: () => true,
  canProcessPayroll: true,
};
const keys = (role: string | null, a: DailyJobAccess) => dailyJobs(role, a).map((j) => j.key);

describe("daily jobs on the home page", () => {
  it("shows nothing that Access Control withholds, whatever the role", () => {
    for (const role of [
      "hr",
      "payroll",
      "finance",
      "accounts",
      "sales",
      "legal",
      "transport",
      "operations_manager",
      "branch_manager",
      "leadership",
      "some_new_role",
      null,
    ])
      expect(keys(role, none).filter((k) => k !== "approvals" && k !== "tasks")).toEqual([]);
  });

  it("puts each role's own work first and never more than six", () => {
    expect(keys("hr", all).slice(0, 3)).toEqual(["add_joiner", "attendance", "documents"]);
    expect(keys("payroll", all).slice(0, 3)).toEqual([
      "payroll_ready",
      "payroll_process",
      "bank_file",
    ]);
    expect(keys("finance", all)[0]).toBe("invoice_ready");
    expect(keys("accounts", all)).toEqual(keys("finance", all));
    expect(keys("leadership", all)[0]).toBe("approvals");
    for (const role of ["hr", "payroll", "finance", "leadership", "transport", "other"])
      expect(dailyJobs(role, all).length).toBeLessThanOrEqual(DAILY_JOBS_MAX);
  });

  it("the bank file and Process payroll follow the database's processor check, not the role", () => {
    expect(keys("payroll", { ...all, canProcessPayroll: false })).not.toContain("bank_file");
    expect(keys("payroll", { ...all, canProcessPayroll: false })).not.toContain("payroll_process");
  });

  it("says Approve only to people who may approve", () => {
    const viewer = { ...all, canAction: () => false };
    const label = (a: DailyJobAccess, key: string) =>
      dailyJobs("hr", a).find((j) => j.key === key)?.label;
    expect(label(all, "attendance")).toBe("Approve attendance");
    expect(label(viewer, "attendance")).toBe("Attendance sheets");
    expect(label(viewer, "payroll_ready")).toBe("Check payroll");
    expect(keys("hr", viewer)).not.toContain("add_joiner");
  });

  it("opens the list already narrowed to what waits", () => {
    const by = Object.fromEntries(dailyJobs("payroll", all).map((j) => [j.key, j.search]));
    expect(by.payroll_ready).toEqual({ dashboard: true, status: "ready" });
    expect(by.payroll_process).toEqual({ dashboard: true, status: "approved" });
  });
});
