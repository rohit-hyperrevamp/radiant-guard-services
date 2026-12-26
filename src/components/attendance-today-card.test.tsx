// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  allowed: true,
  q: { isPending: true, fetchStatus: "idle" } as Record<string, unknown>,
}));
// The real permission hook holds React state; the mock must too, or a hook placed after an early return goes unnoticed.
vi.mock("@/lib/rbac", async () => {
  const { useState } = await import("react");
  return {
    useCurrentPermissions: () => {
      useState(0);
      return { canWidget: () => true, canSub: () => state.allowed };
    },
  };
});
vi.mock("@/lib/attendance-people", () => ({ useAttendancePeople: () => state.q }));
vi.mock("@/components/WhyHint", () => ({ CardInfo: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

import { AttendanceTodayCard } from "./AttendanceTodayCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let done = () => {};
afterEach(() => done());

/** Hidden first (nothing loaded yet), then the figures arrive — the order every home page goes through. */
async function loadCard(allowed: boolean) {
  state.allowed = allowed;
  state.q = { isPending: true, fetchStatus: "idle" };
  const box = document.createElement("div");
  const root = createRoot(box);
  done = () => act(() => root.unmount());
  await act(async () => root.render(<AttendanceTodayCard className="a" />));
  expect(box.innerHTML).toBe("");
  state.q = { isPending: false, data: { total: 40, present: 25, checkedIn: 20, onDuty: 18 } };
  await act(async () => root.render(<AttendanceTodayCard className="b" />));
  return box;
}

it("opens live staff from every figure when the person may see that page", async () => {
  const box = await loadCard(true);
  expect(box.textContent).toContain("25");
  expect(box.querySelectorAll('a[href="/admin/live-staff"]')).toHaveLength(5);
});

it("shows the same figures without links when the page would refuse", async () => {
  const box = await loadCard(false);
  expect(box.textContent).toContain("Present today");
  expect(box.textContent).toContain("25");
  expect(box.querySelectorAll("a")).toHaveLength(0);
});
