import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

type Entry = { id: string; unit_id: string; candidate_id: string; designation_id: string | null; shift_hours: number; is_reliever: boolean; entry_date: string; code: string; ot_hours: number };
const db = vi.hoisted(() => ({
  entries: [] as Entry[],
  sheets: new Map<string, { status: string; amendment_status: string }>(),
  upserts: [] as Entry[][],
  failNextUpsert: null as string | null,
  read: null as unknown as (payload: { dates: string[]; employees: Array<{ id: string }>; imageDataUrl: string }) => Promise<unknown>,
  cards: [] as Array<Record<string, unknown>>,
}));

/** Just enough of the client for these reads and writes, over the in-memory rows above. */
vi.mock("@/integrations/supabase/client", () => {
  let seq = 0;
  const lineKey = (r: Entry) => [r.unit_id, r.candidate_id, r.designation_id, r.shift_hours, r.is_reliever, r.entry_date].join("|");
  const query = (table: string) => {
    const filters: Array<(r: Entry) => boolean> = [];
    const eqs: Record<string, unknown> = {};
    let mode = "select";
    let result: unknown[] = [];
    let error: { message: string } | null = null;
    const q: Record<string, unknown> = {};
    const chain = (fn: (...a: never[]) => void) => (...a: never[]) => (fn(...a), q);
    Object.assign(q, {
      select: chain(() => {}),
      order: chain(() => {}),
      or: chain(() => {}),
      ilike: chain(() => {}),
      neq: chain(() => {}),
      not: chain(() => {}),
      limit: chain(() => {}),
      eq: chain((c: keyof Entry, v: unknown) => { eqs[c] = v; filters.push((r) => r[c] === v); }),
      in: chain((c: keyof Entry, v: unknown[]) => { filters.push((r) => v.includes(r[c])); }),
      gte: chain((c: "entry_date", v: string) => { filters.push((r) => r[c] >= v); }),
      lte: chain((c: "entry_date", v: string) => { filters.push((r) => r[c] <= v); }),
      delete: chain(() => { mode = "delete"; }),
      range: () => Promise.resolve({ data: db.entries.filter((r) => filters.every((f) => f(r))), error: null }),
      maybeSingle: () => Promise.resolve({ data: db.sheets.get(`${eqs.unit_id}|${eqs.period_start}|${eqs.period_end}`) ?? null, error: null }),
      upsert: chain((rows: Entry[]) => {
        mode = "upsert";
        if (table !== "attendance_entries") return;
        if (db.failNextUpsert) { error = { message: db.failNextUpsert }; db.failNextUpsert = null; return; }
        db.upserts.push(rows);
        result = rows.map((r) => {
          const old = db.entries.find((e) => lineKey(e) === lineKey(r));
          const row = { ...r, id: old?.id ?? `e${(seq += 1)}` };
          db.entries = [...db.entries.filter((e) => e !== old), row];
          return row;
        });
      }),
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => {
        if (mode === "delete" && table === "attendance_entries") db.entries = db.entries.filter((r) => !filters.every((f) => f(r)));
        return Promise.resolve({ data: result, error }).then(ok, no);
      },
    });
    return q;
  };
  return { supabase: { from: query, auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }), getSession: async () => ({ data: { session: { user: { id: "user-1" } } } }) } } };
});
vi.mock("@/lib/activity-log", () => ({ logActivity: async () => {} }));
vi.mock("@/lib/sheet-ocr-api", () => ({ extractAttendanceViaApi: (p: never) => db.read(p), extractMigrationSheetViaApi: () => Promise.reject(new Error("not expected")) }));
vi.mock("@/components/AttendanceCardSection", () => ({
  attendanceCardQueryKey: (...k: string[]) => ["attendance-card-copies", ...k],
  replaceAttendanceCard: async (p: Record<string, unknown>) => void db.cards.push(p),
}));
vi.mock("@/lib/attendance-sheet-people", async (original) => ({
  ...(await original<typeof import("./attendance-sheet-people")>()),
  ensureAttendanceUnitMapping: async () => ({ mapped: true, isPrimary: true, isReliever: false }),
}));

