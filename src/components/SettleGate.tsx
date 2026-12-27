import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { PageSkeleton } from "@/components/Skeletons";

/** The page shows itself after this long with whatever has arrived; the remaining figures fill their own places. */
const MAX_WAIT_MS = 500;
/** Longest wait for a read marked `meta: HOLDS_PAGE` (its card appears, disappears or grows near the top). */
const MAX_HOLD_MS = 1_500;
/** Give this as a query's `meta` only when its answer would push the cards below it around. */
export const HOLDS_PAGE = { holdsPage: true } as const;
/** The page counts as settled after this long with no first-time read running. */
const CALM_MS = 120;
const TICK_MS = 40;
/** Until the first page has opened (also through a redirect) the loading picture is already on screen: carry on without fading it in again. */
let firstPage = true;

/**
 * Opens a page in one go. The page mounts at once (so its reads start straight away) but stays behind one
 * calm loading picture until its first data has arrived (half a second at most); otherwise every card that opens, closes or grows
 * pushes the others around. Pages whose data is already kept on the device open immediately.
 */
export function SettleGate({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const routeBusy = useRouterState({ select: (s) => s.status === "pending" });
  const busyRef = useRef(routeBusy);
  busyRef.current = routeBusy;
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [carryOn] = useState(firstPage);

  useEffect(() => {
    if (open) return;
    const start = performance.now();
    let calmSince = start;
    const t = window.setInterval(() => {
      const now = performance.now();
      const busy =
        busyRef.current ||
        !!box.current?.querySelector("[data-page-skeleton]") ||
        qc.isFetching({ predicate: (q) => q.state.data === undefined && q.state.fetchFailureCount === 0 }) > 0;
      const held = qc.isFetching({ predicate: (q) => q.meta?.holdsPage === true && q.state.data === undefined && q.state.fetchFailureCount === 0 }) > 0;
      if (busy) calmSince = now;
      if (now - calmSince >= CALM_MS || now - start >= (held ? MAX_HOLD_MS : MAX_WAIT_MS)) { firstPage = false; setOpen(true); }
    }, TICK_MS);
    return () => window.clearInterval(t);
  }, [open, qc]);

  return (
    <div className="relative">
      {/* visibility (not display): cards still measure themselves and start their reads */}
      <div ref={box} className={open ? undefined : "invisible max-h-[100dvh] overflow-hidden"} aria-busy={!open}>
        {children}
      </div>
      {!open && (
        <div className={`${carryOn ? "" : "settle-skeleton "}absolute inset-x-0 top-0`} role="status" aria-label="Loading">
          <PageSkeleton />
        </div>
      )}
    </div>
  );
}
