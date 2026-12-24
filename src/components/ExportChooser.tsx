import { useEffect, useState } from "react";
import { FileSpreadsheet, FileText, BarChart3, Printer, Paperclip } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRouterState } from "@tanstack/react-router";
import { useCurrentPermissions } from "@/lib/rbac";
import { moduleForPath } from "@/lib/rbac-modules";
import {
  EXPORT_REQUEST_EVENT,
  setExportGuard,
  writePdf,
  writeXlsx,
  type ExportRequestPayload,
} from "@/lib/csv-export";
import { bindExportProgress, runExport } from "@/lib/export-progress";

type OptionKind = string;

export function ExportChooser() {
  const [payload, setPayload] = useState<ExportRequestPayload | null>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { canExport, isLoading } = useCurrentPermissions();
  const moduleKey = moduleForPath(pathname);
  const allowed = isLoading || !moduleKey || canExport(moduleKey);

  useEffect(() => {
    setExportGuard(() => allowed);
    return () => setExportGuard(null);
  }, [allowed]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as unknown as { __radiantExportChooserMounted?: boolean };
    w.__radiantExportChooserMounted = true;
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<ExportRequestPayload>).detail;
      if (!detail) return;
      setPayload(detail);
    };
    window.addEventListener(EXPORT_REQUEST_EVENT, handler as EventListener);
    return () => {
      window.removeEventListener(EXPORT_REQUEST_EVENT, handler as EventListener);
      w.__radiantExportChooserMounted = false;
    };
  }, []);

  const close = () => setPayload(null);

  // The chooser closes at once and the progress card (ExportProgressHost) takes over.
  const run = (kind: OptionKind, title: string) => {
    if (!payload) return;
    const chosen = payload;
    const option = chosen.extraOptions?.find((o) => o.key === kind);
    setPayload(null);
    void runExport({ title, kind: option?.icon === "print" ? "print" : "download" }, async (progress) => {
      if (kind === "xlsx") return writeXlsx(chosen, progress);
      if (kind === "pdf") return writePdf(chosen, { progress });
      if (option) {
        bindExportProgress(chosen.rows, progress);
        await progress.step("Collecting the pages");
        return option.run(progress);
      }
      if (chosen.mis) return writeXlsx(chosen.mis, progress);
    });
  };

  const fileLabel = (payload?.filename ?? "").replace(/\.(csv|xlsx?|pdf)$/i, "").replace(/[_-]+/g, " ").trim();
  const rowCount = payload?.rows.length ?? 0;
  const hasMis = !!payload?.mis;

  const extra = (place: "start" | "end") =>
    (payload?.extraOptions ?? [])
      .filter((o) => (o.placement ?? "end") === place)
      .map((o) => ({
        kind: o.key,
        title: o.title,
        desc: o.desc,
        icon: o.icon === "print" ? Printer : Paperclip,
        iconWrap:
          o.icon === "print"
            ? "bg-secondary text-foreground ring-1 ring-border"
            : "bg-rose-500/10 text-rose-600 ring-1 ring-rose-500/20 dark:text-rose-300",
        hover: "hover:border-foreground/25",
      }));
  const options: {
    kind: OptionKind;
    title: string;
    desc: string;
    icon: typeof FileSpreadsheet;
    iconWrap: string;
    hover: string;
  }[] = payload
    ? [
        ...extra("start"),
        {
          kind: "xlsx",
          title: payload.labels?.xlsx?.title ?? "Download XLS",
          desc: payload.labels?.xlsx?.desc ?? "Excel-compatible spreadsheet",
          icon: FileSpreadsheet,
          iconWrap: "bg-emerald-500/10 text-emerald-600 ring-1 ring-emerald-500/20 dark:text-emerald-300",
          hover: "hover:border-emerald-500/40",
        },
        {
          kind: "pdf",
          title: payload.labels?.pdf?.title ?? "Download PDF",
          desc: payload.labels?.pdf?.desc ?? "Printable, shareable document",
          icon: FileText,
          iconWrap: "bg-red-500/10 text-red-600 ring-1 ring-red-500/20 dark:text-red-300",
          hover: "hover:border-red-500/40",
        },
        ...(hasMis
          ? [
              {
                kind: "mis" as const,
                title: payload.mis?.title ?? "Download MIS",
                desc: payload.mis?.desc ?? "Management summary spreadsheet",
                icon: BarChart3,
                iconWrap: "bg-indigo-500/10 text-indigo-600 ring-1 ring-indigo-500/20 dark:text-indigo-300",
                hover: "hover:border-indigo-500/40",
              },
            ]
          : []),
        ...extra("end"),
      ]
    : [];

  return (
    <Dialog open={!!payload} onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent className="sm:max-w-2xl p-0 overflow-hidden gap-0">
        <DialogHeader className="px-6 pt-6 pb-4 border-b bg-gradient-to-b from-muted/40 to-transparent">
          <DialogTitle className="text-xl font-semibold tracking-tight">Export data</DialogTitle>
          <DialogDescription className="text-sm">
            Choose a format to download
            {payload ? ` · ${rowCount} ${rowCount === 1 ? "row" : "rows"}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div
          className={`grid gap-3 p-6 ${options.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}
        >
          {options.map((opt) => {
            const Icon = opt.icon;
            return (
              <button
                key={opt.kind}
                type="button"
                onClick={() => run(opt.kind, `${opt.title.replace(/^Download /, "")} · ${fileLabel}`)}
                className={`group relative flex flex-col items-start gap-3 rounded-xl border bg-card p-4 text-left transition-all ${opt.hover}`}
              >
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-lg ${opt.iconWrap}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-foreground">{opt.title}</div>
                  <div className="text-xs text-muted-foreground">{opt.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
