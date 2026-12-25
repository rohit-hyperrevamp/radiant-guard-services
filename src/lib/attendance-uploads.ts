import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { SheetNotifier } from "@/lib/attendance-entry-writes";
import { failScanJob, finishScanJob, heartbeatScanJob, readScanEstimateSeconds, recordScanDuration, startScanJob } from "@/lib/attendance-scan-jobs";
import { toast, withoutOffContractMark } from "@/lib/attendance-toast";
import { errorText } from "@/lib/form-copy";

/**
 * Attendance uploads that keep running while the person works elsewhere in the app.
 *
 * This file only queues, counts and reports. What a job reads and where it saves is fixed inside its
 * `UploadTask` when Read is pressed (attendance-import.ts), so no job can follow the open page.
 */

export const MAX_READING = 3;
const STORE_KEY = "radiant.attendance.uploads.v1";
const BEAT_MS = 20_000;
/** Background tabs may only get a timer once a minute; after this long a silent tab is taken as closed. */
const DEAD_AFTER_MS = 150_000;

export type SheetRef = { unitId: string; periodStart: string; periodEnd: string };
export const sheetKeyOf = (s: SheetRef) => `${s.unitId}|${s.periodStart}|${s.periodEnd}`;

export type UploadIssue = { title: string; detail: string };
/** Somebody on the sheet who is not in the records: their marks wait here until a person creates or finds them. */
export type MissingSheetPerson = {
  id: string;
  name: string;
  code: string | null;
  designationId: string | null;
  reliever: boolean;
  rows: Array<{ entry_date: string; code: string; ot_hours: number }>;
};
export type UploadStep = { label: string; /** Finished steps out of `total`. */ done: number; total: number; saving?: boolean };

export type UploadIO = {
  notify: SheetNotifier;
  step: (step: UploadStep) => void;
  /** One upload writes at a time: two sheets naming the same new person must not both create them. */
  takeSaveTurn: () => Promise<void>;
  releaseSaveTurn: () => void;
  assertSameUser: () => Promise<void>;
  report: (source: string, issues: UploadIssue[]) => void;
  unclear: (cellKeys: Iterable<string>) => void;
  missing: (people: MissingSheetPerson[]) => void;
  editedMeanwhile: (candidateId: string, date: string) => boolean;
};
export type UploadTask = { run: (io: UploadIO) => Promise<string> };

export type UploadStatus = "queued" | "running" | "done" | "failed" | "interrupted";
export type UploadJob = SheetRef & {
  id: string;
  key: string;
  siteName: string;
  siteCode: string | null;
  kind: "image" | "excel";
  pages: number;
  status: UploadStatus;
  step: string;
  /** Share of finished steps, 0–1. */
  progress: number;
  /** Size of the step under way, as a share of the whole (0 = not known yet). */
  stepShare: number;
  stepStartedAt: number;
  error: string | null;
  summary: string | null;
  /** Something may already be on the sheet (saving had started). */
  mayHaveSaved: boolean;
  canRetry: boolean;
};
export type SheetUploadResult = { jobId: string; source: string; issues: UploadIssue[]; unclear: ReadonlySet<string>; summary: string | null; missing?: MissingSheetPerson[] };

/** The upload was stopped on purpose (another person signed in): nothing more may be written. */
export class UploadStopped extends Error {}

export type UploadSpec = SheetRef & {
  siteName: string;
  siteCode: string | null;
  kind: "image" | "excel";
  pages: number;
  task: UploadTask;
  /** Refresh the register's "Reading…" badges. */
  onListChanged?: () => void;
};

type StoredJob = SheetRef & Pick<UploadJob, "id" | "siteName" | "siteCode" | "kind" | "pages" | "status" | "mayHaveSaved"> & { dbId?: string | null };
type StoredTab = { owner: string | null; beat: number; closed: boolean; jobs: StoredJob[] };

