import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: vi.fn() } } }));

import { AttendanceUploads, MAX_READING, sheetKeyOf, UploadStopped, type UploadDeps, type UploadIO, type UploadSpec } from "./attendance-uploads";

const tick = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

/** A read the test finishes by hand. */
function manualTask() {
  const runs: Array<{ io: UploadIO; finish: (summary: string) => void; fail: (message: string) => void }> = [];
  return {
    runs,
    task: { run: (io: UploadIO) => new Promise<string>((resolve, reject) => runs.push({ io, finish: resolve, fail: (m) => reject(new Error(m)) })) },
  };
}

function setup(over: Partial<UploadDeps> = {}, store = new Map<string, string>()) {
  let user: string | null = "user-1";
  let now = 1_000_000;
  const toast = { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() };
  const jobs = { start: vi.fn(async () => "db-1"), beat: vi.fn(async () => {}), finish: vi.fn(async () => {}), fail: vi.fn(async () => {}) };
  const deps: UploadDeps = {
    now: () => now,
    currentUserId: async () => user,
    toast,
    storage: () => ({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) }),
    jobs,
    estimateSeconds: () => 35,
    recordSeconds: vi.fn(),
    ...over,
  };
  const uploads = new AttendanceUploads(deps);
  uploads.setOwner("user-1");
  return { uploads, toast, jobs, store, setUser: (u: string | null) => (user = u), advance: (ms: number) => (now += ms) };
}
const spec = (site: string, task: UploadSpec["task"], start = "2026-11-21", end = "2026-12-20"): UploadSpec => ({
  unitId: site, periodStart: start, periodEnd: end, siteName: `Site ${site}`, siteCode: site, kind: "image", pages: 1, task,
});
const statusOf = (u: AttendanceUploads, site: string) => u.getJobs().find((j) => j.unitId === site)?.status;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("queue", () => {
  it("reads three at once and starts the next one only when a place is free", async () => {
    const { uploads } = setup();
    const t = ["A", "B", "C", "D", "E"].map((s) => ({ s, ...manualTask() }));
    for (const x of t) expect(uploads.enqueue(spec(x.s, x.task)).ok).toBe(true);
    await tick();
    expect(MAX_READING).toBe(3);
    expect(uploads.getJobs().map((j) => j.status)).toEqual(["running", "running", "running", "queued", "queued"]);
    expect(t.map((x) => x.runs.length)).toEqual([1, 1, 1, 0, 0]);
    t[1]!.runs[0]!.finish("ok");
    await tick();
    expect(statusOf(uploads, "D")).toBe("running");
    expect(statusOf(uploads, "E")).toBe("queued");
    t[0]!.runs[0]!.fail("no credit");
    await tick();
    expect(statusOf(uploads, "E")).toBe("running");
  });

  it("refuses the same site and period twice, and an overlapping period of that site", async () => {
    const { uploads } = setup();
    const a = manualTask();
    const again = manualTask();
    uploads.enqueue(spec("A", a.task));
    expect(uploads.enqueue(spec("A", again.task))).toMatchObject({ ok: false });
    expect(uploads.enqueue(spec("A", again.task, "2026-12-01", "2026-12-31"))).toMatchObject({ ok: false });
    expect(uploads.enqueue(spec("A", again.task, "2026-12-21", "2027-01-20")).ok).toBe(true);
    expect(uploads.enqueue(spec("B", again.task)).ok).toBe(true);
    await tick();
    a.runs[0]!.finish("ok");
    await tick();
    expect(uploads.enqueue(spec("A", again.task)).ok).toBe(true);
  });

  it("refuses a sheet another open tab is reading", async () => {
    const first = setup();
    first.uploads.enqueue(spec("A", manualTask().task));
    const second = setup({}, first.store);
    expect(second.uploads.enqueue(spec("A", manualTask().task))).toMatchObject({ ok: false, reason: expect.stringContaining("another Radiant tab") });
    expect(second.uploads.getJobs()).toEqual([]);
  });

  it("removes a waiting upload but never one being read", async () => {
    const { uploads } = setup();
    for (const s of ["A", "B", "C", "D"]) uploads.enqueue(spec(s, manualTask().task));
    const id = (s: string) => uploads.getJobs().find((j) => j.unitId === s)!.id;
    uploads.remove(id("A"));
    uploads.remove(id("D"));
    expect(uploads.getJobs().map((j) => j.unitId)).toEqual(["A", "B", "C"]);
  });
});

