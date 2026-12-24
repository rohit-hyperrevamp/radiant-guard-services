import { beforeEach, describe, expect, it, vi } from "vitest";

/** The whole reader with a stand-in for the AI: replies are chosen by what each request asks. */
const ai = vi.hoisted(() => ({ reply: (_prompt: string): string => "", prompts: [] as string[] }));
vi.mock("ai", () => ({
  generateText: async (o: { messages: Array<{ content: Array<{ type: string; text?: string }> }> }) => {
    const prompt = o.messages[0]!.content.map((c) => c.text ?? "").join("\n");
    ai.prompts.push(prompt);
    return { text: ai.reply(prompt) };
  },
}));
vi.mock("./ai-provider.server", () => ({
  aiKeyConfigured: () => true,
  runVision: (run: (m: unknown) => Promise<unknown>) => run({}),
}));

import { runAttendanceOcr } from "./attendance-ocr-v2.server";
import { runMigrationSheetExtraction } from "./migration-sheet-v2.server";

const image = `data:image/jpeg;base64,${btoa("not a real picture")}`;
const dates = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04"];
const codes = ["P", "WO", "A", "PH"].map((code) => ({ code, label: code }));
const ID = "00000000-0000-4000-8000-000000000001";
const kind = (p: string) => (p.includes("COLUMN BY COLUMN") ? "cross" : p.includes("ONLY THESE ROWS") ? "recheck" : "main");
beforeEach(() => void (ai.prompts = []));

describe("muster reader", () => {
  const input = { imageDataUrl: image, dates, codes, employees: [{ id: ID, name: "Asha Test", employee_code: "1", designation_id: "", shift_hours: 8 }] };
  type Cell = [string, number?, string?, boolean?];
  const reply = (cells: Cell[], p: number | null, o = "", t: number | null = p) =>
    JSON.stringify({
      r: [{ e: 1, w: "Asha Test", i: "1", c: cells.map(([code, ot = 0, unit = "d", ok = true], i) => [dates[i], code, ot, unit, ok]) }],
      s: [{ e: 1, p, o, t, k: p != null }],
      u: [],
      n: "",
    });
  const shown = (r: Awaited<ReturnType<typeof runAttendanceOcr>>) =>
    [...r.rows].sort((a, b) => a.entry_date.localeCompare(b.entry_date)).map((x) => `${x.code}${x.confident ? "" : "?"}`);

  it("asks twice, not three times, when the row adds up", async () => {
    ai.reply = () => reply([["P"], ["WO"], ["P"], ["P"]], 3);
    expect(shown(await runAttendanceOcr(input))).toEqual(["P", "WO", "P", "P"]);
    expect(ai.prompts.map(kind).sort()).toEqual(["cross", "main"]);
  });
  it("re-reads the row that misses its total and accepts what both readings then see", async () => {
    ai.reply = (p) => reply(kind(p) === "main" ? [["P"], ["WO"], ["WO"], ["P"]] : [["P"], ["WO"], ["P"], ["P"]], 3);
    expect(shown(await runAttendanceOcr(input))).toEqual(["P", "WO", "P", "P"]);
    expect(ai.prompts.map(kind)).toContain("recheck");
  });
  it("flags a mark changed only by the re-check, because the blind reading did not see it", async () => {
    ai.reply = (p) => reply(kind(p) === "recheck" ? [["P"], ["P"], ["P"], ["P"]] : [["P"], ["WO"], ["P"], ["P"]], 4);
    expect(shown(await runAttendanceOcr(input))).toEqual(["P", "P?", "P", "P"]);
  });
  it("returns a mark the reader could not name as unclear", async () => {
    ai.reply = () => reply([["P"], ["", 0, "d", false], ["P"], ["P"]], null);
    expect(shown(await runAttendanceOcr(input))).toEqual(["P", "?", "P", "P"]);
  });
  it("holds back clock times in the OT line", async () => {
    ai.reply = () => reply([["P", 18.5, "h"], ["P", 6.75, "h"], ["P"], ["P"]], 4);
    expect(shown(await runAttendanceOcr(input))).toEqual(["P?", "P?", "P", "P"]);
  });
  it("understands T Days with weekly offs and duties.hours totals", async () => {
    ai.reply = () => reply([["P"], ["WO"], ["P"], ["P"]], 3, "", 4);
    expect((await runAttendanceOcr(input)).row_summaries[0]!.t_days).toBe(3);
    ai.reply = () => reply([["P", 4, "h"], ["P", 4, "h"], ["P", 4, "h"], ["A"]], 3, "1.4");
    expect((await runAttendanceOcr(input)).row_summaries[0]!.ot_days).toBe(1.5);
  });
});

describe("roster-less reader", () => {
  const input = { imageDataUrl: image, dates, codes, designations: [{ id: "g", name: "Guard", shift_hours: 8 }] };
  const reply = (marks: string, p: number | null) =>
    JSON.stringify({ employees: [{ name: "Asha Test", employee_code: "1", p, days: marks.split(" ").map((code, i) => ({ entry_date: dates[i], code, ot: 0, ot_unit: "d" })) }] });

  it("reads once without verify, as the Migration Utility does", async () => {
    ai.reply = () => reply("P WO P P", 3);
    const r = await runMigrationSheetExtraction(input);
    expect(ai.prompts).toHaveLength(1);
    expect(r.employees[0]!.unclear_dates).toEqual([]);
  });
  const from = (p: string) => (p.includes("BOTTOM printed row") ? "bottom" : kind(p));
  it("with verify, takes the mark two of three readings saw", async () => {
    ai.reply = (p) => reply(from(p) === "main" ? "P WO A P" : "P WO P P", null);
    const e = (await runMigrationSheetExtraction({ ...input, verify: true })).employees[0]!;
    expect(e.unclear_dates).toEqual([]);
    expect(e.days.map((d) => d.code)).toEqual(["P", "WO", "P", "P"]);
  });
  it("leaves a day all three readings see differently blank and unclear", async () => {
    ai.reply = (p) => reply(from(p) === "main" ? "P WO A P" : from(p) === "cross" ? "P WO P P" : "P WO PH P", null);
    const e = (await runMigrationSheetExtraction({ ...input, verify: true })).employees[0]!;
    expect(e.unclear_dates).toEqual([dates[2]]);
    expect(e.days.map((d) => d.entry_date)).toEqual([dates[0], dates[1], dates[3]]);
  });
  it("adds a row the first reading missed when both others found it", async () => {
    ai.reply = (p) => {
      const one = JSON.parse(reply("P WO P P", null)) as { employees: Record<string, unknown>[] };
      if (from(p) !== "main") one.employees.push({ ...one.employees[0], name: "Ravi Test", employee_code: "2" });
      return JSON.stringify(one);
    };
    const r = await runMigrationSheetExtraction({ ...input, verify: true });
    expect(r.employees.map((e) => e.name)).toEqual(["Asha Test", "Ravi Test"]);
  });
  it("still returns the first reading when the second one fails", async () => {
    ai.reply = (p) => {
      if (kind(p) === "cross") throw new Error("busy");
      return reply("P WO P P", 3);
    };
    expect((await runMigrationSheetExtraction({ ...input, verify: true })).employees[0]!.days).toHaveLength(4);
  });
});
