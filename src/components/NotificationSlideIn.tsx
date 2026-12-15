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
import { cn } from "@/lib/utils";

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
    if (fresh.length) setCards((c) => [...fresh, ...c].slice(0, MAX));
  }, [items]);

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
        <div className="pointer-events-none fixed inset-x-3 top-3 z-[130] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-5 sm:top-[92px] sm:w-[min(24rem,calc(100vw-2rem))]"
          aria-live="polite" data-notification-slide-ins>
          {cards.map((n) => <SlideCard key={n.id} n={n} onOpen={() => void open(n)} onClose={() => dismiss(n.id)} />)}
        </div>,
        document.body,
      )}
      <NotificationDetailDialog notification={detail} open={detail !== null} onOpenChange={(o) => { if (!o) setDetail(null); }}
        onOpenLink={(l) => { if (l.startsWith("/")) router.history.push(l); else window.location.href = l; }} />
    </>
  );
}

function SlideCard({ n, onOpen, onClose }: { n: Notification; onOpen: () => void; onClose: () => void }) {
  const [paused, setPaused] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (paused) return;
    const t = window.setTimeout(() => close.current(), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [paused]);
  return (
    <div role="status" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      className={cn("pointer-events-auto relative w-full overflow-hidden rounded-[18px] border border-primary/40 bg-card text-foreground shadow-2xl",
        "ring-4 ring-primary/15 animate-in slide-in-from-right-8 fade-in-0 duration-300 ease-out")}>
      <span className="absolute inset-y-0 left-0 w-1 bg-primary" aria-hidden />
      <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 py-3 pl-4 pr-10 text-left">
        <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary"><Bell className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">New notification</span>
          <span className="mt-0.5 block text-sm font-semibold leading-snug">{n.title || "Notification"}</span>
          {n.message ? <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{n.message}</span> : null}
          <span className="mt-1.5 inline-flex items-center gap-0.5 text-xs font-medium text-primary">Open <ChevronRight className="h-3.5 w-3.5" /></span>
        </span>
      </button>
      <button type="button" aria-label="Dismiss" onClick={onClose}
        className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground">
        <X className="h-4 w-4" />
      </button>
      {!paused ? <span className="absolute bottom-0 left-0 h-0.5 bg-primary/60" style={{ animation: `slidein-countdown ${SHOW_MS}ms linear forwards` }} aria-hidden /> : null}
    </div>
  );
}
