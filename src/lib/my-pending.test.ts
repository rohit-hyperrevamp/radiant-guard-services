import { describe, expect, it } from "vitest";
import { groupMyPending, lateText, splitNotices, splitPendingLink, type MyPendingItem } from "./my-pending";

const row = (p: Partial<MyPendingItem>): MyPendingItem => ({
  kind: "task",
  item_key: "k",
  title: "t",
  detail: null,
  count: 1,
  due_at: null,
  since: null,
  link: "/admin/tasks",
  severity: "normal",
  ref: null,
  ...p,
});

describe("my pending grouping", () => {
  it("orders groups by priority and urgent rows first", () => {
    const groups = groupMyPending(
      [
        row({ kind: "notification", item_key: "notification:task:due_soon", ref: "task:due_soon", count: 2, severity: "low" }),
        row({ kind: "task", item_key: "task:due_soon", severity: "normal" }),
        row({ kind: "task", item_key: "task:overdue", severity: "high", count: 3 }),
        row({ kind: "approval", item_key: "approval:1", severity: "normal" }),
      ],
      () => true,
    );
    expect(groups.map((g) => g.kind)).toEqual(["approval", "task", "notification"]);
    expect(groups[1].items[0].item_key).toBe("task:overdue");
    expect(groups[1].total).toBe(4);
    expect(groups[1].high).toBe(3);
  });

  it("hides notifications for modules Access Control hides, like the bell", () => {
    const rows = [
      row({ kind: "notification", item_key: "n1", ref: "payroll", severity: "low" }),
      row({ kind: "notification", item_key: "n2", ref: "driver_trip", severity: "low" }),
    ];
    const groups = groupMyPending(rows, (m) => m !== "payroll");
    expect(groups[0].items.map((i) => i.item_key)).toEqual(["n2"]);
  });

  it("skips zero counts and keeps unknown kinds last", () => {
    const groups = groupMyPending([row({ kind: "new_thing", count: 1 }), row({ kind: "task", count: 0 })], () => true);
    expect(groups.map((g) => g.kind)).toEqual(["new_thing"]);
  });

  it("splits links into path and search", () => {
    expect(splitPendingLink("/admin/vehicles/expense-manager?status=submitted")).toEqual({
      to: "/admin/vehicles/expense-manager",
      search: { status: "submitted" },
    });
    expect(splitPendingLink("/admin/payroll?dashboard=true&status=approved&month=11").search).toEqual({ dashboard: true, status: "approved", month: "11" });
    expect(splitPendingLink("/admin/tasks")).toEqual({ to: "/admin/tasks", search: {} });
  });

  it("keeps unread notices out of the work count", () => {
    const { work, unread } = splitNotices(
      groupMyPending(
        [
          row({ kind: "notification", item_key: "n", ref: "payroll_pending", count: 331, severity: "low" }),
          row({ kind: "document", item_key: "d", count: 2 }),
        ],
        () => true,
      ),
    );
    expect(work.map((g) => g.kind)).toEqual(["document"]);
    expect(unread).toBe(331);
  });

  it("says Overdue instead of thousands of days", () => {
    expect(lateText(0.2)).toBe("1d late");
    expect(lateText(39)).toBe("39d late");
    expect(lateText(2122)).toBe("Overdue");
  });
});
