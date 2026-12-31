import { useState, type ReactNode } from "react";
import { MoreHorizontal, Search, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { useMobileActions } from "@/components/mobile/MobileActions";
import { MobileSheet } from "@/components/mobile/MobileSheet";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * The register layout of the Attendance charter, shared by every list page:
 * one rounded card holding title + summary, status tabs, filters, search + count,
 * then the list. Pages keep their own data and table; this only frames them.
 */
export function RegisterCard({
  title,
  subtitle,
  actions,
  tabs,
  filters,
  search,
  count,
  children,
  className,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** Export / Add buttons, top-right. */
  actions?: ReactNode;
  tabs?: ReactNode;
  filters?: ReactNode;
  search?: ReactNode;
  /** "1,943 clients" — right of the search. */
  count?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const mobile = useMobileApp();
  const { toggle, tray } = useMobileActions(actions, { enabled: mobile, priority: 1 });
  const [filtersOpen, setFiltersOpen] = useState(false);

  if (mobile) {
    // Phone: search bar, title + count, chips (Filters + tabs), list.
    return (
      <section data-m3-register className={cn("min-w-0", className)}>
        {search && <div data-m3-search>{search}</div>}
        {(title || count != null || toggle) && (
          <div data-m3-register-head className="flex min-h-12 items-center gap-2 pt-2">
            <div className="min-w-0 flex-1">
              {title && <h2 className="truncate text-[16px] font-medium leading-tight text-foreground">{title}</h2>}
              {count != null ? (
                <p className="mt-0.5 truncate text-[12px] tabular-nums text-muted-foreground">{count}</p>
              ) : (
                subtitle && <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{subtitle}</p>
              )}
            </div>
            {toggle}
          </div>
        )}
        {tray && <div data-m3-register-tray>{tray}</div>}
        {(filters || tabs) && (
          <div data-m3-chips className="scrollbar-hide mt-2 flex items-center gap-2 overflow-x-auto px-4 pb-1">
            {filters && (
              <button
                type="button"
                data-no-pill
                data-m3-chip
                onClick={() => setFiltersOpen(true)}
                aria-haspopup="dialog"
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full pl-3 pr-4 text-[14px] font-medium outline-none"
              >
                <SlidersHorizontal className="h-[18px] w-[18px]" />
                Filters
              </button>
            )}
            {tabs && <div className="min-w-0 shrink-0">{tabs}</div>}
          </div>
        )}
        {filters && (
          <MobileSheet
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            title="Filters"
            footer={
              <button
                type="button"
                data-no-pill
                onClick={() => setFiltersOpen(false)}
                className="mb-[max(12px,var(--safe-bottom))] h-12 w-full rounded-full bg-accent text-[15px] font-medium text-accent-foreground outline-none focus-visible:ring-4 focus-visible:ring-accent/30"
              >
                Show results
              </button>
            }
          >
            <div data-m3-filters>{filters}</div>
          </MobileSheet>
        )}
        <div className="register-list mt-3 min-w-0 overflow-x-auto">{children}</div>
      </section>
    );
  }

  return (
    <section className={cn("min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-6 short:p-5", className)}>
      {(title || subtitle || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="text-lg font-medium leading-tight text-foreground">{title}</h2>}
            {subtitle && <p className="mt-1 text-[13px] text-muted-foreground">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {tabs && <div className="mt-4 short:mt-3">{tabs}</div>}
      {filters && <div className="mt-4 short:mt-2.5">{filters}</div>}
      {(search || count != null) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 short:mt-2.5">
          {search}
          {count != null && <span className="ml-auto text-[13px] tabular-nums text-muted-foreground">{count}</span>}
        </div>
      )}
      <div className="register-list mt-4 min-w-0 short:mt-3 overflow-x-auto rounded-[var(--r-card)] border border-border bg-muted">{children}</div>
    </section>
  );
}

export type RegisterTab = { value: string; label: string; count?: number | null };

/** Pill tabs (All · Active · Inactive …) with counts, as on the Attendance charter. */
export function RegisterTabs({
  items,
  value,
  onChange,
  label,
}: {
  items: RegisterTab[];
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <div data-register-tabs className="scrollbar-hide -mx-1 flex shrink-0 gap-1.5 overflow-x-auto px-1" role="tablist" aria-label={label}>
      {items.map((t) => {
        const on = value === t.value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.value)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] transition-colors",
              on ? "bg-accent text-white" : "bg-secondary text-foreground hover:bg-secondary/70",
            )}
          >
            {t.label}
            {t.count != null && (
              <span className={cn("tabular-nums", on ? "text-white/80" : "text-muted-foreground")}>
                {t.count.toLocaleString("en-IN")}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Round search field used above every register. */
export function RegisterSearch({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <div data-register-search className={cn("relative w-full min-w-0 sm:w-80", className)}>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-10 rounded-full !pl-10"
      />
    </div>
  );
}

export function initialsOf(name: string | null | undefined): string {
  const words = (name ?? "").replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "•";
}

/** Initials circle + primary / secondary line — the first cell of a register row. */
export function RegisterNameCell({
  name,
  secondary,
  avatarText,
  avatar,
  keepName,
}: {
  name: ReactNode;
  /** Never shorten the name (a car number); only the second detail gives way. */
  keepName?: boolean;
  /** Optional picture (e.g. an employee photo) shown in place of the initials circle. */
  avatar?: ReactNode;
  secondary?: ReactNode;
  /** Text the initials come from (defaults to name when it is a string). */
  avatarText?: string | null;
}) {
  const source = avatarText ?? (typeof name === "string" ? name : "");
  return (
    <div data-name-cell className="flex min-w-0 items-center gap-3">
      {avatar ? (
        <span data-m3-lead className="contents">{avatar}</span>
      ) : (
        <span data-m3-lead className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-soft text-[11px] font-medium text-accent">
          {initialsOf(source)}
        </span>
      )}
      {/* Computers: one line, the ID / second detail muted beside the name. Phones: under it, so the full name shows. */}
      <div className="flex min-w-0 items-baseline gap-2 max-md:flex-col max-md:items-stretch max-md:gap-0">
        <span className={cn("text-sm font-medium text-foreground", keepName ? "shrink-0 whitespace-nowrap" : "min-w-0 truncate")} title={typeof name === "string" ? name : undefined}>{name}</span>
        {secondary && <span className="min-w-0 max-w-[12rem] shrink-[6] truncate text-[12px] text-muted-foreground max-md:max-w-none" title={typeof secondary === "string" ? secondary : undefined}>{secondary}</span>}
      </div>
    </div>
  );
}

export type RowAction = {
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  destructive?: boolean;
  hidden?: boolean;
  disabled?: boolean;
};

/**
 * One "⋯" menu for a row's secondary actions (edit, duplicate, delete …), so rows do not
 * carry a strip of coloured buttons. Keep the single most common action as a visible button.
 */
export function RowActionsMenu({ actions, label = "More actions" }: { actions: RowAction[]; label?: string }) {
  const shown = actions.filter((a) => !a.hidden);
  if (shown.length === 0) return null;
  const firstDestructive = shown.findIndex((a) => a.destructive);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" variant="ghost" data-no-pill aria-label={label} className="h-8 w-8 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {shown.map((a, i) => (
          <div key={a.label}>
            {i === firstDestructive && i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem
              disabled={a.disabled}
              onSelect={() => a.onClick()}
              className={cn(a.destructive && "text-destructive focus:text-destructive")}
            >
              {a.icon && <a.icon className="mr-2 h-4 w-4" />}
              {a.label}
            </DropdownMenuItem>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