describe("two uploads at the same time", () => {
  it("keep their steps, reports, unclear cells and hand edits apart", async () => {
    const { uploads } = setup();
    const a = manualTask();
    const b = manualTask();
    uploads.enqueue(spec("A", a.task));
    uploads.enqueue(spec("B", b.task));
    await tick();
    const [ioA, ioB] = [a.runs[0]!.io, b.runs[0]!.io];
    ioA.step({ label: "Saving page 2 of 3", done: 3, total: 7 });
    ioA.report("photo", [{ title: "A only", detail: "" }]);
    ioA.unclear(["x|role|0|2026-12-01"]);
    uploads.noteHandEdits({ unitId: "A", periodStart: "2026-11-21", periodEnd: "2026-12-20" }, [{ candidate_id: "p1", entry_date: "2026-12-02" }]);
    expect(ioA.editedMeanwhile("p1", "2026-12-02")).toBe(true);
    expect(ioA.editedMeanwhile("p1", "2026-12-03")).toBe(false);
    expect(ioB.editedMeanwhile("p1", "2026-12-02")).toBe(false);
    const jobs = uploads.getJobs();
    expect(jobs[0]).toMatchObject({ unitId: "A", step: "Saving page 2 of 3", progress: 3 / 7 });
    expect(jobs[1]).toMatchObject({ unitId: "B", progress: 0 });
    b.runs[0]!.finish("B read");
    await tick();
    const keyA = sheetKeyOf(jobs[0]!);
    const keyB = sheetKeyOf(jobs[1]!);
    expect(uploads.getResults().get(keyA)).toMatchObject({ issues: [{ title: "A only" }], summary: null });
    expect(uploads.getResults().get(keyB)).toMatchObject({ issues: [], summary: "B read" });
    expect(uploads.getResults().get(keyB)!.unclear.size).toBe(0);
    uploads.clearUnclear(keyA);
    uploads.markChecked(keyA);
    expect(uploads.getResults().get(keyA)).toMatchObject({ issues: [] });
    expect(uploads.getResults().get(keyA)!.unclear.size).toBe(0);
  });

  it("save one after the other, and a failed one passes its turn on", async () => {
    const { uploads } = setup();
    const a = manualTask();
    const b = manualTask();
    uploads.enqueue(spec("A", a.task));
    uploads.enqueue(spec("B", b.task));
    await tick();
    const order: string[] = [];
    void a.runs[0]!.io.takeSaveTurn().then(() => order.push("A"));
    void b.runs[0]!.io.takeSaveTurn().then(() => order.push("B"));
    await tick();
    expect(order).toEqual(["A"]);
    expect(uploads.getJobs()[1]!.step).toBe("Waiting to save");
    a.runs[0]!.fail("database refused");
    await tick();
    expect(order).toEqual(["A", "B"]);
  });
});

