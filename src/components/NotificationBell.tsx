import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { Bell, CheckCheck, Volume2, VolumeX, X } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  listMyNotifications,
  markAllRead,
  NOTIFICATIONS_LIMIT,
  NOTIFICATIONS_POLL_MS,
  markNotificationRead,
  type Notification,
} from "@/lib/notifications";
import {
  isNotificationSoundMuted,
  playNotificationChime,
  setNotificationSoundMuted,
} from "@/lib/notification-sound";
import { shouldRedirect } from "@/lib/notification-routing";
import { filterNotificationsByAccess } from "@/lib/notification-access";
import { useCurrentPermissions } from "@/lib/rbac";
import { NotificationDetailDialog } from "@/components/NotificationDetailDialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { isNativePlatform } from "@/lib/native";
import {
  markReadInCache,
  NotificationEmpty,
  NotificationPanes,
  NotificationRows,
  NotificationSegmented,
  splitNotifications,
  type NotificationTab,
} from "@/components/NotificationTabs";

const NQK = ["notifications", "mine"] as const;

export function NotificationBell({ triggerClassName }: { triggerClassName?: string } = {}) {
  const qc = useQueryClient();
  const router = useRouter();
  const isMobile = useIsMobile();
  const [nativeShell, setNativeShell] = useState(false);
  const [drawerMode, setDrawerMode] = useState(false);
  const mobileSheet = isMobile || nativeShell || drawerMode;
  const { can } = useCurrentPermissions();
  const { data: raw = [] } = useQuery({
    queryKey: NQK,
    queryFn: listMyNotifications,
    // Latest 20, polled once a minute (was every 10 s, 100 rows, plus an
    // auth-server round-trip per poll).
    staleTime: NOTIFICATIONS_POLL_MS,
    refetchInterval: NOTIFICATIONS_POLL_MS,
    refetchIntervalInBackground: false,
  });
  // Only notifications for modules this role can access (RBAC-driven).
  const items = filterNotificationsByAccess(raw, can);
  const unread = items.filter((n) => !n.readAt).length;
  // Only the latest NOTIFICATIONS_LIMIT rows are loaded: a full page of unread
  // means there may be more, so say "20+" rather than a false exact count.
  const unreadLabel = unread >= NOTIFICATIONS_LIMIT ? `${unread}+` : String(unread);

  // Track seen notification IDs so we only chime on genuinely new arrivals.
  const seenRef = useRef<Set<string> | null>(null);
  const [muted, setMuted] = useState<boolean>(() => isNotificationSoundMuted());
  const [detail, setDetail] = useState<Notification | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  // Desktop popover: closes once a notice is opened, like the phone drawer.
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [tab, setTab] = useState<NotificationTab>("new");

  useEffect(() => {
    const sync = () => {
      const isNative = isNativePlatform();
      setNativeShell(isNative);
      setDrawerMode(isNative || window.innerWidth < 1024);
    };
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMobileOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  useEffect(() => {
    if (!items || items.length === 0) return;
    const currentIds = items.map((n) => n.id);
    if (seenRef.current === null) {
      seenRef.current = new Set(currentIds);
      return;
    }
    const seen = seenRef.current;
    const newUnread = items.filter((n) => !n.readAt && !seen.has(n.id));
    for (const id of currentIds) seen.add(id);
    if (newUnread.length > 0) {
      playNotificationChime();
    }
  }, [items]);

  const openLink = (target: string) => {
    if (!target) return;
    setMobileOpen(false);
    setPopoverOpen(false);
    if (target.startsWith("/")) router.history.push(target);
    else if (typeof window !== "undefined") window.location.href = target;
  };

  const handleOpenNotification = (n: Notification) => {
    // Opening comes first: with weak internet the notice still opens, marking it read may follow later.
    if (!n.readAt) void markNotificationRead(n.id).catch(() => {}).then(() => qc.invalidateQueries({ queryKey: NQK }));
    if (shouldRedirect(n.type) && n.link && n.link.trim()) {
      openLink(n.link);
    } else {
      setMobileOpen(false);
      setPopoverOpen(false);
      setDetail(n);
    }
  };

  const trigger = (
    <button
      type="button"
      aria-label="Notifications"
      data-no-tip
      onClick={(event) => {
        const shouldOpenDrawer =
          mobileSheet ||
          (typeof window !== "undefined" && window.innerWidth < 1024) ||
          isNativePlatform();
        if (!shouldOpenDrawer) return;
        event.preventDefault();
        event.stopPropagation();
        setMobileOpen(true);
      }}
      className={triggerClassName ?? "relative inline-flex h-10 w-10 shrink-0 aspect-square items-center justify-center rounded-full border border-border bg-card text-foreground outline-none transition-colors focus-visible:outline-none hover:border-accent hover:text-accent"}
      style={{ borderRadius: "9999px", flex: "0 0 40px" }}
    >
      {/* The number sits on the bell itself, whatever the size of the button around it. */}
      <span className="relative inline-grid place-items-center">
      <Bell className="h-4 w-4" />
      {unread > 0 && (
        <span className="absolute -right-2 -top-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
          {unread > 9 ? "9+" : unread}
        </span>
      )}
      </span>
    </button>
  );

  const { fresh, done } = splitNotifications(items);
  const openAndMark = (n: Notification) => {
    if (!n.readAt) markReadInCache(qc, NQK, [n.id]);
    void handleOpenNotification(n);
  };
  const paneList = (rows: Notification[], which: NotificationTab) =>
    rows.length === 0 ? (
      <NotificationEmpty tab={which} />
    ) : (
      <NotificationRows rows={rows} onOpen={openAndMark} className="px-2 py-2" />
    );

  const notificationList = (
    <>
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-2 sm:pt-3.5">
        <div className="min-w-0">
          <div className="text-[17px] font-semibold leading-tight text-foreground">Notifications</div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {unread > 0 ? `${unreadLabel} new update${unread === 1 ? "" : "s"}` : "You’re all caught up"}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-no-pill
            onClick={() => {
              const next = !muted;
              setNotificationSoundMuted(next);
              setMuted(next);
              if (!next) playNotificationChime();
            }}
            aria-label={muted ? "Unmute notification sound" : "Mute notification sound"}
            title={muted ? "Sound off" : "Sound on"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-muted-foreground hover:text-foreground [-webkit-tap-highlight-color:transparent]"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            data-no-pill
            disabled={unread === 0}
            onClick={async () => {
              markReadInCache(qc, NQK, "all");
              await markAllRead();
              qc.invalidateQueries({ queryKey: NQK });
            }}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-accent/10 px-2.5 text-[11px] font-medium text-accent hover:bg-accent/15 disabled:opacity-40 [-webkit-tap-highlight-color:transparent]"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Mark all read
          </button>
        </div>
      </div>
      <div className="px-3 pb-2">
        <NotificationSegmented
          value={tab}
          onChange={setTab}
          newCount={fresh.length}
          newLabel={unreadLabel}
          doneCount={done.length}
        />
      </div>
      <NotificationPanes
        value={tab}
        onChange={setTab}
        className="border-t border-border/60"
        paneClassName="max-h-[min(58dvh,26rem)] overflow-y-auto overscroll-contain"
        newPane={paneList(fresh, "new")}
        donePane={paneList(done, "done")}
      />
      <div className="border-t border-border/60 px-3 pb-2 pt-2">
        <Button asChild variant="secondary" size="sm" className="h-10 w-full justify-center rounded-[var(--r-inner)] text-xs font-medium" onClick={() => { setMobileOpen(false); setPopoverOpen(false); }}>
          <Link to="/admin/notifications">View all notifications</Link>
        </Button>
      </div>
    </>
  );

  const notificationDrawer =
    mobileOpen && typeof document !== "undefined"
      ? createPortal(
          <div className="fixed inset-0 z-[120]" role="dialog" data-state="open" aria-modal="true" aria-label="Notifications">
            <button
              type="button"
              aria-label="Close notifications"
              data-no-tip
              data-no-pill
              className="modal-scrim absolute inset-0 animate-in fade-in-0 duration-200"
              onClick={() => setMobileOpen(false)}
            />
            <div className="absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col overflow-hidden rounded-t-[var(--r-outer)] border-t border-border/60 bg-card text-foreground pb-[var(--safe-bottom)] shadow-2xl animate-in slide-in-from-bottom duration-300 ease-out">
               <div className="flex items-center justify-between px-3 pb-1 pt-2.5">
                <div className="w-8" aria-hidden="true" />
                <span className="h-1 w-10 rounded-full bg-muted-foreground/30" />
                <button
                  type="button"
                  aria-label="Close notifications"
                  data-no-tip
                  onClick={() => setMobileOpen(false)}
                  className="grid h-8 w-8 place-items-center rounded-full bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground [-webkit-tap-highlight-color:transparent]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {notificationList}
            </div>
          </div>,
          document.body,
        )
      : null;

  if (mobileSheet) {
    return (
      <>
        {trigger}
        {notificationDrawer}
        <NotificationDetailDialog
          notification={detail}
          open={detail !== null}
          onOpenChange={(o) => { if (!o) setDetail(null); }}
          onOpenLink={openLink}
        />
      </>
    );
  }

  return (
    <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
      <PopoverTrigger asChild>
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={12}
        collisionPadding={12}
        avoidCollisions
        className={cn(
          "p-0 shadow-2xl",
          // Desktop / tablet: compact popover next to the sidebar
          "w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-[var(--r-card)]",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0",
        )}
      >
        {notificationList}
      </PopoverContent>
      <NotificationDetailDialog
        notification={detail}
        open={detail !== null}
        onOpenChange={(o) => { if (!o) setDetail(null); }}
        onOpenLink={openLink}
      />
      {notificationDrawer}
    </Popover>
  );
}

