import { ChevronDown, ChevronLeft, ScanLine, Send, Table2 } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { useDutyLanguage } from "@/lib/duty-language";
import { dateRangeLabel } from "@/lib/date-range-label";

const DM = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const short = (d: string) => DM.format(new Date(`${d}T12:00:00`));
export const shortPeriod = (start: string, end: string) => `${short(start)} – ${short(end)} ${end.slice(0, 4)}`;

export type SheetPeriod = { start: string; end: string; year: number; monthIdx: number; note?: string };

/** Top of the attendance sheet on a phone: which site, which period, and the three things done to a whole sheet. */
export function PhoneSheetHead(p: {
  site: string;
  sub: string;
  own: boolean;
  periods: SheetPeriod[];
  start: string;
  end: string;
  onPeriod: (p: SheetPeriod) => void;
  /** Set when today is outside this period. */
  onToday?: () => void;
  scan?: { onClick: () => void; disabled?: boolean };
  onPreview: () => void;
  submit?: { onClick: () => void; busy: boolean; ready: boolean };
}) {
  const { t } = useDutyLanguage();
  const value = `${p.start}|${p.end}`;
  const options = p.periods.some((x) => `${x.start}|${x.end}` === value) ? p.periods : [{ start: p.start, end: p.end, year: 0, monthIdx: 0 }, ...p.periods];
  const tile = "flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-1 text-center text-sm font-medium leading-tight transition-transform active:scale-[0.98] disabled:opacity-50";
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-3 shadow-sm print:hidden" data-phone-sheet-head>
      <div className="flex items-start gap-1">
        <Link to="/admin/attendance" search={(p.own ? { own: true } : {}) as never} aria-label={t("back")} className="-ml-1.5 grid h-10 w-9 shrink-0 place-items-center rounded-full text-muted-foreground">
          <ChevronLeft className="h-5 w-5" />
        </Link>
        <div className="min-w-0 flex-1 pt-0.5">
          <h1 className="line-clamp-2 text-lg font-semibold leading-snug">{p.site}</h1>
          {p.sub ? <div className="truncate text-xs text-muted-foreground">{p.sub}</div> : null}
        </div>
      </div>
      <label className="relative mt-2 block">
        <span className="sr-only">Period</span>
        <select value={value} onChange={(e) => { const next = options.find((x) => `${x.start}|${x.end}` === e.target.value); if (next?.year) p.onPeriod(next); }}
          className="h-11 w-full appearance-none truncate rounded-full border border-border bg-background pl-4 pr-10 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring" title={dateRangeLabel(p.start, p.end)}>
          {options.map((x) => <option key={`${x.start}|${x.end}`} value={`${x.start}|${x.end}`}>{shortPeriod(x.start, x.end)}{x.note ? ` · ${x.note}` : ""}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      </label>
      {p.onToday ? (
        <div className="mt-2 flex items-center justify-between gap-2 pl-1 text-sm text-muted-foreground">
          <span className="min-w-0">{t("attOldPeriod")}</span>
          <button type="button" data-no-pill onClick={p.onToday} className="min-h-11 shrink-0 rounded-full px-3 text-sm font-semibold text-accent">{t("attGoToday")}</button>
        </div>
      ) : null}
      <div className={cn("mt-2 grid gap-2", p.scan && p.submit ? "grid-cols-3" : p.scan || p.submit ? "grid-cols-2" : "grid-cols-1")}>
        {p.scan ? <button type="button" data-no-pill disabled={p.scan.disabled} onClick={p.scan.onClick} className={cn(tile, "bg-secondary")}><ScanLine className="h-5 w-5 text-accent" />{t("attScan")}</button> : null}
        <button type="button" data-no-pill onClick={p.onPreview} className={cn(tile, "bg-secondary")}><Table2 className="h-5 w-5 text-accent" />{t("attPreview")}</button>
        {p.submit ? <button type="button" data-no-pill disabled={p.submit.busy} onClick={p.submit.onClick} className={cn(tile, p.submit.ready ? "bg-accent text-accent-foreground" : "bg-secondary")}><Send className={cn("h-5 w-5", !p.submit.ready && "text-accent")} />{t("attSubmit")}</button> : null}
      </div>
    </div>
  );
}