import { lineVariant, rowKey, type AttendanceCode } from "./attendance-entry-writes";
import { attendanceSheetEditable, createAttendanceUploadTask, type AttendanceImportContext, type UploadSource } from "./attendance-import";
import { AttendanceUploads, sheetKeyOf } from "./attendance-uploads";

const ROLE = "role-guard";
const code = (c: string, present: boolean): AttendanceCode => ({ id: c, code: c, label: c, color: "", counts_as_present: present, is_paid: present, is_leave: false, day_value: 1, sort_order: 1 });
const invalidated = vi.fn(async () => {});

function context(site: string, people: string[], start: string, days: number): AttendanceImportContext {
  const cells = Array.from({ length: days }, (_, i) => ({ date: new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10) }));
  return {
    queryClient: { invalidateQueries: invalidated } as never,
    unitId: site,
    unit: { id: site, code: site, name: `Site ${site}` },
    periodStart: start,
    periodEnd: cells[cells.length - 1]!.date,
    periodCells: cells,
    codes: [code("P", true), code("A", false)],
    contractId: `contract-${site}`,
    contractDesignations: [{ designationId: ROLE, designationName: "Guard", payrollDayBase: null }],
    shiftMap: undefined,
    musterRows: people.map((id) => ({
      key: rowKey(id, ROLE, lineVariant(0, false)), candidateId: id, designationId: ROLE, designationName: "Guard", isPrimary: true, reliever: false,
      emp: { id, full_name: `Person ${id}`, employee_code: `1000${id}` },
    })),
    rosterEmployees: people.map((id) => ({ id, lines: [] })),
    entryMap: new Map(),
    maxPDaysByDesignation: new Map(),
    unitMaxPDays: null,
    unitPhDayValue: null,
    woPaidOn: () => false,
    rights: { canMark: true, canApprove: false },
  };
}
const photos = (...names: string[]): UploadSource => ({ kind: "image", pages: names.map((name) => ({ name, dataUrl: `data:${name}` })), cardFiles: async () => [new File(["x"], `${names[0]}.jpg`)] });
/** Reader answer: everyone sent gets `mark` on every date sent. */
const everyone = (p: { dates: string[]; employees: Array<{ id: string }> }, mark = "P") => ({
  rows: p.employees.flatMap((e) => p.dates.map((d) => ({ candidate_id: e.id, designation_id: ROLE, entry_date: d, code: mark, ot_hours: 0, confident: true }))),
  row_summaries: [], unmatched_names: [], sheet_names: [], notes: "",
});
const deferred = () => {
  let open!: () => void;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
};
function list() {
  const quiet = { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() };
  const uploads = new AttendanceUploads({
    now: () => Date.now(), currentUserId: async () => "user-1", toast: quiet, storage: () => null, estimateSeconds: () => 35, recordSeconds: () => {},
    jobs: { start: async () => null, beat: async () => {}, finish: async () => {}, fail: async () => {} },
  });
  uploads.setOwner("user-1");
  const start = (ctx: AttendanceImportContext, source: UploadSource) => {
    const r = uploads.enqueue({ unitId: ctx.unitId, periodStart: ctx.periodStart, periodEnd: ctx.periodEnd, siteName: `Site ${ctx.unitId}`, siteCode: ctx.unitId, kind: source.kind, pages: 1, task: createAttendanceUploadTask(ctx, source) });
    if (!r.ok) throw new Error(r.reason);
    return r.id;
  };
  const settled = (id: string) => vi.waitFor(() => {
    const j = uploads.getJobs().find((x) => x.id === id)!;
    if (j.status !== "done" && j.status !== "failed") throw new Error(j.step);
    return j;
  });
  return { uploads, start, settled };
}
const saved = (site: string) => db.entries.filter((e) => e.unit_id === site);

beforeEach(() => {
  Object.assign(db, { entries: [], upserts: [], cards: [], failNextUpsert: null, read: async (p: never) => everyone(p) });
  db.sheets.clear();
  invalidated.mockClear();
});

