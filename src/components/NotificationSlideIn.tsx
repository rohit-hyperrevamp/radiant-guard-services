// Slide-in notices (owner 15-Dec): every NEW notification also slides in at the top-right of the screen
// (top on phones) as a small summary card, so nothing waits unseen behind the bell — once per notice per device,
// including ones that came while the app was closed (last 24 h). Mounted once in admin.tsx;
// it reads the same cached list as the bell (["notifications","mine"], polled every minute), so no extra
// requests. Owner 24-Dec: the card shows only the headline + site; click = pop-up with the full details, and
// "Open page" there goes to the page. Notices of the same step (many sites) share one card and one pop-up list.
// × or 7 seconds slides it out (hover pauses). Up to three cards (one on phones), newest on top.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Bell, X } from "lucide-react";
import { listMyNotifications, markNotificationRead, NOTIFICATIONS_POLL_MS, type Notification } from "@/lib/notifications";
import { filterNotificationsByAccess } from "@/lib/notification-access";
import { useCurrentPermissions } from "@/lib/rbac";
import { NotificationDetailDialog } from "@/components/NotificationDetailDialog";
import { markReadInCache } from "@/components/NotificationTabs";
import { groupNotices, noticeSummary } from "@/lib/notice-groups";

const NQK = ["notifications", "mine"] as const;
const SHOWN_KEY = "radiant.notifications.slid";
function loadShown(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}
function saveShown(ids: Set<string>) {
  try { localStorage.setItem(SHOWN_KEY, JSON.stringify([...ids].slice(-200))); } catch { /* storage full / private mode */ }
}
const SHOW_MS = 7_000;
const MAX = 3;
/** Length of the slide-out (matches .notice-slot in glass.css). */
const OUT_MS = 280;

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
  const [detail, setDetail] = useState<Notification[] | null>(null);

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

  // Phones: one card at a time, so the page title and its buttons stay reachable (the rest wait in the bell).
  const phone = typeof window !== "undefined" && window.innerWidth < 640;
  const groups = groupNotices(cards).slice(0, phone ? 1 : MAX);
  const dismissAll = (list: Notification[]) => { const ids = new Set(list.map((x) => x.id)); setCards((c) => c.filter((x) => !ids.has(x.id))); };
  // Reading the details marks them read; the page opens only from the pop-up's "Open page".
  const showDetail = async (list: Notification[]) => {
    setDetail(list);
    const ids = list.map((x) => x.id);
    markReadInCache(qc, NQK, ids);
    await Promise.all(ids.map((id) => markNotificationRead(id)));
    void qc.invalidateQueries({ queryKey: NQK });
  };
  const goTo = (l: string) => { if (l.startsWith("/")) router.history.push(l); else window.location.href = l; };

  if (typeof document === "undefined") return null;
  return (
    <>
      {cards.length > 0 && createPortal(
        <div className="pointer-events-none fixed inset-x-3 top-[calc(var(--safe-top)+4.25rem)] z-[130] flex flex-col items-end sm:inset-x-auto sm:right-5 sm:top-[92px] sm:w-[19rem]"
          aria-live="polite" data-notification-slide-ins>
          {groups.map((g) => (
            <SlideCard key={g.key} n={g.first} count={g.items.length}
              onOpen={() => void showDetail(g.items)} onClose={() => dismissAll(g.items)} />
          ))}
        </div>,
        document.body,
      )}
      <NotificationDetailDialog notification={detail?.[0] ?? null} notifications={detail ?? undefined} open={detail !== null}
        onOpenChange={(o) => { if (!o) setDetail(null); }} onOpenLink={goTo} />
    </>
  );
}

function SlideCard({ n, count, onOpen, onClose }: { n: Notification; count: number; onOpen: () => void; onClose: () => void }) {
  const [paused, setPaused] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (paused || leaving) return;
    const t = window.setTimeout(() => setLeaving(true), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [paused, leaving]);
  // Slide out first, then drop the card, so the ones below glide up.
  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(() => close.current(), OUT_MS);
    return () => window.clearTimeout(t);
  }, [leaving]);
  const { head, subject } = noticeSummary(n.title);
  const ago = timeAgo(n.createdAt);
  return (
    <div className="notice-slot w-full" data-leaving={leaving ? "true" : undefined}>
      <div role="status" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
        data-paused={paused ? "true" : "false"} style={{ ["--notice-ms" as string]: `${SHOW_MS}ms` }}
        className={`notice-glass min-h-0 w-full overflow-hidden ${leaving ? "pointer-events-none" : "pointer-events-auto"}`}>
        <button type="button" aria-label={`${head}${subject && count === 1 ? ` — ${subject}` : ""}: see the details`} onClick={() => { onOpen(); setLeaving(true); }}
          className="relative z-[1] flex w-full items-center gap-2.5 py-2.5 pl-2.5 pr-9 text-left">
          <span className="notice-glass__icon shrink-0">{count > 1 ? <span className="text-xs font-bold tabular-nums">{count}</span> : <Bell className="h-3.5 w-3.5" />}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold leading-tight">{head}</span>
            <span className="mt-0.5 block truncate text-[11.5px] leading-tight text-muted-foreground">
              {[count > 1 ? `${count} new` : subject || n.message, ago].filter(Boolean).join(" · ")}
            </span>
          </span>
        </button>
        <button type="button" aria-label="Dismiss" onClick={() => setLeaving(true)}
          className="absolute right-1.5 top-1/2 z-[2] grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
        <span className="notice-glass__timer" aria-hidden><span /></span>
      </div>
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