export type UploadDeps = {
  now: () => number;
  currentUserId: () => Promise<string | null>;
  toast: SheetNotifier;
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** This tab only (sessionStorage): the check reports name people, so they never outlive the tab or the sign-in. */
  reports?: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  jobs: {
    start: (spec: UploadSpec, estimateSeconds: number) => Promise<string | null>;
    beat: (id: string, pct: number, eta: number) => Promise<unknown>;
    finish: (id: string, summary: string) => Promise<unknown>;
    fail: (id: string, message: string) => Promise<unknown>;
  };
  estimateSeconds: () => number;
  recordSeconds: (seconds: number) => void;
};

type Live = {
  spec: UploadSpec | null;
  owner: string | null;
  /** Cells changed by hand since Read was pressed ("candidate|date"). */
  edited: Set<string>;
  dbId: string | null;
  /** Dropped (another person signed in): its promise may still be running but can do nothing more. */
  dropped: boolean;
  cancelled?: boolean;
};

const isActive = (j: UploadJob) => j.status === "queued" || j.status === "running";
const overlaps = (a: SheetRef, b: SheetRef) => a.unitId === b.unitId && a.periodStart <= b.periodEnd && b.periodStart <= a.periodEnd;

const REPORTS_KEY = "radiant.attendance.upload-reports";
const REPORTS_KEPT = 20;

export class AttendanceUploads {
  private jobs: UploadJob[] = [];
  private results: ReadonlyMap<string, SheetUploadResult> = new Map();
  private live = new Map<string, Live>();
  private listeners = new Set<() => void>();
  private viewing: string | null = null;
  private owner: string | null = null;
  private saveTail: Promise<void> = Promise.resolve();
  private seq = 0;
  private readonly tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  private beatTimer: ReturnType<typeof setInterval> | null = null;
  private asking = false;

  constructor(private readonly deps: UploadDeps) {}

  // ---- Reading the state ----
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getJobs = () => this.jobs;
  getResults = () => this.results;
  activeFor(key: string) {
    return this.jobs.find((j) => j.key === key && isActive(j)) ?? null;
  }

  // ---- What the pages call ----
  enqueue(spec: UploadSpec): { ok: true; id: string } | { ok: false; reason: string } {
    const clash = this.jobs.find((j) => isActive(j) && overlaps(j, spec));
    if (clash)
      return {
        ok: false,
        reason:
          clash.key === sheetKeyOf(spec)
            ? "This site's sheet is already being read. Wait for it to finish."
            : "Another period of this site that shares these dates is being read. Wait for it to finish.",
      };
    if (this.otherTabs().some((t) => t.jobs.some((j) => (j.status === "queued" || j.status === "running") && overlaps(j, spec))))
      return { ok: false, reason: "This site's sheet is being read in another Radiant tab. Wait for it to finish." };
    const key = sheetKeyOf(spec);
    // A new upload for the sheet replaces what an earlier one left in the list.
    for (const j of this.jobs) if (j.key === key) this.live.delete(j.id);
    const id = `${this.tabId}-${(this.seq += 1)}`;
    this.live.set(id, { spec, owner: this.owner, edited: new Set(), dbId: null, dropped: false });
    this.setJobs([
      ...this.jobs.filter((j) => j.key !== key),
      {
        id, key, unitId: spec.unitId, periodStart: spec.periodStart, periodEnd: spec.periodEnd,
        siteName: spec.siteName, siteCode: spec.siteCode, kind: spec.kind, pages: spec.pages,
        status: "queued", step: "Waiting for its turn", progress: 0, stepShare: 0, stepStartedAt: this.deps.now(),
        error: null, summary: null, mayHaveSaved: false, canRetry: false,
      },
    ]);
    this.pump();
    return { ok: true, id };
  }

