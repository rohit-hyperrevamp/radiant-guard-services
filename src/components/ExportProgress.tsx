import { useSyncExternalStore } from "react";
import { AlertTriangle, Check, Download, Printer, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  dismissExport,
  exportJobs,
  exportPercent,
  subscribeExportJobs,
  type ExportJob,
} from "@/lib/export-progress";
import { cn } from "@/lib/utils";

const NONE: readonly ExportJob[] = [];

/** The one progress card for every export and print (see `runExport`). Mounted once in __root. */
export function ExportProgressHost() {
  const jobs = useSyncExternalStore(subscribeExportJobs, exportJobs, () => NONE);
  if (!jobs.length) return null;
  return (
    <div data-export-progress className="print:hidden">
      {jobs.map((job) => (
        <ExportCard key={job.id} job={job} />
      ))}
    </div>
  );
}

function ExportCard({ job }: { job: ExportJob }) {
  const percent = exportPercent(job.count);
  const running = job.status === "running";
  const failed = job.status === "failed";
  const Icon = failed
    ? AlertTriangle
    : running
      ? job.kind === "print"
        ? Printer
        : Download
      : Check;
  return (
    <div data-export-card data-status={job.status} role={failed ? "alert" : "status"}>
      <div className="flex min-w-0 items-center gap-3">
        <span data-export-icon className="grid h-9 w-9 shrink-0 place-items-center rounded-full">
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-foreground" title={job.title}>
            {job.title}
          </div>
          <div
            className={cn(
              "text-xs",
              failed
                ? "line-clamp-3 text-destructive"
                : running
                  ? "truncate text-muted-foreground"
                  : "line-clamp-2 text-muted-foreground",
            )}
          >
            {job.text}
            {running && job.count ? (
              <span className="tabular-nums">
                {" "}
                {job.count.done.toLocaleString("en-IN")} of{" "}
                {job.count.total.toLocaleString("en-IN")}
              </span>
            ) : null}
          </div>
        </div>
        {running && percent !== null ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground" aria-hidden>
            {percent}%
          </span>
        ) : null}
        {failed && job.retry ? (
          <Button size="sm" variant="outline" className="shrink-0" onClick={job.retry}>
            <RotateCcw /> Retry
          </Button>
        ) : null}
        {!running ? (
          <Button
            size="icon"
            variant="ghost"
            data-no-pill
            className="h-8 w-8 shrink-0 rounded-full text-muted-foreground"
            aria-label="Close"
            onClick={() => dismissExport(job.id)}
          >
            <X />
          </Button>
        ) : null}
      </div>
      {running ? (
        <div
          data-export-bar
          data-known={percent !== null}
          role="progressbar"
          aria-label={job.title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
          aria-valuetext={percent === null ? job.text : undefined}
        >
          <span style={percent !== null ? { transform: `scaleX(${percent / 100})` } : undefined} />
        </div>
      ) : null}
    </div>
  );
}