describe("failure and retry", () => {
  it("shows the real reason, keeps hand edits protected and runs the same task again", async () => {
    const { uploads, toast, jobs } = setup();
    const a = manualTask();
    const r = uploads.enqueue(spec("A", a.task));
    await tick();
    a.runs[0]!.fail("OFF_CONTRACT_ROLE: role is not on the contract");
    await tick();
    expect(uploads.getJobs()[0]).toMatchObject({ status: "failed", error: "role is not on the contract", canRetry: true });
    expect(toast.error).toHaveBeenCalledWith("Site A: attendance not read. role is not on the contract");
    expect(jobs.fail).toHaveBeenCalledWith("db-1", "role is not on the contract");
    uploads.noteHandEdits({ unitId: "A", periodStart: "2026-11-21", periodEnd: "2026-12-20" }, [{ candidate_id: "p1", entry_date: "2026-12-02" }]);
    expect(uploads.retry((r as { id: string }).id).ok).toBe(true);
    await tick();
    expect(a.runs).toHaveLength(2);
    expect(a.runs[1]!.io.editedMeanwhile("p1", "2026-12-02")).toBe(true);
    a.runs[1]!.finish("read");
    await tick();
    expect(uploads.getJobs()[0]).toMatchObject({ status: "done", progress: 1, summary: "read" });
    expect(uploads.retry((r as { id: string }).id).ok).toBe(false);
  });

  it("never moves the bar backwards or to the end before it is done", async () => {
    const { uploads } = setup();
    const a = manualTask();
    uploads.enqueue(spec("A", a.task));
    await tick();
    const { io, finish } = a.runs[0]!;
    io.step({ label: "Saving", done: 1, total: 3 });
    io.step({ label: "Reading names", done: 0, total: 3 });
    expect(uploads.getJobs()[0]!.progress).toBeCloseTo(1 / 3);
    vi.advanceTimersByTime(600_000);
    expect(uploads.getJobs()[0]!.progress).toBeCloseTo(1 / 3);
    finish("ok");
    await tick();
    expect(uploads.getJobs()[0]!.progress).toBe(1);
  });
});

describe("notices", () => {
  it("stay quiet for a sheet that is not on screen and are normal for the open one", async () => {
    const { uploads, toast } = setup();
    const a = manualTask();
    const b = manualTask();
    uploads.enqueue(spec("A", a.task));
    uploads.enqueue(spec("B", b.task));
    await tick();
    const leave = uploads.view(sheetKeyOf(uploads.getJobs()[0]!));
    a.runs[0]!.io.notify.warning("about A");
    b.runs[0]!.io.notify.warning("about B");
    expect(toast.warning.mock.calls).toEqual([["about A", undefined]]);
    leave();
    b.runs[0]!.finish("30 cells");
    await tick();
    expect(toast.success).toHaveBeenCalledWith("Site B: attendance read. Open the sheet to check it.");
    uploads.view(sheetKeyOf(uploads.getJobs()[1]!));
    expect(statusOf(uploads, "B")).toBeUndefined();
    expect(uploads.getResults().size).toBe(1);
  });
});

