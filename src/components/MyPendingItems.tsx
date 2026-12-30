import { useMemo, useState } from "react";
import { CardInfo } from "@/components/WhyHint";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Banknote,
  Landmark,
  Laptop,
  Truck,
  Bell,
  CalendarClock,
  Car,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileUp,
  Inbox,
  ListTodo,
  MapPinCheck,
  PackageCheck,
  Route as RouteIcon,
  Target,
  UserPlus,
  Workflow,
  TrendingUp,
  Receipt,
  PencilLine,
  MessageSquareWarning,
  ReceiptText,
} from "lucide-react";
import { pollMs } from "@/lib/device-perf";
import { supabase } from "@/integrations/supabase/client";
import { useDutyLanguage } from "@/lib/duty-language";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { groupMyPending, lateText, MY_PENDING_QK, splitNotices, splitPendingLink, type MyPendingItem } from "@/lib/my-pending";
import { cn } from "@/lib/utils";
import { useKeptHeight } from "@/lib/kept-height";

const KIND_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  approval: Workflow,
  document_review: FileCheck2,
  interview: CalendarClock,
  presence: MapPinCheck,
  handover: PackageCheck,
  document: FileUp,
  task: ListTodo,
  sales: Target,
  transport: Car,
  travel: RouteIcon,
  expense: ReceiptText,
  hire_request: UserPlus,
  rate_revision: TrendingUp,
  arrears: Receipt,
  contract_edit: PencilLine,
  client_query: MessageSquareWarning,
  sheet_approve: ClipboardCheck,
  payroll_process: Banknote,
  bank_file: Landmark,
  delivery: Truck,
  asset: Laptop,
  notification: Bell,
};

const ROWS_PER_GROUP = 3;

/** Everything that waits on me — one RPC, refreshed on focus and at most once a minute (no realtime). */
export function useMyPendingItems(enabled = true) {
  const session = useHasSupabaseSession();
  return useQuery({
    queryKey: MY_PENDING_QK,
    enabled: enabled && session,
    staleTime: 30_000,
    refetchInterval: () => pollMs(60_000),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_pending_items" as never);
      if (error) throw error;
      return (data ?? []) as unknown as MyPendingItem[];
    },
  });
}

function when(i: MyPendingItem): { text: string; tone: string } | null {
  const now = Date.now();
  if (i.due_at) {
    const h = (new Date(i.due_at).getTime() - now) / 3_600_000;
    if (h < 0) return { text: lateText(-h / 24), tone: "text-destructive bg-destructive/10" };
    return { text: h < 24 ? `due in ${Math.max(1, Math.round(h))}h` : `due in ${Math.round(h / 24)}d`, tone: "text-amber-700 bg-amber-500/10 dark:text-amber-300" };
  }
  if (i.since) {
    const h = (now - new Date(i.since).getTime()) / 3_600_000;
    const text = h < 1 ? "new" : h < 24 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`;
    return { text, tone: h >= 72 ? "text-destructive bg-destructive/10" : h >= 24 ? "text-amber-700 bg-amber-500/10 dark:text-amber-300" : "text-muted-foreground bg-muted" };
  }
  return null;
}

/**
 * "My pending" — documents to send, approvals and reviews waiting on me, tasks not answered or due,
 * claims to review, hand-overs waiting for my code and unread notices, each linking to where it is
 * resolved. Same card on every role's dashboard; Access Control widget `dashboard::w_my_pending`
 * (no row = shown). What counts as "mine" is decided in the database (my_pending_items).
 */
export function MyPendingItems({ className, kinds }: { className?: string; /** Only these kinds of work (unread notices always stay). */ kinds?: readonly string[] }) {
  const { can, canWidget, isLoading: permsLoading } = useCurrentPermissions();
  const on = !permsLoading && canWidget("my_pending");
  const q = useMyPendingItems(on);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const { t } = useDutyLanguage();
  const { work: groups, unread } = useMemo(() => splitNotices(groupMyPending((q.data ?? []).filter((i) => !kinds || i.kind === "notification" || kinds.includes(i.kind)), can)), [q.data, can, kinds]);

  const kept = useKeptHeight("my-pending", 100);

  // Nothing on error (the source screens still show everything); while loading the card keeps its usual place.
  if (!on || q.error) return null;
  if (!q.data) return <section aria-label="My pending" aria-busy="true" style={{ height: kept.height }} className={cn("min-w-0 rounded-2xl border border-border/60 bg-card/80", className)} />;

  const total = groups.reduce((n, g) => n + g.total, 0);
  const urgent = groups.reduce((n, g) => n + g.high, 0);

  return (
    <section
      ref={kept.ref}
      aria-label="My pending"
      data-my-pending
      className={cn("min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card/80", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Inbox className="h-4 w-4 text-accent" />
          <span className="flex items-center">{t("myPending")}<CardInfo k="my_pending" /></span>
          {total > 0 && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{total}</span>
          )}
        </div>
        {urgent > 0 && (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">{t("urgent", { n: urgent })}</span>
        )}
      </div>
      {groups.length === 0 ? (
        <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> {t("nothingPending")}
        </p>
      ) : (
        <div className="divide-y divide-border/60">
          {groups.map((g) => {
            const Icon = KIND_ICON[g.kind] ?? ClipboardCheck;
            const expanded = !!open[g.kind];
            const shown = expanded ? g.items : g.items.slice(0, ROWS_PER_GROUP);
            return (
              <div key={g.kind} className="px-4 py-2.5">
                <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" />
                  <span className="truncate">{g.kind === "document" ? t("myDocuments") : g.label}</span>
                  <span className={cn("rounded-full px-1.5 py-px text-[11px] normal-case", g.high > 0 ? "bg-destructive/10 text-destructive" : "bg-muted")}>{g.total}</span>
                </div>
                <ul className="space-y-0.5">
                  {shown.map((i) => {
                    const { to, search } = splitPendingLink(i.link);
                    const chip = when(i);
                    return (
                      <li key={i.item_key}>
                        <Link
                          to={to as never}
                          search={search as never}
                          className="group flex min-w-0 items-center justify-between gap-3 rounded-lg px-1 py-1.5 hover:bg-muted/60 max-sm:min-h-11"
                        >
                          <span className="min-w-0">
                            <span className={cn("block truncate text-sm font-medium group-hover:text-accent", i.severity === "high" && "text-foreground")}>
                              {i.title}
                            </span>
                            {i.detail && <span className="block truncate text-xs text-muted-foreground">{i.detail}</span>}
                          </span>
                          {chip && (
                            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", chip.tone)}>{chip.text}</span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                {g.items.length > ROWS_PER_GROUP && (
                  <button
                    type="button"
                    className="mt-1 text-xs font-medium text-accent hover:underline"
                    onClick={() => setOpen((o) => ({ ...o, [g.kind]: !expanded }))}
                  >
                    {expanded ? "Show less" : `Show ${g.items.length - ROWS_PER_GROUP} more`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {unread > 0 && (
        <Link
          to="/admin/notifications"
          className="flex min-h-11 items-center justify-between gap-3 border-t border-border/60 px-4 py-2 text-xs text-muted-foreground hover:bg-muted/60"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Bell className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t(unread === 1 ? "unreadNotice" : "unreadNotices", { n: unread.toLocaleString("en-IN") })}</span>
          </span>
          <span className="shrink-0 font-medium text-accent">{t("open")}</span>
        </Link>
      )}
    </section>
  );
}
