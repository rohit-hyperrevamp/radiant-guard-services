import { describe, expect, it } from "vitest";
import { copiesForPeriod, proofForPeriod } from "./rate-attachments";

const copies = [
  { id: "sep", review_period: "2026-09" },
  { id: "dec", review_period: "2026-12" },
  { id: "old", review_period: null, created_at: "2026-03-02T10:00:00Z" },
];

describe("rate attachments by period", () => {
  it("an older rate period shows the sheet of its months", () => {
    expect(copiesForPeriod(copies, "2026-04-01", "2026-11-20").map((c) => c.id)).toEqual(["sep"]);
  });
  it("the current period shows the latest sheet", () => {
    expect(copiesForPeriod(copies, "2026-11-21", null).map((c) => c.id)).toEqual(["dec"]);
  });
  it("a period with no sheet of its own shows the one still in force", () => {
    expect(copiesForPeriod(copies, "2026-10-21", "2026-11-20").map((c) => c.id)).toEqual(["sep"]);
    expect(copiesForPeriod(copies, "2025-01-01", "2025-12-31")).toEqual([]);
  });
  it("role proofs follow their effective date", () => {
    const proofs = [
      { id: "b1", kind: "billing", effective_from: "2026-04-01" },
      { id: "b2", kind: "billing", effective_from: "2026-11-21" },
      { id: "s1", kind: "salary", effective_from: null },
    ];
    expect(proofForPeriod(proofs, "billing", "2026-11-20")?.id).toBe("b1");
    expect(proofForPeriod(proofs, "billing", null)?.id).toBe("b2");
    expect(proofForPeriod(proofs, "billing", "2026-03-01")).toBeNull();
    expect(proofForPeriod(proofs, "salary", "2026-01-01")?.id).toBe("s1");
  });
});
