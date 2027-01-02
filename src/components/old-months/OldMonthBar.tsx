import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { OldMonth } from "@/lib/old-months";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const num = (n: unknown) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const money = (n: unknown) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const prettyDate = (iso: string) => `${iso.slice(8)} ${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${iso.slice(0, 4)}`;

/** Back, the same month and year selectors as the live sheet, and the three pages of the month. */
export function OldMonthBar({ page, client, year, monthIdx, months, onMonth, children }: {
  page: "attendance" | "payroll" | "invoice"; client: string; year: number; monthIdx: number; months: OldMonth[]; onMonth: (y: number, m: number) => void; children?: ReactNode;
}) {
  const { can, isSuperAdmin } = useCurrentPermissions();
  const now = new Date();
  // The months of this client, then every month of Radiant's own sheets up to today.
  const open = (y: number, m: number) => months.some((x) => x.y === y && x.m === m + 1) || (y === 2026 && m === 11) || (y > 2026 && (y < now.getFullYear() || (y === now.getFullYear() && m <= now.getMonth())));
  const years = [...new Set([...months.map((x) => x.y), 2026, ...Array.from({ length: now.getFullYear() - 2026 }, (_, i) => 2027 + i), year])].sort((a, b) => a - b);
  const toYear = (y: number) => {
    const list = MONTHS.map((_, i) => i).filter((i) => open(y, i));
    onMonth(y, list.includes(monthIdx) || !list.length ? monthIdx : list[list.length - 1]);
  };
  const cur = months.find((x) => x.y === year && x.m === monthIdx + 1);
  const pages = (["attendance", "payroll", "invoice"] as const).filter((p) => isSuperAdmin || can(p));
  return (
    <div className="mobile-glass-surface rounded-xl border border-border/60 bg-card/80 p-2.5 shadow-sm print:hidden sm:rounded-2xl sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to={`/admin/${page}` as "/admin/attendance"} className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-4 w-4" /> Back
        </Link>
        {pages.length > 1 && cur && (
          <nav aria-label="Pages of this month" className="inline-flex rounded-full bg-secondary p-1 text-[13px]">
            {pages.map((p) => (
              <Link key={p} to={`/admin/${p}/$unitId` as "/admin/attendance/$unitId"} params={{ unitId: client }} search={(p === "attendance" ? { year, month: monthIdx } : { start: cur.start, end: cur.end }) as never}
                aria-current={p === page ? "page" : undefined} className={cn("rounded-full px-3 py-1.5 font-medium capitalize", p === page ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}>{p}</Link>
            ))}
          </nav>
        )}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <Select value={String(monthIdx)} onValueChange={(v) => onMonth(year, Number(v))}>
            <SelectTrigger aria-label="Month" className="h-10 w-[128px] rounded-xl text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>{MONTHS.map((m, i) => (i === monthIdx || open(year, i) ? <SelectItem key={m} value={String(i)}>{m}</SelectItem> : null))}</SelectContent>
          </Select>
          <Select value={String(year)} onValueChange={(v) => toYear(Number(v))}>
            <SelectTrigger aria-label="Year" className="h-10 w-[92px] shrink-0 rounded-xl text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>{years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
          </Select>
          {children}
        </div>
      </div>
    </div>
  );
}
