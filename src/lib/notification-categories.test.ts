import { describe, expect, it } from "vitest";
import { groupByCategory, importantFirst, notificationCategory } from "./notification-categories";

describe("notification categories", () => {
  it("puts each notice type in its category", () => {
    const cases: Record<string, string> = {
      "approval:contract_rate_revision_access": "rates", "approval:contract_edit_access": "rates", "revised_rates:allowed": "rates",
      "contract_rate_card:update": "rates", "approval:employee_sensitive_change": "approvals", "approval:period_reopen": "approvals",
      rehire_request_pending: "approvals", contract_pending_approval: "approvals",
      "contract_expiry:1": "due", "vehicles_expiry_insurance:30": "due", "case_hearing:2": "due", "attendance_due:2": "due", "attendance_due:late": "due", own_payroll_rejected: "payroll", invoice_pending_weekly: "due",
      "attendance:upload_attendance_excel": "uploads", attendance_submitted: "attendance", "attendance:approve": "attendance",
      payroll_pending: "payroll", invoice_pending: "invoice", "invoicing:create": "invoice",
      "client_contracts:update": "contracts", "contract_resources:update": "contracts", document_submitted: "employees",
      inventory_stock: "stock", vehicles_expense_travel_submitted: "transport", "task:acknowledged": "tasks", "role-based_access_control:update": "other",
    };
    for (const [type, key] of Object.entries(cases)) expect([type, notificationCategory(type)]).toEqual([type, key]);
  });
  it("adds counts per category and keeps the newest three", () => {
    const n = (id: string, createdAt: string) => ({ id, createdAt });
    const g = groupByCategory([
      { type: "payroll_pending", total: 10, unread: 4, recent: [n("a", "2026-12-24T03"), n("b", "2026-12-24T01")] },
      { type: "payroll:process", total: 2, unread: 1, recent: [n("c", "2026-12-24T02"), n("d", "2026-12-23T02")] },
      { type: "approval:contract_edit_access", total: 1, unread: 1, recent: [n("e", "2026-12-01")] },
    ]);
    expect(g.map((x) => [x.key, x.total, x.unread])).toEqual([["rates", 1, 1], ["payroll", 12, 5]]);
    expect(g[1].recent.map((x) => x.id)).toEqual(["a", "c", "b"]);
  });
  it("lists important notices first and once", () => {
    const r = importantFirst([{ id: "old" }, { id: "x" }], [{ id: "new" }, { id: "x" }]);
    expect(r.map((x) => [x.id, !!x.important])).toEqual([["old", true], ["x", true], ["new", false]]);
  });
});
