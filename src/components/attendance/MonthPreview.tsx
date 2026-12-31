import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { roundDutyDays } from "@/lib/duty-days";
import { useDutyLanguage } from "@/lib/duty-language";

export type PreviewDay = { date: string; day: number; weekday: string };
export type PreviewRow = {
  key: string; empCode: string; name: string; designation: string; reliever: boolean;
  codes: Record<string, string>; ed: Record<string, number>;
  present: number; wo: number; edDays: number; phDays: number; total: number;
};

/**
 * "Preview" on a phone: the whole month as on the computer sheet, to look at. Names stay in place, days scroll
 * sideways, totals at the end (the page's own totals, never counted here). Tapping a day opens it for marking.
 * "Turn" lays the sheet sideways for people whose phone does not rotate by itself.
 */
export function MonthPreview(p: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle: string;
  dates: PreviewDay[];
  rows: PreviewRow[];
  colorOf: (code: string) => string | undefined;
  /** Clock hours of an OT, by the row's duty length. */
  hoursOf: (rowKey: string, duties: number) => number;
  todayStr: string;
  date: string;
  onPick: (date: string, rowKey?: string) => void;
}) {
  const { t } = useDutyLanguage();
  const [turned, setTurned] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onClose = useRef(p.onClose);
  onClose.current = p.onClose;
  useEffect(() => {
    if (!p.open) return;
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const root = document.documentElement;
    root.setAttribute("data-m3-sheet-open", "");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose.current(); };
    window.addEventListener("keydown", onKey);
    return () => {
      root.removeAttribute("data-m3-sheet-open");
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, [p.open]);
  // Start with the day being marked in view.
  useEffect(() => {
    if (!p.open) return;
    const frame = requestAnimationFrame(() => {
      const box = scroller.current;
      const th = box?.querySelector<HTMLElement>(`[data-pv="${p.date}"]`);
      if (box && th) box.scrollLeft = Math.max(0, th.offsetLeft - box.clientWidth * 0.6);
    });
    return () => cancelAnimationFrame(frame);
  }, [p.open, p.date, turned]);
  if (!p.open || typeof document === "undefined") return null;

  const totals = [
    { key: "present", label: "P" }, { key: "wo", label: "WO" }, { key: "edDays", label: "OT" }, { key: "phDays", label: "PH" }, { key: "total", label: "Total" },
  ] as const;
  const line = "border-b border-r border-border";
  const btn = "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-secondary px-3.5 text-sm font-medium";
  return createPortal(
    <div
      role="dialog" aria-modal="true" aria-label={p.title} data-month-preview data-turned={turned || undefined}
      className={cn("fixed z-[95] flex flex-col bg-background", !turned && "inset-0")}
      style={turned
        ? { top: 0, left: "100%", width: "100dvh", maxWidth: "none", height: "100vw", transform: "rotate(90deg)", transformOrigin: "0 0", paddingLeft: "var(--safe-top)", paddingRight: "var(--safe-bottom)" }
        : { paddingTop: "var(--safe-top)", paddingBottom: "var(--safe-bottom)", paddingLeft: "var(--safe-left)", paddingRight: "var(--safe-right)" }}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold">{p.title}</div>
          <div className="truncate text-xs text-muted-foreground">{p.subtitle}</div>
        </div>
        <button type="button" data-no-pill className={btn} onClick={() => setTurned((v) => !v)}><RotateCw className="h-4 w-4" /> {t("attTurn")}</button>
        <button ref={closeRef} type="button" data-no-pill className={cn(btn, "w-11 justify-center px-0")} aria-label={t("close")} onClick={p.onClose}><X className="h-5 w-5" /></button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto overscroll-contain border-t border-border">
        <table data-preview-table className="border-separate border-spacing-0 text-center text-xs tabular-nums">
          <thead>
            <tr>
              <th className={cn(line, "sticky left-0 top-0 z-30 w-28 min-w-28 max-w-28 bg-muted px-2 py-1.5 text-left font-medium")}>{p.rows.length}</th>
              {p.dates.map((d) => (
                <th key={d.date} data-pv={d.date} className={cn(line, "sticky top-0 z-20 h-11 w-9 min-w-9 bg-muted p-0 font-medium", d.date === p.date && "bg-accent text-accent-foreground", d.date > p.todayStr && "text-muted-foreground")}>
                  <span className="block text-[10px] font-normal leading-tight">{d.weekday.slice(0, 2)}</span>
                  <span className="block text-sm leading-tight">{d.day}</span>
                </th>
              ))}
              {totals.map((c) => <th key={c.key} className={cn(line, "sticky top-0 z-20 min-w-11 bg-muted px-1 font-medium")}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {p.rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" style={{ borderRadius: 0 }} className={cn(line, "sticky left-0 z-10 w-28 min-w-28 max-w-28 bg-card px-2 py-1 text-left font-normal")}>
                  <span className="line-clamp-2 break-words text-xs font-medium leading-tight">{r.name || "Unnamed"}</span>
                  <span className="block truncate text-[10px] text-muted-foreground">{r.empCode || r.designation}{r.reliever ? " · R" : ""}</span>
                </th>
                {p.dates.map((d) => {
                  const code = r.codes[d.date] ?? "";
                  const ot = r.ed[d.date] ? p.hoursOf(r.key, r.ed[d.date]) : 0;
                  const future = d.date > p.todayStr;
                  return (
                    <td key={d.date} className={cn(line, "p-0", future && "bg-muted/50", d.date === p.date && "bg-accent/10")}>
                      <button type="button" data-no-pill disabled={future} onClick={() => p.onPick(d.date, r.key)} style={{ borderRadius: 0 }} aria-label={`${r.name}, ${d.day}: ${code || "not marked"}${ot ? `, OT ${ot} h` : ""}`} className="flex h-11 w-9 flex-col items-center justify-center rounded-none leading-tight">
                        {code ? <span className="text-sm font-semibold" style={{ color: p.colorOf(code) }}>{code}</span> : !ot && !future ? <span className="text-muted-foreground">–</span> : null}
                        {ot ? <span className="text-[10px] font-medium text-amber-700 dark:text-amber-300">+{ot}h</span> : null}
                      </button>
                    </td>
                  );
                })}
                {totals.map((c) => <td key={c.key} className={cn(line, "bg-card px-1.5 text-sm", c.key === "total" && "font-semibold")}>{roundDutyDays(r[c.key])}</td>)}
              </tr>
            ))}
            <tr>
              <th scope="row" className={cn(line, "sticky left-0 z-10 bg-muted px-2 py-2 text-left font-medium")}>Total</th>
              <td className={cn(line, "bg-muted")} colSpan={p.dates.length} />
              {totals.map((c) => <td key={c.key} className={cn(line, "bg-muted px-1.5 text-sm font-semibold")}>{roundDutyDays(p.rows.reduce((n, r) => n + r[c.key], 0))}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="px-3 py-2 text-center text-xs text-muted-foreground">{t("attPreviewHelp")}</p>
    </div>,
    document.body,
  );
}
