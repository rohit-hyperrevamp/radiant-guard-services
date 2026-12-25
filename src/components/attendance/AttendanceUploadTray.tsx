import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, ChevronDown, CircleAlert, Clock3, Loader2, ScanLine, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { attendanceUploads, MAX_READING, useAttendanceUploads, type UploadJob } from "@/lib/attendance-uploads";
import { toast } from "@/lib/attendance-toast";
import { cn } from "@/lib/utils";

const DAY = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short" });
const dayText = (iso: string) => DAY.format(new Date(`${iso}T12:00:00`));

/** Seconds spent on the current step: a count that is true, unlike a guessed percentage. */
function useSeconds(since: number, on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [since, on]);
  return Math.max(0, Math.round((now - since) / 1000));
}

/** The bar fills only when a step is really finished; the step still running pulses. */
export function UploadProgress({ job, waitingAhead }: { job: UploadJob; waitingAhead?: number }) {
  const running = job.status === "running";
  const seconds = useSeconds(job.stepStartedAt, running);
  const pct = Math.round(job.progress * 100);
  const text = job.status === "queued" && waitingAhead !== undefined
    ? waitingAhead > 0 ? `Waiting — ${waitingAhead} ahead in the queue` : "Waiting — next in the queue"
    : job.step;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="min-w-0 truncate" title={text}>{text}</span>
        {running && <span className="shrink-0 tabular-nums text-muted-foreground">{seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`}</span>}
      </div>
      <div
        role="progressbar"
        aria-label={`${job.siteName}: ${text}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={text}
        className="flex h-1.5 overflow-hidden rounded-full bg-foreground/10"
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${pct}%` }} />
        {running && pct < 100 && <div className="h-full animate-pulse rounded-full bg-primary/40 motion-reduce:animate-none" style={{ width: `${Math.min(job.stepShare, 1 - job.progress) * 100}%` }} />}
      </div>
    </div>
  );
}

const ICON = {
  queued: <Clock3 className="h-4 w-4 text-muted-foreground" />,
  running: <Loader2 className="h-4 w-4 animate-spin text-primary motion-reduce:animate-none" />,
  done: <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
  failed: <CircleAlert className="h-4 w-4 text-destructive" />,
  interrupted: <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
} as const;

/** One line for the pill and for screen readers. */
export function uploadsHeadline(jobs: UploadJob[]): string {
  const n = (s: UploadJob["status"]) => jobs.filter((j) => j.status === s).length;
  const problems = n("failed") + n("interrupted");
  const parts = [
    n("running") && `${n("running")} reading`,
    n("queued") && `${n("queued")} waiting`,
    problems && `${problems} not finished`,
    n("done") && `${n("done")} done`,
  ].filter(Boolean);
  return parts.join(" · ");
}

/** Every attendance sheet being read, on every page. Collapses to a pill; hidden when there is nothing to show. */
export function AttendanceUploadTray({ mobile = false }: { mobile?: boolean }) {
  const jobs = useAttendanceUploads();
  const navigate = useNavigate();
  const [open, setOpen] = useState(!mobile);
  const pillRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);

  // Uploads belong to the signed-in person; "View as user" or a new sign-in starts with an empty list.
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => attendanceUploads.setOwner(data.session?.user.id ?? null)).catch(() => {});
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") attendanceUploads.forgetReports();
      attendanceUploads.setOwner(session?.user.id ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (open ? closeRef : pillRef).current?.focus();
  }, [open]);

  if (typeof document === "undefined" || !jobs.length) return null;

  const toggle = (next: boolean) => {
    moveFocus.current = true;
    setOpen(next);
  };
  const openSheet = (j: UploadJob, uploadAgain = false) => {
    if (mobile) setOpen(false);
    void navigate({
      to: "/admin/attendance/$unitId",
      params: { unitId: j.unitId },
      search: { start: j.periodStart, end: j.periodEnd, ...(uploadAgain ? { scan: 1 } : {}) },
    });
  };
  const headline = uploadsHeadline(jobs);
  const finished = jobs.filter((j) => j.status === "done");
  const queue = jobs.filter((j) => j.status === "queued");
  const busy = jobs.some((j) => j.status === "running");
  const trouble = jobs.some((j) => j.status === "failed" || j.status === "interrupted");

  // Portalled to <body>: the admin shell has transformed ancestors that would break position: fixed.
  return createPortal(
    <section aria-label="Attendance uploads" data-upload-tray data-mobile={mobile || undefined} className="fixed z-[41] print:hidden">
      <span role="status" className="sr-only">Attendance uploads: {headline}</span>
      {!open ? (
        <button
          ref={pillRef}
          type="button"
          data-glass="pill"
          aria-expanded={false}
          aria-label={`Attendance uploads: ${headline}. Show the list`}
          onClick={() => toggle(true)}
          className="relative flex h-12 max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full px-4 text-sm font-medium text-foreground shadow-[var(--glass-shadow)] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {ICON[busy ? "running" : trouble ? "failed" : queue.length ? "queued" : "done"]}
          <span className="truncate tabular-nums">{headline}</span>
        </button>
      ) : (
        <div
          data-glass="pill"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            toggle(false);
          }}
          className="relative flex max-h-[min(26rem,55dvh)] w-[min(23rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-[24px] text-foreground shadow-[var(--glass-shadow)] animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none"
        >
          <div className="flex items-center gap-2 py-2 pl-4 pr-2">
            <ScanLine className="h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold leading-tight">Attendance uploads</div>
              <div className="truncate text-[11px] tabular-nums text-muted-foreground">{headline}</div>
            </div>
            {finished.length > 0 && (
              <button type="button" onClick={() => finished.forEach((j) => attendanceUploads.remove(j.id))} className="rounded-full px-2.5 py-1.5 text-xs font-medium text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                Clear done
              </button>
            )}
            <button ref={closeRef} type="button" aria-expanded aria-label="Minimise uploads" onClick={() => toggle(false)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>
          <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain px-2 pb-2" data-lenis-prevent>
            {jobs.map((j) => (
              <li key={j.id} data-upload-status={j.status} className="rounded-2xl bg-card/85 px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="shrink-0">{ICON[j.status]}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold leading-tight" title={j.siteName}>{j.siteName}</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {[j.siteCode, `${dayText(j.periodStart)} – ${dayText(j.periodEnd)}`].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  {j.status !== "running" && (
                    <button type="button" aria-label={`${j.status === "queued" ? "Cancel" : "Dismiss"} ${j.siteName}`} onClick={() => attendanceUploads.remove(j.id)} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-2">
                  {j.status === "queued" || j.status === "running" ? (
                    <UploadProgress job={j} waitingAhead={queue.indexOf(j)} />
                  ) : (
                    <p className={cn("line-clamp-3 text-xs", j.status === "failed" ? "text-destructive" : "text-muted-foreground")} title={j.error ?? j.summary ?? undefined}>
                      {j.status === "done" ? j.summary : j.error}
                    </p>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <TrayAction label={`Open the sheet of ${j.siteName}`} onClick={() => openSheet(j)}>Open sheet</TrayAction>
                  {j.status === "running" && !j.mayHaveSaved && (
                    <TrayAction
                      label={`Cancel ${j.siteName}`}
                      onClick={() => {
                        const r = attendanceUploads.cancel(j.id);
                        if (r.ok) toast.info(`${j.siteName}: upload cancelled. Nothing was saved.`);
                        else toast.error(r.reason);
                      }}
                    >
                      Cancel
                    </TrayAction>
                  )}
                  {j.canRetry && (
                    <TrayAction
                      label={`Retry ${j.siteName}`}
                      onClick={() => {
                        const r = attendanceUploads.retry(j.id);
                        if (!r.ok) toast.error(r.reason);
                      }}
                    >
                      Retry
                    </TrayAction>
                  )}
                  {j.status === "interrupted" && <TrayAction label={`Upload again for ${j.siteName}`} onClick={() => openSheet(j, true)}>Upload again</TrayAction>}
                </div>
              </li>
            ))}
            {queue.length > 0 && <li className="px-2 pt-0.5 text-[11px] text-muted-foreground">{MAX_READING} sheets are read at a time; the rest start by themselves.</li>}
          </ul>
        </div>
      )}
    </section>,
    document.body,
  );
}

function TrayAction({ label, onClick, children }: { label: string; onClick: () => void; children: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="rounded-full bg-foreground/[0.07] px-3 py-1.5 text-xs font-medium outline-none hover:bg-foreground/[0.13] focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </button>
  );
}
