/**
 * Export progress: every export runs inside `runExport`, which shows one card
 * (`ExportProgressHost`, mounted in __root) from the first click to "ready" or "failed".
 *
 * The bar is only determinate when the export reports a real count (`step(label, { done, total })`);
 * otherwise it is indeterminate. Never invent a percentage.
 */
import { errorText } from "@/lib/form-copy";

export type ExportCount = { done: number; total: number };
export type ExportProgress = {
  /** Say what is happening now. Await it: it lets the screen repaint before heavy work goes on. */
  step: (label: string, count?: ExportCount) => Promise<void>;
};

export type ExportKind = "download" | "print";
export type ExportJob = {
  id: number;
  title: string;
  kind: ExportKind;
  status: "running" | "done" | "failed";
  /** Current step while running, result line when done, reason when failed. */
  text: string;
  count: ExportCount | null;
  retry: (() => void) | null;
};

/** Return `false` when nothing was exported (the caller already said why), a string to describe the result. */
export type ExportRun = (progress: ExportProgress) => Promise<unknown> | unknown;

const DONE_MS = 3500;
/** Repaint at most this often inside long loops, so reporting never slows the export down. */
const PAINT_EVERY_MS = 80;

let jobs: readonly ExportJob[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

export const exportJobs = () => jobs;
export function subscribeExportJobs(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const set = (next: readonly ExportJob[]) => {
  jobs = next;
  listeners.forEach((l) => l());
};
const patch = (id: number, change: Partial<ExportJob>) =>
  set(jobs.map((j) => (j.id === id ? { ...j, ...change } : j)));

export const dismissExport = (id: number) => set(jobs.filter((j) => j.id !== id));

/** Resolves after the browser has painted (or 60 ms later in a hidden tab, where frames never come). */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 60);
    if (typeof requestAnimationFrame !== "function") return;
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(timer);
        resolve();
      }, 0),
    );
  });
}

/** 0–100 from a real count, or null when no count is known. */
export function exportPercent(count: ExportCount | null): number | null {
  if (!count || count.total <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((count.done / count.total) * 100)));
}

/**
 * Run an export with its progress card. Failures are shown on the card (with Retry) and never thrown,
 * so callers need no toast of their own. Resolves true when a file (or the print window) was produced.
 */
export async function runExport(
  opts: { title: string; kind?: ExportKind },
  run: ExportRun,
): Promise<boolean> {
  const id = nextId++;
  const kind = opts.kind ?? "download";
  const attempt = async (): Promise<boolean> => {
    let lastPaint = 0;
    let lastLabel = "";
    const progress: ExportProgress = {
      step: async (text, count) => {
        const now = Date.now();
        const last = count && count.done >= count.total;
        if (text === lastLabel && !last && now - lastPaint < PAINT_EVERY_MS) return;
        lastLabel = text;
        patch(id, { text, count: count ?? null });
        await nextPaint();
        lastPaint = Date.now();
      },
    };
    const base: ExportJob = {
      id,
      title: opts.title,
      kind,
      status: "running",
      text: "Starting…",
      count: null,
      retry: null,
    };
    set(
      jobs.some((j) => j.id === id) ? jobs.map((j) => (j.id === id ? base : j)) : [...jobs, base],
    );
    await nextPaint();
    try {
      const result = await run(progress);
      if (result === false) {
        dismissExport(id);
        return false;
      }
      patch(id, {
        status: "done",
        count: null,
        text:
          typeof result === "string" && result
            ? result
            : kind === "print"
              ? "Print window opened"
              : "File ready",
      });
      setTimeout(() => dismissExport(id), DONE_MS);
      return true;
    } catch (e) {
      console.error(e);
      patch(id, {
        status: "failed",
        count: null,
        text: errorText(e, "Export failed"),
        retry: () => void attempt(),
      });
      return false;
    }
  };
  return attempt();
}

/**
 * Composed exports (attendance + proof PDF) are started from a chooser option that only passes the
 * rows on. The chooser binds its progress to those rows, so the export can report real steps.
 */
const bound = new WeakMap<object, ExportProgress>();
export const bindExportProgress = (rows: object, progress: ExportProgress) => {
  bound.set(rows, progress);
};
export const boundExportProgress = (rows: object): ExportProgress | undefined => bound.get(rows);
