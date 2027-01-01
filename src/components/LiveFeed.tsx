import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { Bell, Cake, CheckCheck, RotateCw, Sparkles } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { pollMs } from "@/lib/device-perf";
import { cn } from "@/lib/utils";
import { listMyNotifications, markAllRead, markNotificationRead, NOTIFICATIONS_POLL_MS, type Notification } from "@/lib/notifications";
import { shouldRedirect } from "@/lib/notification-routing";
import { NotificationDetailDialog } from "@/components/NotificationDetailDialog";
import { useMediaQuery } from "@/components/DashboardLazy";
import { PhoneFold } from "@/components/mobile/PhoneFold";
import { useDutyLanguage } from "@/lib/duty-language";

const NQK = ["notifications", "mine"] as const;

/**
 * Right-rail "Live Feed" panel used on every dashboard.
 * The first (latest) item is rendered as a featured card — bigger, richer,
 * more scannable — while the rest collapse into a compact scroll list so the
 * panel stays lightweight and every card in the rail feels equally polished.
 */
export function LiveFeed({ className }: { className?: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [detail, setDetail] = useState<Notification | null>(null);
  const { data: items = [], isFetching, refetch } = useQuery({
    queryKey: NQK,
    queryFn: listMyNotifications,
    // Same key as the bell: one shared poll, no faster than once a minute.
    staleTime: NOTIFICATIONS_POLL_MS,
    refetchInterval: () => pollMs(NOTIFICATIONS_POLL_MS),
  });
  const unread = items.filter((n) => !n.readAt).length;
  const featured = items[0];
  const rest = items.slice(1, 10);

  const openLink = (target: string) => {
    if (!target) return;
    if (target.startsWith("/")) router.history.push(target);
    else if (typeof window !== "undefined") window.location.href = target;
  };

  const handleOpen = (n: (typeof items)[number]) => {
    if (!n.readAt) void markNotificationRead(n.id).catch(() => {}).then(() => qc.invalidateQueries({ queryKey: NQK }));
    if (shouldRedirect(n.type) && n.link && n.link.trim()) {
      openLink(n.link);
    } else {
      setDetail(n);
    }
  };


  return (
    <>
    <aside

      className={cn(
        "flex h-fit max-h-[520px] flex-col overflow-hidden rounded-[var(--r-card)] bg-card",
        className,
      )}
    >
      <div className="flex items-center justify-between px-5 pb-2 pt-5">
        <div className="min-w-0 flex items-center gap-2">
          <span className="hidden">
            <Bell className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="hidden">
              Live feed
            </div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <h3 className="text-lg font-normal leading-tight text-foreground">Activity</h3>
              {unread > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold text-destructive-foreground">
                  {unread > 9 ? "9+" : unread}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => refetch()}
            aria-label="Refresh"
            className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground ring-1 ring-border transition hover:text-foreground"
          >
            <RotateCw className={cn("h-3 w-3", isFetching && "animate-spin")} />
          </button>
          <button
            type="button"
            disabled={unread === 0}
            onClick={async () => {
              await markAllRead();
              qc.invalidateQueries({ queryKey: NQK });
            }}
            aria-label="Mark all read"
            className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground ring-1 ring-border transition hover:text-foreground disabled:opacity-40"
          >
            <CheckCheck className="h-3 w-3" />
          </button>
        </div>
      </div>

      {!featured ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
          <div className="grid h-10 w-10 place-items-center rounded-2xl bg-accent/10 text-accent">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="text-[13px] font-semibold text-foreground">You're all caught up</div>
          <div className="text-[11px] text-muted-foreground">
            New updates will appear here.
          </div>
        </div>
      ) : (
        <>
          {/* Featured latest notification — larger, richer */}
          <button
            type="button"
            data-panel="true"
            data-no-pill
            onClick={() => handleOpen(featured)}
            className={cn(
              "group relative mx-3 mb-1 mt-1 flex shrink-0 items-start gap-3 rounded-2xl bg-secondary p-3 text-left text-foreground transition-colors hover:bg-secondary/70",
            )}
          >
            <span
              className={cn(
                "grid h-10 w-10 shrink-0 place-items-center rounded-full",
                !featured.readAt ? "bg-ink text-ink-foreground" : "bg-card text-muted-foreground",
              )}
            >
              <Bell className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <div className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-medium",
                  !featured.readAt ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground",
                )}>
                  {featured.important ? "Important" : featured.readAt ? "Latest" : "New"}
                </div>
                <div className={cn(
                  "shrink-0 text-[11px] text-muted-foreground",
                )}>
                  {formatDistanceToNow(new Date(featured.createdAt), { addSuffix: true })}
                </div>
              </div>
              <div className={cn(
                "mt-1.5 line-clamp-2 text-[14px] font-medium leading-snug text-foreground",
              )}>
                {featured.title}
              </div>
              {featured.message && (
                <div className={cn(
                  "mt-1 line-clamp-2 text-[12px] leading-snug text-muted-foreground",
                )}>
                  {featured.message}
                </div>
              )}
            </div>
          </button>

          {/* Compact remainder */}
          {rest.length > 0 && (
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
              <div className="px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground/75">
                Earlier
              </div>
              <ol className="divide-y divide-border">
                {rest.map((n) => {
                  const time = formatDistanceToNow(new Date(n.createdAt), { addSuffix: true });
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        data-panel="true"
            data-no-pill
                        onClick={() => handleOpen(n)}
                        className={cn(
                          "group flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-secondary",
                        )}
                      >
                        <span
                          className={cn(
                            "grid h-9 w-9 shrink-0 place-items-center rounded-full",
                            !n.readAt ? "bg-brand-soft text-accent" : "bg-secondary text-muted-foreground",
                          )}
                        >
                          <Bell className="h-3 w-3" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium leading-tight text-foreground">
                            {n.title}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                            {time}
                          </div>
                        </div>
                        {!n.readAt && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </>
      )}

      <div className="px-5 pb-5 pt-2">
        <Link
          to="/admin/notifications"
          className="flex h-10 w-full items-center justify-center rounded-full bg-secondary text-[13px] font-medium text-foreground transition hover:bg-secondary/70"
        >
          Open notification center
        </Link>
      </div>
    </aside>
    <NotificationDetailDialog
      notification={detail}
      open={detail !== null}
      onOpenChange={(o) => { if (!o) setDetail(null); }}
      onOpenLink={openLink}
    />
    </>
  );
}


/**
 * Dashboard shell — main content + sticky right rail (Live Feed + extras).
 * Any node passed as `fullWidthBelow` renders after the 2-col grid at the
 * page's full width — use it for wide tables that should not be squeezed
 * into the main column.
 */
export function DashboardShell({
  children,
  rightExtras,
  fullWidthBelow,
  fixedRightRail = false,
}: {
  children: React.ReactNode;
  rightExtras?: React.ReactNode;
  fullWidthBelow?: React.ReactNode;
  fixedRightRail?: boolean;
}) {
  // Render the rail once — desktop column OR stacked mobile copy. Mounting
  // both (one hidden by CSS) ran every rail card's queries and realtime
  // subscriptions twice.
  // The rail sits beside the content only on wide screens (≥1280px). Between
  // 768 and 1279px it moves under the tiles as a two-column row, so the tile
  // grid is never squeezed by a 320px rail plus the sidebar; phones keep the
  // feed above the tiles.
  const desktop = useMediaQuery("(min-width: 1280px)");
  const tablet = useMediaQuery("(min-width: 768px)");
  const { t } = useDutyLanguage();
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          {children}
        </div>
        {desktop && <div className="hidden xl:block">
          <div className={cn(
            "flex flex-col gap-3 overflow-y-auto pr-1",
            fixedRightRail
              ? "fixed bottom-[84px] right-6 top-[92px] z-10 w-80 overscroll-contain"
              : "sticky top-6 h-fit max-h-[calc(100vh-3rem)]",
          )}>
            <LiveFeed />
            {rightExtras}
          </div>
        </div>}
        {desktop === false && tablet && (
          <div className="grid items-start gap-4 md:grid-cols-2">
            <LiveFeed />
            {rightExtras && <div className="flex min-w-0 flex-col gap-4">{rightExtras}</div>}
          </div>
        )}
        {/* Phones: the page's own content first; activity (also on the bell) and side cards follow. */}
        {desktop === false && tablet === false && <div className="space-y-3">
          <PhoneFold id="activity" title={t("latestUpdates")} hint={t("latestUpdatesHint")} icon={Bell}><LiveFeed className="max-h-[320px]" /></PhoneFold>
          {rightExtras && <PhoneFold id="people" title={t("people")} hint={t("peopleHint")} icon={Cake}>{rightExtras}</PhoneFold>}
        </div>}
      </div>
      {fullWidthBelow && <div className="space-y-4">{fullWidthBelow}</div>}
    </div>
  );
}
