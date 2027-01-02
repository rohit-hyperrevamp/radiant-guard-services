// Safe in-app navigation for push-notification deep links.
//
// Notification payloads carry an app-relative `link` (e.g. "/admin/attendance").
// Assigning `window.location.href` forced a full document load, so a stale or
// unknown link rendered a hard 404 page inside the native shell. Instead we
// resolve the link against the live router: unknown paths fall back to the
// app home so a notification tap always lands on a real screen.

type AnyRouter = {
  navigate: (opts: { to: string; replace?: boolean }) => unknown;
  buildLocation: (opts: { to: string }) => unknown;
  matchRoutes: (location: unknown) => Array<{ status?: string; globalNotFound?: boolean }>;
};

import { announceRing } from "@/lib/phone-ring";
import { markPresenceOpened, PRESENCE_EVENT } from "@/lib/presence-check-schedule";

let router: AnyRouter | null = null;
let pendingLink: string | null = null;

export function setPushRouter(next: unknown) {
  router = next as AnyRouter;
  if (pendingLink) {
    const link = pendingLink;
    pendingLink = null;
    openPushLink(link);
  }
}

function isKnownRoute(link: string): boolean {
  if (!router) return false;
  try {
    // Only the path decides; ?… would be read as part of the last word.
    const matches = router.matchRoutes(router.buildLocation({ to: link.split(/[?#]/)[0] || "/" }));
    if (!matches || matches.length === 0) return false;
    return !matches.some((m) => m.globalNotFound || (m as { _notFound?: boolean })._notFound || m.status === "notFound");
  } catch {
    return false;
  }
}

/** Navigate to a notification deep link, falling back to the app home. */
export function openPushLink(rawLink: string | undefined | null) {
  if (typeof window === "undefined") return;
  const link = (rawLink ?? "").trim();
  // A tapped presence check opens its camera straight away (PresenceCheckAlert).
  if (markPresenceOpened(link)) window.dispatchEvent(new CustomEvent(PRESENCE_EVENT));
  announceRing(link);
  // Only same-app absolute paths are ever followed.
  const target = link.startsWith("/") && !link.startsWith("//") ? link : "/";

  if (!router) {
    // Listeners can fire before React mounts (cold start from a tap).
    pendingLink = target;
    return;
  }

  const to = isKnownRoute(target) ? target : "/";
  try {
    (router as unknown as { history: { push: (to: string) => void } }).history.push(to); // as the bell does: the part after ? stays a detail of the page
  } catch {
    window.location.href = "/";
  }
}