describe("another person signs in", () => {
  it("empties the list and lets the old upload save nothing more", async () => {
    const { uploads, setUser, toast } = setup();
    const a = manualTask();
    uploads.enqueue(spec("A", a.task));
    await tick();
    setUser("user-2");
    await expect(a.runs[0]!.io.takeSaveTurn()).rejects.toBeInstanceOf(UploadStopped);
    uploads.setOwner("user-2");
    expect(uploads.getJobs()).toEqual([]);
    expect(() => a.runs[0]!.io.editedMeanwhile("p1", "2026-12-02")).toThrow(UploadStopped);
    a.runs[0]!.io.report("photo", [{ title: "late", detail: "" }]);
    a.runs[0]!.finish("late");
    await tick();
    expect(uploads.getResults().size).toBe(0);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("closing or reloading the page", () => {
  it("shows what was cut off as interrupted, without a retry it cannot do", async () => {
    const before = setup();
    const a = manualTask();
    before.uploads.enqueue(spec("A", a.task));
    before.uploads.enqueue(spec("B", manualTask().task));
    await tick();
    a.runs[0]!.io.step({ label: "Saving", done: 1, total: 3, saving: true });
    before.advance(200_000);
    const after = setup({ now: () => 1_200_000 }, before.store);
    const jobs = after.uploads.getJobs();
    expect(jobs.map((j) => [j.unitId, j.status, j.canRetry])).toEqual([["A", "interrupted", false], ["B", "interrupted", false]]);
    expect(jobs[0]!.error).toContain("part of the sheet may be saved");
    expect(jobs[1]!.error).toContain("Nothing was saved");
    expect(after.jobs.fail).toHaveBeenCalledWith("db-1", expect.stringContaining("Interrupted"));
    after.uploads.remove(jobs[0]!.id);
    after.uploads.remove(jobs[1]!.id);
    expect(after.store.size).toBe(0);
  });

  it("does not show them to a different person", () => {
    const before = setup();
    before.uploads.enqueue(spec("A", manualTask().task));
    const after = new AttendanceUploads({ ...({} as UploadDeps), now: () => 9_000_000, storage: () => ({ getItem: (k) => before.store.get(k) ?? null, setItem: () => {}, removeItem: () => {} }) });
    after.setOwner("user-2");
    expect(after.getJobs()).toEqual([]);
  });

  it("asks before leaving only while something is running", async () => {
    const listeners = new Map<string, unknown>();
    vi.stubGlobal("window", { addEventListener: (n: string, f: unknown) => listeners.set(n, f), removeEventListener: (n: string) => listeners.delete(n) });
    try {
      const { uploads } = setup();
      const a = manualTask();
      uploads.enqueue(spec("A", a.task));
      await tick();
      expect(listeners.has("beforeunload")).toBe(true);
      a.runs[0]!.finish("ok");
      await tick();
      expect(listeners.has("beforeunload")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("cancelling and reports", () => {
  it("cancels an upload being read, lets it save nothing, and starts the next one", async () => {
    const { uploads, jobs } = setup();
    const t = ["A", "B", "C", "D"].map((s) => ({ s, ...manualTask() }));
    for (const x of t) uploads.enqueue(spec(x.s, x.task));
    await tick();
    const id = uploads.getJobs().find((j) => j.unitId === "A")!.id;
    expect(uploads.cancel(id)).toEqual({ ok: true });
    await tick();
    expect(statusOf(uploads, "A")).toBeUndefined();
    expect(statusOf(uploads, "D")).toBe("running");
    const io = t[0]!.runs[0]!.io;
    await expect(io.takeSaveTurn()).rejects.toBeInstanceOf(UploadStopped);
    expect(() => io.editedMeanwhile("p", "2026-12-01")).toThrow(UploadStopped);
    t[0]!.runs[0]!.fail("stopped");
    await tick();
    expect(jobs.fail).toHaveBeenCalledWith("db-1", "Cancelled before it was saved");
    t[1]!.runs[0]!.finish("ok");
    await tick();
    expect(statusOf(uploads, "B")).toBe("done");
  });

  it("does not cancel once saving has started", async () => {
    const { uploads } = setup();
    const a = manualTask();
    uploads.enqueue(spec("A", a.task));
    await tick();
    await a.runs[0]!.io.takeSaveTurn();
    a.runs[0]!.io.step({ label: "Saving", done: 1, total: 3, saving: true });
    expect(uploads.cancel(uploads.getJobs()[0]!.id)).toMatchObject({ ok: false });
    expect(statusOf(uploads, "A")).toBe("running");
  });

  it("keeps the check report over a reload for the same person only, until sign-out", async () => {
    const kept = new Map<string, string>();
    const reports = () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    const first = setup({ reports });
    const a = manualTask();
    const s = spec("A", a.task);
    first.uploads.enqueue(s);
    await tick();
    a.runs[0]!.io.report("sheet", [{ title: "Check", detail: "One day" }]);
    a.runs[0]!.io.unclear(["p|2026-12-01"]);
    a.runs[0]!.finish("Read");
    await tick();
    const again = setup({ reports }).uploads.getResults().get(sheetKeyOf(s))!;
    expect(again.issues).toHaveLength(1);
    expect(again.unclear.has("p|2026-12-01")).toBe(true);
    first.uploads.forgetReports();
    expect(kept.size).toBe(0);
    kept.set("radiant.attendance.upload-reports", JSON.stringify({ owner: "someone-else", list: [[sheetKeyOf(s), { jobId: "x", source: "sheet", issues: [], unclear: [], summary: null }]] }));
    expect(setup({ reports }).uploads.getResults().size).toBe(0);
    expect(kept.size).toBe(0);
  });
});