describe("two sites read at the same time", () => {
  it("each saves only its own people, dates, card and queries, whichever read ends first", async () => {
    const gates = { "data:a": deferred(), "data:b": deferred() } as Record<string, ReturnType<typeof deferred>>;
    db.read = async (p) => (await gates[p.imageDataUrl]!.wait, everyone(p));
    const { uploads, start, settled } = list();
    // The same guard ("shared") is on both rosters; the periods differ.
    const ctxA = context("A", ["a1", "shared"], "2026-10-01", 3);
    const ctxB = context("B", ["b1", "shared"], "2026-09-21", 4);
    const a = start(ctxA, photos("a"));
    const b = start(ctxB, photos("b"));
    uploads.view(sheetKeyOf(ctxA)); // the person is looking at A while B finishes
    gates["data:b"]!.open();
    await settled(b);
    expect(saved("A")).toEqual([]);
    gates["data:a"]!.open();
    await settled(a);

    expect(saved("A").map((e) => `${e.candidate_id}|${e.entry_date}`).sort()).toEqual(ctxA.musterRows.flatMap((m) => ctxA.periodCells.map((c) => `${m.candidateId}|${c.date}`)).sort());
    expect(saved("B").map((e) => `${e.candidate_id}|${e.entry_date}`).sort()).toEqual(ctxB.musterRows.flatMap((m) => ctxB.periodCells.map((c) => `${m.candidateId}|${c.date}`)).sort());
    for (const rows of db.upserts) expect(new Set(rows.map((r) => r.unit_id)).size).toBe(1);
    expect(db.cards.map((c) => [c.unitId, c.periodStart, c.periodEnd, (c.files as File[])[0]!.name])).toEqual([["B", "2026-09-21", "2026-09-24", "b.jpg"], ["A", "2026-10-01", "2026-10-03", "a.jpg"]]);
    for (const [arg] of invalidated.mock.calls as unknown as Array<[{ queryKey: string[] }]>) expect(["A", "B"]).toContain(arg.queryKey[1]);
  });

  it("is not affected by the page object changing after Read was pressed", async () => {
    const gate = deferred();
    db.read = async (p) => (await gate.wait, everyone(p));
    const { start, settled } = list();
    const page = { ...context("A", ["a1"], "2026-10-01", 2) } as { -readonly [K in keyof AttendanceImportContext]: AttendanceImportContext[K] };
    const id = start(page, photos("a"));
    Object.assign(page, context("B", ["b1"], "2026-09-01", 5));
    gate.open();
    await settled(id);
    expect(saved("B")).toEqual([]);
    expect(saved("A")).toHaveLength(2);
  });

  it("refuses a context that mixes two sites or periods", () => {
    const a = context("A", ["a1"], "2026-10-01", 2);
    expect(() => createAttendanceUploadTask({ ...a, unitId: "B" }, photos("a"))).toThrow(/still loading/);
    expect(() => createAttendanceUploadTask({ ...a, periodEnd: "2026-10-31" }, photos("a"))).toThrow(/still loading/);
  });

  it("cannot see the open page: the reading code uses no router, React state or browser location", () => {
    for (const file of ["attendance-import.ts", "attendance-entry-writes.ts"]) {
      const text = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(text).not.toMatch(/@tanstack\/react-router|from "react"|useState|useParams|\blocation\b/);
    }
  });
});

