import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as { step: string; args: unknown[] }[][]);
const answers = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const steps: { step: string; args: unknown[] }[] = [];
      const n = calls.push(steps) - 1;
      const q: unknown = new Proxy({}, {
        get: (_t, step: string) =>
          step === "then"
            ? (ok: (v: unknown) => void) => ok({ data: answers[n] ?? [], error: null })
            : (...args: unknown[]) => (steps.push({ step, args }), q),
      });
      return q;
    },
  },
}));

import { fetchLookAlikes, lookAlikeFilter, pickRuleFilter, searchCandidates } from "./employee-search";

const row = (id: string, employee_code: string, full_name: string) => ({ id, employee_code, full_name, mobile: "" });
beforeEach(() => {
  calls.length = 0;
  answers.length = 0;
});

describe("employee search", () => {
  it("applies who may be picked to the employee-ID read as well", async () => {
    answers.push([row("a", "4120", "Asha")], [row("b", "412", "Bina")]);
    const out = await searchCandidates({ term: "412", select: "id", limit: 200, apply: pickRuleFilter("working") });
    expect(out.map((r) => r.id)).toEqual(["b", "a"]);
    expect(calls).toHaveLength(2);
    for (const steps of calls) expect(steps).toContainEqual({ step: "in", args: ["status", ["approved", "active"]] });
  });
  it("Additions offers anyone with an employee ID, whatever their status", async () => {
    await searchCandidates({ term: "asha", select: "id", limit: 200, apply: pickRuleFilter("coded") });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContainEqual({ step: "not", args: ["employee_code", "is", null] });
    expect(calls[0].some((s) => s.step === "in")).toBe(false);
  });
  it("finds look-alike names, never the person themself", async () => {
    answers.push([row("me", "1", "Ravi Testkar"), row("dup", "2", "Ravi Vinod Testkar"), row("no", "3", "Ravindra Testkarna")]);
    const out = await fetchLookAlikes({ id: "me", employee_code: "1", full_name: "Ravi Testkar", mobile: "" });
    expect(out.map((e) => e.id)).toEqual(["dup"]);
  });
  it("asks for names sharing two words, or one-word names", () => {
    expect(lookAlikeFilter("Ravi Testkar")).toContain("and(full_name.ilike.%ravi%,full_name.ilike.%testkar%)");
    expect(lookAlikeFilter("Ravi Testkar")).toContain("full_name.ilike.ravi _");
    expect(lookAlikeFilter("Ravi")).toBe("full_name.ilike.%ravi%");
    expect(lookAlikeFilter("")).toBe("");
  });
});