  retry(id: string): { ok: true } | { ok: false; reason: string } {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || job.status !== "failed" || !this.live.get(id)?.spec) return { ok: false, reason: "The file is no longer here. Upload it again." };
    if (this.jobs.some((j) => j.id !== id && isActive(j) && overlaps(j, job))) return { ok: false, reason: "This site's sheet is already being read." };
    this.patch(id, { status: "queued", step: "Waiting for its turn", error: null, canRetry: false, stepStartedAt: this.deps.now() });
    this.pump();
    return { ok: true };
  }

  /** Take a waiting or finished upload off the list. One that is being read cannot be taken back. */
  remove(id: string) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || job.status === "running") return;
    this.live.delete(id);
    this.setJobs(this.jobs.filter((j) => j.id !== id));
  }

  /** Stop an upload that is still being read. Once saving has started it must finish, or half a sheet would be left. */
  cancel(id: string): { ok: true } | { ok: false; reason: string } {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || !isActive(job)) return { ok: false, reason: "This upload has already finished." };
    if (job.mayHaveSaved) return { ok: false, reason: "It is already saving, so it cannot be stopped now." };
    const live = this.live.get(id);
    if (live) {
      live.cancelled = true;
      live.dropped = true;
      live.spec = null;
    }
    this.live.delete(id);
    this.setJobs(this.jobs.filter((j) => j.id !== id));
    this.pump();
    return { ok: true };
  }

  /** Signed out: the reports (they name people) leave this computer. */
  forgetReports() {
    this.results = new Map();
    this.writeReports();
    this.listeners.forEach((fn) => fn());
  }

  /** The open attendance sheet. Its finished uploads leave the tray — the sheet itself shows the report. */
  view(key: string) {
    this.viewing = key;
    const seen = this.jobs.filter((j) => j.key === key && j.status === "done");
    if (seen.length) this.setJobs(this.jobs.filter((j) => !seen.includes(j)));
    return () => {
      if (this.viewing === key) this.viewing = null;
    };
  }

  /** Call BEFORE a hand edit is saved: an upload in progress for that sheet then leaves the cell alone. */
  noteHandEdits(sheet: SheetRef, cells: Iterable<{ candidate_id: string; entry_date: string }>) {
    const key = sheetKeyOf(sheet);
    const lives = this.jobs.filter((j) => j.key === key && (isActive(j) || j.canRetry)).map((j) => this.live.get(j.id));
    if (!lives.length) return;
    for (const c of cells) for (const l of lives) l?.edited.add(`${c.candidate_id}|${c.entry_date}`);
  }

  markChecked(key: string) {
    this.setResult(key, (r) => r && { ...r, issues: [] });
  }
  /** This person is on the sheet now (created, or found in the records). */
  missingDone(key: string, id: string) {
    this.setResult(key, (r) => r && { ...r, missing: r.missing?.filter((p) => p.id !== id) });
  }
  clearUnclear(key: string) {
    this.setResult(key, (r) => r && { ...r, unclear: new Set() });
  }

  /** The signed-in person. A different one never sees, continues or saves the previous person's uploads. */
  setOwner(userId: string | null) {
    if (!userId || userId === this.owner) return;
    if (this.owner) {
      for (const l of this.live.values()) l.dropped = true;
      this.live.clear();
      this.results = new Map();
      this.jobs = [];
      this.owner = userId;
      this.writeReports();
    } else {
      for (const l of this.live.values()) l.owner ??= userId;
      this.owner = userId;
      this.restoreReports();
    }
    this.restoreInterrupted();
    this.setJobs(this.jobs);
    this.pump();
  }

  // ---- Running ----
  private pump() {
    while (this.jobs.filter((j) => j.status === "running").length < MAX_READING) {
      const next = this.jobs.find((j) => j.status === "queued");
      if (!next) return;
      this.patch(next.id, { status: "running", step: "Starting", stepStartedAt: this.deps.now() });
      void this.run(next.id);
    }
  }

  private async assertOwner(live: Live) {
    if (live.dropped) throw new UploadStopped("Stopped: another person signed in.");
    const now = await this.deps.currentUserId();
    if (!now) throw new UploadStopped("You were signed out. Sign in and try again.");
    live.owner ??= now;
    if (live.dropped || now !== live.owner) throw new UploadStopped("Stopped: another person signed in.");
  }

  private async run(id: string) {
    const live = this.live.get(id)!;
    const spec = live.spec!;
    const key = sheetKeyOf(spec);
    const startedAt = this.deps.now();
    const isImage = spec.kind === "image";
    const estimate = isImage ? this.deps.estimateSeconds() * spec.pages : 10;
    const job = () => this.jobs.find((j) => j.id === id);
    const patch = (p: Partial<UploadJob>) => {
      if (!live.dropped) this.patch(id, p);
    };
    const isOpen = () => this.viewing === key;

    // The register's badge is a courtesy: it never holds up or fails the upload.
    const dbJob = this.deps.jobs.start(spec, estimate).catch(() => null);
    void dbJob.then((dbId) => {
      live.dbId = dbId;
      this.persist();
      spec.onListChanged?.();
    });
    const beat = setInterval(() => {
      if (live.dbId) void this.deps.jobs.beat(live.dbId, (job()?.progress ?? 0) * 100, estimate - (this.deps.now() - startedAt) / 1000).catch(() => {});
    }, 5000);

    let release: (() => void) | null = null;
    const releaseSaveTurn = () => {
      release?.();
      release = null;
    };
    const onlyWhenOpen = (kind: "error" | "warning" | "info" | "success"): SheetNotifier["info"] =>
      (message, opts) => (isOpen() && !live.dropped ? this.deps.toast[kind](message, opts) : undefined);
    const io: UploadIO = {
      // Notices of a sheet that is not on screen stay in its report instead of popping up over other work.
      notify: { error: onlyWhenOpen("error"), warning: onlyWhenOpen("warning"), info: onlyWhenOpen("info"), success: onlyWhenOpen("success") },
      step: (s) =>
        patch({
          step: s.label,
          stepShare: s.total ? 1 / s.total : 0,
          progress: Math.max(job()?.progress ?? 0, Math.min(1, s.total ? s.done / s.total : 0)),
          stepStartedAt: this.deps.now(),
          ...(s.saving ? { mayHaveSaved: true } : {}),
        }),
      takeSaveTurn: async () => {
        if (!release) {
          const previous = this.saveTail;
          let done!: () => void;
          this.saveTail = new Promise((r) => (done = r));
          patch({ step: "Waiting to save", stepStartedAt: this.deps.now() });
          await previous;
          release = done;
        }
        await this.assertOwner(live);
      },
      releaseSaveTurn,
      assertSameUser: () => this.assertOwner(live),
      report: (source, issues) => {
        if (!live.dropped) this.setResult(key, (r) => ({ jobId: id, source, issues, unclear: r?.unclear ?? new Set(), summary: null, missing: r?.jobId === id ? r.missing : undefined }));
      },
      missing: (people) => {
        if (live.dropped || !people.length) return;
        this.setResult(key, (r) => {
          // Reading a page again gives the same people once, with their latest marks.
          const mine = new Map((r?.jobId === id ? r.missing ?? [] : []).map((p) => [p.id, p]));
          for (const p of people) mine.set(p.id, p);
          return { jobId: id, source: r?.source || "sheet", issues: r?.issues ?? [], unclear: r?.unclear ?? new Set(), summary: null, missing: [...mine.values()] };
        });
      },
      unclear: (cells) => {
        const add = Array.from(cells);
        if (live.dropped || !add.length) return;
        this.setResult(key, (r) => ({ jobId: id, source: r?.source ?? "sheet", issues: r?.issues ?? [], missing: r?.jobId === id ? r.missing : undefined, summary: r?.summary ?? null, unclear: new Set([...(r?.unclear ?? []), ...add]) }));
      },
      // Asked before every write, so it is also the last stop for an upload whose owner signed out.
      editedMeanwhile: (candidateId, date) => {
        if (live.dropped) throw new UploadStopped("Stopped: another person signed in.");
        return live.edited.has(`${candidateId}|${date}`);
      },
    };

    let dbError: string | null = null;
    let summary = "";
    try {
      await this.assertOwner(live);
      summary = await spec.task.run(io);
      if (live.dropped) return;
      if (isImage) this.deps.recordSeconds((this.deps.now() - startedAt) / 1000 / Math.max(1, spec.pages));
      live.spec = null; // lets the photos go
      this.setResult(key, (r) => ({ jobId: id, source: r?.source ?? "sheet", issues: r?.issues ?? [], unclear: r?.unclear ?? new Set(), summary, missing: r?.jobId === id ? r.missing : undefined }));
      patch({ status: "done", step: "Done", progress: 1, summary });
      if (isOpen()) {
        this.deps.toast.success(summary);
        setTimeout(() => this.remove(id), 6000);
      } else this.deps.toast.success(`${spec.siteName}: attendance read. Open the sheet to check it.`);
    } catch (e) {
      const raw = errorText(e, "Could not read this sheet. Please try again.");
      dbError = withoutOffContractMark(raw);
      if (live.dropped) return;
      patch({ status: "failed", step: "Not finished", error: dbError, canRetry: true });
      if (isOpen()) this.deps.toast.error(raw);
      else this.deps.toast.error(`${spec.siteName}: attendance not read. ${dbError}`);
    } finally {
      releaseSaveTurn();
      clearInterval(beat);
      this.pump();
      if (live.cancelled) dbError = "Cancelled before it was saved";
      const dbId = await dbJob;
      if (dbId) await (dbError ? this.deps.jobs.fail(dbId, dbError) : this.deps.jobs.finish(dbId, summary || "Sheet read")).catch(() => {});
      spec.onListChanged?.();
    }
  }

  // ---- State changes ----
  private patch(id: string, p: Partial<UploadJob>) {
    this.setJobs(this.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)));
  }
  private setResult(key: string, next: (r: SheetUploadResult | undefined) => SheetUploadResult | undefined) {
    const value = next(this.results.get(key));
    if (!value) return;
    this.results = new Map(this.results).set(key, value);
    this.writeReports();
    this.listeners.forEach((fn) => fn());
  }
  private writeReports() {
    try {
      const store = this.deps.reports?.();
      if (!store) return;
      if (!this.results.size || !this.owner) return store.removeItem(REPORTS_KEY);
      const list = [...this.results].slice(-REPORTS_KEPT).map(([key, r]) => [key, { ...r, unclear: [...r.unclear] }]);
      store.setItem(REPORTS_KEY, JSON.stringify({ owner: this.owner, list }));
    } catch { /* storage full or private mode: the report simply does not survive a reload */ }
  }
  /** After a reload the open sheet shows its last check report again. */
  private restoreReports() {
    try {
      const store = this.deps.reports?.();
      const saved = JSON.parse(store?.getItem(REPORTS_KEY) ?? "null") as { owner: string; list: [string, Omit<SheetUploadResult, "unclear"> & { unclear: string[] }][] } | null;
      if (!saved) return;
      if (saved.owner !== this.owner) return store?.removeItem(REPORTS_KEY);
      const back = new Map(saved.list.map(([key, r]) => [key, { ...r, unclear: new Set(r.unclear) } as SheetUploadResult]));
      for (const [key, r] of this.results) back.set(key, r);
      this.results = back;
    } catch { /* an unreadable report is dropped */ }
  }
  private setJobs(jobs: UploadJob[]) {
    this.jobs = jobs;
    this.guardPage();
    this.persist();
    this.listeners.forEach((fn) => fn());
  }

  // ---- Closing and reloading the page ----
  private guardPage() {
    if (typeof window === "undefined") return;
    const busy = this.jobs.some(isActive);
    if (busy !== this.asking) window[busy ? "addEventListener" : "removeEventListener"]("beforeunload", this.askBeforeLeaving as EventListener);
    this.asking = busy;
    // Anything unfinished is written down, so a reload can say what was cut off.
    const unfinished = this.jobs.some((j) => j.status !== "done");
    if (unfinished === (this.beatTimer !== null)) return;
    if (unfinished) {
      window.addEventListener("pagehide", this.onPageHide);
      window.addEventListener("pageshow", this.onPageShow);
      this.beatTimer = setInterval(() => this.persist(), BEAT_MS);
    } else {
      window.removeEventListener("pagehide", this.onPageHide);
      window.removeEventListener("pageshow", this.onPageShow);
      if (this.beatTimer) clearInterval(this.beatTimer);
      this.beatTimer = null;
    }
  }
  private askBeforeLeaving = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = "";
  };
  private onPageHide = () => this.persist(true);
  private onPageShow = () => this.persist();

  private readStore(): Record<string, StoredTab> {
    try {
      return (JSON.parse(this.deps.storage()?.getItem(STORE_KEY) ?? "{}") ?? {}) as Record<string, StoredTab>;
    } catch {
      return {};
    }
  }
  private writeStore(all: Record<string, StoredTab>) {
    try {
      if (Object.keys(all).length) this.deps.storage()?.setItem(STORE_KEY, JSON.stringify(all));
      else this.deps.storage()?.removeItem(STORE_KEY);
    } catch { /* private mode: uploads still work, only the "interrupted" note is lost */ }
  }
  private isDead = (t: StoredTab) => t.closed || this.deps.now() - t.beat > DEAD_AFTER_MS;
  private otherTabs() {
    return Object.entries(this.readStore()).filter(([id, t]) => id !== this.tabId && !this.isDead(t)).map(([, t]) => t);
  }
  /** Only site, period and state are kept — never names, marks or the file. */
  private persist(closed = false) {
    const all = this.readStore();
    const jobs: StoredJob[] = this.jobs
      .filter((j) => j.status !== "done")
      .map(({ id, unitId, periodStart, periodEnd, siteName, siteCode, kind, pages, status, mayHaveSaved }) => ({
        id, unitId, periodStart, periodEnd, siteName, siteCode, kind, pages, status, mayHaveSaved, dbId: this.live.get(id)?.dbId ?? null,
      }));
    if (!jobs.length && !all[this.tabId]) return;
    if (jobs.length) all[this.tabId] = { owner: this.owner, beat: this.deps.now(), closed, jobs };
    else delete all[this.tabId];
    this.writeStore(all);
  }
  private restoreInterrupted() {
    const all = this.readStore();
    for (const [id, tab] of Object.entries(all)) {
      if (id === this.tabId || !this.isDead(tab)) continue;
      if (tab.owner !== this.owner) {
        if (this.deps.now() - tab.beat > 7 * 86_400_000) delete all[id];
        continue;
      }
      delete all[id];
      for (const j of tab.jobs) {
        const key = sheetKeyOf(j);
        if (this.jobs.some((x) => x.key === key)) continue;
        this.jobs = [
          ...this.jobs,
          {
            ...j, key, status: "interrupted", step: "Interrupted", progress: 0, stepShare: 0, stepStartedAt: this.deps.now(), summary: null, canRetry: false,
            error:
              j.status === "failed"
                ? "This upload had not finished. Upload the file again."
                : j.mayHaveSaved
                  ? "The page was closed while saving, so part of the sheet may be saved. Upload the file again."
                  : "The page was closed before it was read. Nothing was saved. Upload the file again.",
          },
        ];
        if (j.status === "running" && j.dbId) void this.deps.jobs.fail(j.dbId, "Interrupted: the page was closed").catch(() => {});
      }
    }
    this.writeStore(all);
  }
}

export const attendanceUploads = new AttendanceUploads({
  now: () => Date.now(),
  currentUserId: async () => (await supabase.auth.getSession()).data.session?.user.id ?? null,
  toast,
  storage: () => (typeof window === "undefined" ? null : window.localStorage),
  reports: () => (typeof window === "undefined" ? null : window.sessionStorage),
  jobs: {
    start: (s, estimateSeconds) => startScanJob({ unitId: s.unitId, periodStart: s.periodStart, periodEnd: s.periodEnd, kind: s.kind, estimateSeconds }),
    beat: heartbeatScanJob,
    finish: finishScanJob,
    fail: failScanJob,
  },
  estimateSeconds: readScanEstimateSeconds,
  recordSeconds: recordScanDuration,
});

const NO_JOBS: UploadJob[] = [];
const NO_RESULTS: ReadonlyMap<string, SheetUploadResult> = new Map();
export const useAttendanceUploads = () => useSyncExternalStore(attendanceUploads.subscribe, attendanceUploads.getJobs, () => NO_JOBS);
export const useSheetUploadResult = (key: string) =>
  useSyncExternalStore(attendanceUploads.subscribe, attendanceUploads.getResults, () => NO_RESULTS).get(key) ?? null;
