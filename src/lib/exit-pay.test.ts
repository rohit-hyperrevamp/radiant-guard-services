import { expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { dueText } from "./exit-pay";

it("says when the last salary is due", () => {
  expect(dueText("2026-12-26", "2026-12-26")).toBe("Due today");
  expect(dueText("2026-12-29", "2026-12-26")).toBe("Due by 29-Dec-2026");
  expect(dueText("2026-12-25", "2026-12-26")).toBe("1 day late");
  expect(dueText("2026-12-20", "2026-12-26")).toBe("6 days late");
});