describe("edits made by hand while a sheet is being read", () => {
  it("are kept, reported, and their other saved lines are not removed", async () => {
    const gate = deferred();
    db.read = async (p) => (await gate.wait, everyone(p));
    const { uploads, start, settled } = list();
    const ctx = context("A", ["a1", "a2"], "2026-10-01", 3);
    const hand: Entry = { id: "hand", unit_id: "A", candidate_id: "a1", designation_id: "other-role", shift_hours: 0, is_reliever: false, entry_date: "2026-10-02", code: "A", ot_hours: 0 };
    const stale: Entry = { ...hand, id: "stale", entry_date: "2026-10-03" };
    db.entries = [hand, stale];
    const id = start(ctx, photos("a"));
    uploads.noteHandEdits(ctx, [hand]);
    gate.open();
    const job = await settled(id);
    const a1 = saved("A").filter((e) => e.candidate_id === "a1");
    expect(a1.filter((e) => e.entry_date === "2026-10-02")).toEqual([hand]);
    expect(a1.find((e) => e.id === "stale")).toBeUndefined(); // the sheet still replaces what nobody touched
    expect(saved("A").filter((e) => e.candidate_id === "a2")).toHaveLength(3);
    expect(job.summary).toContain("kept 1 cell you changed");
    expect(uploads.getResults().get(sheetKeyOf(ctx))!.issues.map((i) => i.title)).toContain("1 cell you changed while the sheet was being read was kept");
  });
});

describe("locked sheets", () => {
  it("does not pay for a read once the sheet is approved, nor save when it is approved during the read", async () => {
    const read = vi.fn(async (p: never) => everyone(p));
    db.read = read as never;
    const { start, settled, uploads } = list();
    const ctx = context("A", ["a1"], "2026-10-01", 2);
    db.sheets.set(sheetKeyOf(ctx), { status: "approved", amendment_status: "none" });
    const first = await settled(start(ctx, photos("a")));
    expect(first).toMatchObject({ status: "failed", error: expect.stringContaining("locked") });
    expect(read).not.toHaveBeenCalled();
    db.sheets.clear();
    db.read = async (p) => (db.sheets.set(sheetKeyOf(ctx), { status: "submitted", amendment_status: "none" }), everyone(p));
    uploads.retry(first.id);
    expect((await settled(first.id)).status).toBe("failed");
    expect(db.entries).toEqual([]);
    expect(db.cards).toEqual([]);
  });

  it("uses the page's rule for who may edit", () => {
    const mark = { canMark: true, canApprove: false };
    const approve = { canMark: false, canApprove: true };
    expect(attendanceSheetEditable({ status: "draft", amendment: "none" }, mark)).toBe(true);
    expect(attendanceSheetEditable({ status: "submitted", amendment: "none" }, mark)).toBe(false);
    expect(attendanceSheetEditable({ status: "submitted", amendment: "none" }, approve)).toBe(true);
    expect(attendanceSheetEditable({ status: "approved", amendment: "open" }, mark)).toBe(true);
    expect(attendanceSheetEditable({ status: "approved", amendment: "none" }, { canMark: true, canApprove: true })).toBe(false);
  });
});

describe("several pages", () => {
  it("retry reads only the page that failed, and the card is attached with every file", async () => {
    const reads: string[] = [];
    let broken = true;
    db.read = async (p) => {
      reads.push(p.imageDataUrl);
      if (p.imageDataUrl === "data:two" && broken) throw new Error("The reader is busy");
      return everyone({ ...p, employees: p.employees.filter((e) => (p.imageDataUrl === "data:one" ? e.id === "a1" : e.id === "a2")) });
    };
    const { uploads, start, settled } = list();
    const id = start(context("A", ["a1", "a2"], "2026-10-01", 2), photos("one", "two"));
    const failed = await settled(id);
    expect(failed.error).toBe("Page 2 of 2: The reader is busy (page 1 is saved)");
    expect(saved("A").map((e) => e.candidate_id)).toEqual(["a1", "a1"]);
    broken = false;
    uploads.retry(id);
    const done = await vi.waitFor(() => {
      const j = uploads.getJobs().find((x) => x.id === id)!;
      if (j.status !== "done") throw new Error(j.status);
      return j;
    });
    expect(reads).toEqual(["data:one", "data:two", "data:two"]);
    expect(saved("A")).toHaveLength(4);
    expect(done.summary).toMatch(/^one: 2 cells auto-filled.* — two: 2 cells auto-filled/);
    expect(db.cards).toHaveLength(2);
  });

  it("a refused save fails that upload only", async () => {
    const { start, settled } = list();
    db.failNextUpsert = "refused by the database";
    const a = await settled(start(context("A", ["a1"], "2026-10-01", 2), photos("a")));
    const b = await settled(start(context("B", ["b1"], "2026-10-01", 2), photos("b")));
    expect(a).toMatchObject({ status: "failed", error: "refused by the database" });
    expect(b.status).toBe("done");
    expect(saved("A")).toEqual([]);
    expect(saved("B")).toHaveLength(2);
  });
});

