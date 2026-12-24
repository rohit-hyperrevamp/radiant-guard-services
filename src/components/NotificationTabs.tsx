import { useRef, type ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Building2,
  CalendarCheck,
  CheckCheck,
  FileSignature,
  Inbox,
  MapPinned,
  Package,
  ReceiptIndianRupee,
  ShieldAlert,
  UserRound,
  WalletCards,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";
import type { Notification } from "@/lib/notifications";

/* Shared pieces for the notification bell panel and the Notification Center page:
   a "New / Done" segmented control with a sliding thumb, swipeable panes, and one row style. */

export type NotificationTab = "new" | "done";

export function notificationVisual(type: string) {
  const value = type.toLowerCase();
  if (value.startsWith("attendance")) return { Icon: CalendarCheck, tone: "bg-chart-2/15 text-chart-2" };
  if (value.startsWith("payroll")) return { Icon: WalletCards, tone: "bg-chart-4/15 text-chart-4" };
  if (value.startsWith("invoice")) return { Icon: ReceiptIndianRupee, tone: "bg-chart-3/15 text-chart-3" };
  if (value.startsWith("employee") || value.startsWith("candidate") || value.startsWith("rehire")) {
    return { Icon: UserRound, tone: "bg-chart-1/15 text-chart-1" };
  }
  if (value.startsWith("contract") || value.startsWith("approval:contract") || value.startsWith("revised_rates")) return { Icon: FileSignature, tone: "bg-chart-5/15 text-chart-5" };
  if (value.startsWith("inventory")) return { Icon: Package, tone: "bg-chart-3/15 text-chart-3" };
  if (value.startsWith("client") || value.startsWith("organization") || value.startsWith("unit")) {
    return { Icon: Building2, tone: "bg-chart-1/15 text-chart-1" };
  }
  if (value.startsWith("field")) return { Icon: MapPinned, tone: "bg-chart-2/15 text-chart-2" };
  if (value.includes("alert") || value.includes("warning") || value.includes("expiry")) {
    return { Icon: ShieldAlert, tone: "bg-destructive/10 text-destructive" };
  }
  return { Icon: BellRing, tone: "bg-accent/12 text-accent" };
}

/** New = unread, or still waiting for a decision (an opened approval stays on top until decided); Done = read. */
export function splitNotifications(items: Notification[]) {
  const fresh: Notification[] = [];
  const done: Notification[] = [];
  for (const n of items) (n.readAt && !n.important ? done : fresh).push(n);
  return { fresh, done };
}

/** Mark read in the cache at once so the row moves from New to Done before the refetch lands. */
export function markReadInCache(qc: QueryClient, key: readonly unknown[], ids: string[] | "all") {
  const now = new Date().toISOString();
  qc.setQueryData<Notification[]>(key, (old) =>
    old?.map((n) => (!n.readAt && (ids === "all" || ids.includes(n.id)) ? { ...n, readAt: now } : n)),
  );
}

export function NotificationSegmented({
  value,
  onChange,
  newCount,
  doneCount,
  newLabel,
  className,
}: {
  value: NotificationTab;
  onChange: (tab: NotificationTab) => void;
  newCount: number;
  doneCount: number;
  /** Optional display text for the New count (e.g. "20+"). */
  newLabel?: string;
  className?: string;
}) {
  const tabs: { key: NotificationTab; label: string; count: string }[] = [
    { key: "new", label: "New", count: newLabel ?? newCount.toLocaleString("en-IN") },
    { key: "done", label: "Done", count: doneCount.toLocaleString("en-IN") },
  ];
  return (
    <div
      role="tablist"
      aria-label="Notification status"
      className={cn("notif-segmented relative grid grid-cols-2 rounded-full bg-secondary p-1", className)}
    >
      <span
        aria-hidden="true"
        className="notif-segmented-thumb pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-card shadow-sm ring-1 ring-border/60 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        style={{ transform: value === "done" ? "translateX(100%)" : "translateX(0)" }}
      />
      {tabs.map((t) => {
        const on = value === t.key;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            data-no-pill
            onClick={() => onChange(t.key)}
            className={cn(
              "relative z-[1] inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors [-webkit-tap-highlight-color:transparent]",
              on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            <span
              className={cn(
                "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] tabular-nums transition-colors",
                on
                  ? t.key === "new" && newCount > 0
                    ? "bg-accent text-accent-foreground"
                    : "bg-secondary text-foreground"
                  : "bg-transparent text-muted-foreground",
              )}
            >
              {t.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Two side-by-side panes that slide with the tab; a horizontal swipe switches tabs on touch. */
export function NotificationPanes({
  value,
  onChange,
  newPane,
  donePane,
  className,
  paneClassName,
}: {
  value: NotificationTab;
  onChange: (tab: NotificationTab) => void;
  newPane: ReactNode;
  donePane: ReactNode;
  className?: string;
  /** Applied to each pane, e.g. a max height with its own scroll. */
  paneClassName?: string;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      className={cn("overflow-hidden", className)}
      onTouchStart={(e) => {
        const t = e.touches[0];
        start.current = t ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchEnd={(e) => {
        const s = start.current;
        start.current = null;
        const t = e.changedTouches[0];
        if (!s || !t) return;
        const dx = t.clientX - s.x;
        const dy = t.clientY - s.y;
        if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        if (dx < 0 && value === "new") onChange("done");
        if (dx > 0 && value === "done") onChange("new");
      }}
    >
      <div
        className="flex w-[200%] items-start transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        style={{ transform: value === "done" ? "translateX(-50%)" : "translateX(0)" }}
      >
        <div className={cn("w-1/2 min-w-0", paneClassName)} aria-hidden={value !== "new"} inert={value !== "new" ? true : undefined}>
          {newPane}
        </div>
        <div className={cn("w-1/2 min-w-0", paneClassName)} aria-hidden={value !== "done"} inert={value !== "done" ? true : undefined}>
          {donePane}
        </div>
      </div>
    </div>
  );
}

export function NotificationEmpty({ tab }: { tab: NotificationTab }) {
  const isNew = tab === "new";
  const Icon = isNew ? CheckCheck : Inbox;
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-secondary text-muted-foreground">
        <Icon className="h-6 w-6" />
      </div>
      <div className="text-sm font-semibold text-foreground">
        {isNew ? "You’re all caught up" : "Nothing done yet"}
      </div>
      <div className="mt-0.5 max-w-[16rem] text-xs text-muted-foreground">
        {isNew ? "New alerts and things waiting on you appear here." : "Notifications you open or mark read move here."}
      </div>
    </div>
  );
}

/** Rows of a list with the important ones under their own heading on top. */
export function NotificationRows({
  rows,
  onOpen,
  actionsFor,
  maxImportant = 6,
  className,
}: {
  rows: Notification[];
  onOpen: (n: Notification) => void;
  actionsFor?: (n: Notification) => ReactNode;
  maxImportant?: number;
  className?: string;
}) {
  const important = rows.filter((n) => n.important);
  const rest = rows.filter((n) => !n.important);
  const list = (items: Notification[]) => (
    <ul className="space-y-1">
      {items.map((n) => <NotificationRow key={n.id} n={n} onOpen={onOpen} actions={actionsFor?.(n)} />)}
    </ul>
  );
  if (important.length === 0) return <div className={className}>{list(rest)}</div>;
  const more = important.length - maxImportant;
  return (
    <div className={className}>
      <NotificationHeading label="Important" count={important.length} important />
      {list(important.slice(0, maxImportant))}
      {more > 0 && <div className="px-3 pt-1 text-[11px] text-muted-foreground">+{more} more under All notifications</div>}
      {rest.length > 0 && <NotificationHeading label="Latest" className="mt-2" />}
      {list(rest)}
    </div>
  );
}

export function NotificationHeading({ label, count, important, action, className }: {
  label: string; count?: number; important?: boolean; action?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2 px-3 pb-1 pt-1.5", className)}>
      <span className={cn("text-xs font-semibold", important ? "text-destructive" : "text-foreground")}>{label}</span>
      {count != null && count > 0 && (
        <span className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] tabular-nums",
          important ? "bg-destructive/10 text-destructive" : "bg-secondary text-muted-foreground")}>
          {count.toLocaleString("en-IN")}
        </span>
      )}
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}

/** One clean row: icon, title, one-line text, time. `actions` sits at the right edge (outside the open button). */
export function NotificationRow({
  n,
  onOpen,
  actions,
  className,
}: {
  n: Notification;
  onOpen: (n: Notification) => void;
  actions?: ReactNode;
  className?: string;
}) {
  const { Icon, tone } = notificationVisual(n.type);
  const unread = !n.readAt;
  return (
    <li
      data-panel="true"
      className={cn(
        "group flex items-center gap-1 rounded-[var(--r-inner)] transition-colors hover:bg-secondary/60",
        unread && "bg-accent/[0.06]",
        n.important && "bg-destructive/[0.06]",
        className,
      )}
    >
      <button
        type="button"
        data-panel="true"
        data-no-pill
        onClick={() => onOpen(n)}
        aria-label={`Open: ${n.title}`}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-[var(--r-inner)] px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring [-webkit-tap-highlight-color:transparent]"
      >
        <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", tone)}>
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span
              className={cn(
                "min-w-0 truncate text-[13.5px] leading-snug text-foreground",
                unread ? "font-semibold" : "font-medium",
              )}
            >
              {n.title}
            </span>
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
            </span>
          </span>
          {n.message ? (
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{n.message}</span>
          ) : null}
        </span>
        {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
      </button>
      {actions ? (
        <div className="shrink-0 pr-1.5" data-col="actions">
          {actions}
        </div>
      ) : null}
    </li>
  );
}
