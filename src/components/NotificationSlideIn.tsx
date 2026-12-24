// Slide-in notices (owner 15-Dec): every NEW notification also slides in at the top-right of the screen
// (top on phones) as a highlighted card, so nothing waits unseen behind the bell — once per notice per device,
// including ones that came while the app was closed (last 24 h). Mounted once in admin.tsx;
// it reads the same cached list as the bell (["notifications","mine"], polled every minute), so no extra
// requests. Click = open it exactly like the bell does (mark read → its page, e.g. the approval with the full
// overview); × or 12 seconds dismisses (hover pauses). Up to three at a time, newest on top.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Bell, ChevronRight, X } from "lucide-react";
import { listMyNotifications, markNotificationRead, NOTIFICATIONS_POLL_MS, type Notification } from "@/lib/notifications";
import { filterNotificationsByAccess } from "@/lib/notification-access";
import { shouldRedirect } from "@/lib/notification-routing";
import { useCurrentPermissions } from "@/lib/rbac";
import { NotificationDetailDialog } from "@/components/NotificationDetailDialog";
import { markReadInCache } from "@/components/NotificationTabs";
import { groupNotices } from "@/lib/notice-groups";

const NQK = ["notifications", "mine"] as const;
const SHOWN_KEY = "radiant.notifications.slid";
function loadShown(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}
function saveShown(ids: Set<string>) {
  try { localStorage.setItem(SHOWN_KEY, JSON.stringify([...ids].slice(-200))); } catch { /* storage full / private mode */ }
}
const SHOW_MS = 12_000;
const MAX = 3;

export function NotificationSlideIn() {
  const qc = useQueryClient();
  const router = useRouter();
  const { can } = useCurrentPermissions();
  const { data: raw = [] } = useQuery({
    queryKey: NQK, queryFn: listMyNotifications, staleTime: NOTIFICATIONS_POLL_MS,
    refetchInterval: NOTIFICATIONS_POLL_MS, refetchIntervalInBackground: false,
  });
  const items = filterNotificationsByAccess(raw, can);
  const seen = useRef<Set<string> | null>(null);
  const [cards, setCards] = useState<Notification[]>([]);
  const [detail, setDetail] = useState<Notification | null>(null);

  // Each unread notice slides in ONCE per device — also one that arrived while the app was closed (last 24 h);
  // the ids already shown are kept in localStorage so a reload never repeats them.
  useEffect(() => {
    if (items.length === 0) return;
    if (seen.current === null) seen.current = loadShown();
    const since = Date.now() - 24 * 3_600_000;
    const fresh = items.filter((n) => !n.readAt && !seen.current!.has(n.id) && new Date(n.createdAt).getTime() >= since);
    for (const n of items) seen.current.add(n.id);
    saveShown(seen.current);
    if (fresh.length) setCards((c) => groupNotices([...fresh, ...c]).slice(0, MAX).flatMap((g) => g.items));
  }, [items]);

  const groups = groupNotices(cards).slice(0, MAX);
  const dismissAll = (list: Notification[]) => { const ids = new Set(list.map((x) => x.id)); setCards((c) => c.filter((x) => !ids.has(x.id))); };
  const dismiss = (id: string) => setCards((c) => c.filter((x) => x.id !== id));
  const open = async (n: Notification) => {
    dismiss(n.id);
    markReadInCache(qc, NQK, [n.id]);
    await markNotificationRead(n.id);
    void qc.invalidateQueries({ queryKey: NQK });
    if (shouldRedirect(n.type) && n.link?.trim()) {
      if (n.link.startsWith("/")) router.history.push(n.link); else window.location.href = n.link;
    } else setDetail(n);
  };

  if (typeof document === "undefined") return null;
  return (
    <>
      {cards.length > 0 && createPortal(
        <div className="pointer-events-none fixed inset-x-3 top-3 z-[130] flex flex-col items-end gap-3 sm:inset-x-auto sm:right-5 sm:top-[92px] sm:w-[min(24rem,calc(100vw-2rem))]"
          aria-live="polite" data-notification-slide-ins>
          {groups.map((g) => (
            <SlideCard key={g.key} n={g.first} count={g.items.length}
              onOpen={() => { if (g.items.length > 1) { dismissAll(g.items); router.history.push("/admin/notifications"); } else void open(g.first); }}
              onClose={() => dismissAll(g.items)} />
          ))}
        </div>,
        document.body,
      )}
      <NotificationDetailDialog notification={detail} open={detail !== null} onOpenChange={(o) => { if (!o) setDetail(null); }}
        onOpenLink={(l) => { if (l.startsWith("/")) router.history.push(l); else window.location.href = l; }} />
    </>
  );
}

function SlideCard({ n, count, onOpen, onClose }: { n: Notification; count: number; onOpen: () => void; onClose: () => void }) {
  const [paused, setPaused] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (paused) return;
    const t = window.setTimeout(() => close.current(), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [paused]);
  const ago = timeAgo(n.createdAt);
  return (
    <div role="status" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      data-paused={paused ? "true" : "false"} style={{ ["--notice-ms" as string]: `${SHOW_MS}ms` }}
      className="notice-glass pointer-events-auto w-full overflow-hidden">
      <button type="button" onClick={onOpen} className="relative z-[1] flex w-full items-start gap-3.5 pb-5 pl-4 pr-11 pt-4 text-left">
        <span className="notice-glass__icon shrink-0"><Bell className="h-[18px] w-[18px]" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-accent">
            <span className="h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--accent)]" aria-hidden />
            {count > 1 ? `${count} new notifications` : "New notification"}{ago ? <span className="font-medium normal-case tracking-normal text-muted-foreground">· {ago}</span> : null}
          </span>
          <span className="mt-1 block text-[15px] font-semibold leading-snug">{n.title || "Notification"}</span>
          {n.message ? <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-muted-foreground">{n.message}</span> : null}
          <span className="notice-glass__open mt-2.5">{count > 1 ? `See all ${count}` : "Open"} <ChevronRight className="h-3.5 w-3.5" /></span>
        </span>
      </button>
      <button type="button" aria-label="Dismiss" onClick={onClose}
        className="absolute right-2.5 top-2.5 z-[2] grid h-7 w-7 place-items-center rounded-full bg-foreground/5 text-muted-foreground backdrop-blur hover:bg-foreground/10 hover:text-foreground">
        <X className="h-3.5 w-3.5" />
      </button>
      <span className="notice-glass__timer" aria-hidden><span /></span>
    </div>
  );
}

function timeAgo(iso: string): string {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(m) || m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : "";
}
