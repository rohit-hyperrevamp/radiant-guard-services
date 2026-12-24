import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dismissExport,
  exportJobs,
  exportPercent,
  runExport,
  subscribeExportJobs,
  type ExportJob,
} from "./export-progress";

const clear = () => exportJobs().forEach((j) => dismissExport(j.id));
afterEach(() => {
  clear();
  vi.restoreAllMocks();
});

describe("export progress", () => {
  it("shows the card before the work starts and the real steps after", async () => {
    const seen: ExportJob[] = [];
    const stop = subscribeExportJobs(() => exportJobs().forEach((j) => seen.push(j)));
    let visibleAtStart = false;
    const ok = await runExport({ title: "Excel" }, async (p) => {
      visibleAtStart = exportJobs().length === 1;
      await p.step("Writing rows", { done: 1, total: 4 });
      await p.step("Saving");
    });
    stop();
    expect(ok).toBe(true);
    expect(visibleAtStart).toBe(true);
    expect(seen.find((j) => j.text === "Writing rows")?.count).toEqual({ done: 1, total: 4 });
    expect(seen.find((j) => j.text === "Saving")?.count).toBeNull();
    expect(exportJobs()[0]).toMatchObject({ status: "done", text: "File ready" });
  });

  it("keeps a failure on screen and retries the same export", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let tries = 0;
    const ok = await runExport({ title: "PDF" }, () => {
      tries += 1;
      if (tries === 1) throw new Error("The list is empty");
    });
    expect(ok).toBe(false);
    const failed = exportJobs()[0];
    expect(failed.status).toBe("failed");
    expect(failed.text).toContain("The list is empty");
    failed.retry!();
    await vi.waitFor(() => expect(exportJobs()[0].status).toBe("done"));
    expect(tries).toBe(2);
    expect(exportJobs()).toHaveLength(1);
  });

  it("removes the card when nothing was exported", async () => {
    expect(await runExport({ title: "MIS" }, () => false)).toBe(false);
    expect(exportJobs()).toHaveLength(0);
  });

  it("gives a percentage only from a real count", () => {
    expect(exportPercent(null)).toBeNull();
    expect(exportPercent({ done: 0, total: 0 })).toBeNull();
    expect(exportPercent({ done: 1, total: 3 })).toBe(33);
    expect(exportPercent({ done: 9, total: 3 })).toBe(100);
  });
});