describe("Excel", () => {
  const file = (rows: unknown[][]) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
    return new File([XLSX.write(wb, { type: "array", bookType: "xlsx" })], "muster.xlsx");
  };
  it("two files at once stay on their own site", async () => {
    const { start, settled } = list();
    const source = (f: File): UploadSource => ({ kind: "excel", file: f, cardFiles: async () => [f] });
    const a = start(context("A", ["1"], "2026-10-01", 2), source(file([["ID", "Name", 1, 2], ["10001", "Person One", "P", "P"]])));
    const b = start(context("B", ["2"], "2026-10-01", 2), source(file([["ID", "Name", 1, 2], ["10002", "Person Two", "A", "P"]])));
    expect((await settled(a)).summary).toContain("2 cells imported from muster.xlsx");
    await settled(b);
    expect(saved("A").map((e) => [e.candidate_id, e.code])).toEqual([["1", "P"], ["1", "P"]]);
    expect(saved("B").map((e) => [e.candidate_id, e.code])).toEqual([["2", "A"], ["2", "P"]]);
  });
  it("never adds a person it does not know: their days wait for Create employee", async () => {
    const { uploads, start, settled } = list();
    const ctx = { ...context("A", ["1"], "2026-10-01", 2), createMissing: false };
    const f = file([["ID", "Name", 1, 2], ["10001", "Person One", "P", "P"], ["99999", "Person New", "P", "A"]]);
    const job = await settled(start(ctx, { kind: "excel", file: f, cardFiles: async () => [f] }));
    expect(job.status).toBe("done");
    expect(job.summary).toContain("1 person on the sheet is not in our records yet");
    expect(saved("A").map((e) => e.candidate_id)).toEqual(["1", "1"]);
    const result = () => uploads.getResults().get(sheetKeyOf(ctx))!;
    expect(result().missing).toEqual([{
      id: expect.any(String), name: "Person New", code: "99999", designationId: ROLE, reliever: false,
      rows: [{ entry_date: "2026-10-01", code: "P", ot_hours: 0 }, { entry_date: "2026-10-02", code: "A", ot_hours: 0 }],
    }]);
    uploads.missingDone(sheetKeyOf(ctx), result().missing![0]!.id);
    expect(result().missing).toEqual([]);
  });
  it("keeps the card and lists everyone when nobody on the sheet is known", async () => {
    const { uploads, start, settled } = list();
    const ctx = { ...context("A", ["1"], "2026-10-01", 2), createMissing: false };
    const f = file([["ID", "Name", 1, 2], ["99998", "Person Newone", "P", "P"], ["99999", "Person Newtwo", "P", "P"]]);
    const job = await settled(start(ctx, { kind: "excel", file: f, cardFiles: async () => [f] }));
    expect(job.summary).toContain("2 people on the sheet are not in our records yet. Nothing was marked yet");
    expect(uploads.getResults().get(sheetKeyOf(ctx))!.missing).toHaveLength(2);
    expect(db.upserts).toEqual([]);
    expect(db.cards).toHaveLength(1);
  });
  it("writes nothing when a cell cannot be read, and says which", async () => {
    const { uploads, start, settled } = list();
    const ctx = context("A", ["1"], "2026-10-01", 2);
    const f = file([["ID", "Name", 1, 2], ["10001", "Person One", "P", "??"]]);
    const job = await settled(start(ctx, { kind: "excel", file: f, cardFiles: async () => [f] }));
    expect(job.status).toBe("failed");
    expect(db.upserts).toEqual([]);
    expect(db.cards).toEqual([]);
    expect(uploads.getResults().get(sheetKeyOf(ctx))!.issues[0]!.title).toContain("unreadable cells");
  });
});
