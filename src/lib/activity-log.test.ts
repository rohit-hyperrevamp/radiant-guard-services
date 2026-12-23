import { describe, expect, it } from "vitest";
import { tellsAdmins } from "./activity-log";

describe("tellsAdmins", () => {
  it("leaves daily site work out and keeps the sensitive actions", () => {
    expect(tellsAdmins("Attendance", "submit")).toBe(false);
    expect(tellsAdmins("Payroll", "update")).toBe(false);
    expect(tellsAdmins("Attendance", "reopen")).toBe(true);
    expect(tellsAdmins("Attendance", "clear_all_entries")).toBe(true);
    expect(tellsAdmins("Contract Resources", "update")).toBe(true);
    expect(tellsAdmins("Employees", "export")).toBe(false);
  });
});
