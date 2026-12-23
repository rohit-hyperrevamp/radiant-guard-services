import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ThumbsUp } from "lucide-react";

/** What was just completed (owner 23-Dec): attendance / payroll approved, invoice generated, employee created. */
export type ApprovalCelebrationKind = "attendance" | "payroll" | "invoice" | "employee" | "payment" | "request";

const LABELS: Record<ApprovalCelebrationKind, string> = {
  attendance: "Approved",
  payroll: "Approved",
  invoice: "Generated",
  employee: "Created",
  payment: "Paid",
  request: "Approved",
};

type Detail = { kind: ApprovalCelebrationKind; sub?: string };
const EVENT = "radiant:approval-celebration";

/** The button the person pressed last (the save finishes after the click, often after the button is gone). */
let lastPress: { el: HTMLElement; rect: DOMRect; radius: string; at: number } | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = (e.target as HTMLElement | null)?.closest?.("button, [role='button'], a") as HTMLElement | null;
      if (!el) return;
      lastPress = { el, rect: el.getBoundingClientRect(), radius: getComputedStyle(el).borderRadius, at: Date.now() };
    },
    true,
  );
}

/** Show the approval feedback (call after the save has succeeded). */
export function celebrateApproval(kind: ApprovalCelebrationKind, sub?: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<Detail>(EVENT, { detail: { kind, sub } }));
}

type Shown = Detail & {
  n: number;
  rect: { top: number; left: number; width: number; height: number } | null;
  radius: string;
};

/**
 * Owner 23-Dec ("mature, professional"): no full-screen show. The button that was pressed turns green
 * and its label becomes a thumbs up for ~1.5 s, with a soft ring; if the button is already gone, the
 * same badge appears where it was (or as a small pill at the bottom when nothing was pressed).
 */
export function ApprovalCelebrationHost() {
  const [d, setD] = useState<Shown | null>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    const on = (e: Event) => {
      const detail = (e as CustomEvent<Detail>).detail;
      const p = lastPress && Date.now() - lastPress.at < 60_000 ? lastPress : null;
      const r = p ? (p.el.isConnected ? p.el.getBoundingClientRect() : p.rect) : null;
      const visible = r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
      setD({
        ...detail,
        n: Date.now(),
        rect: visible ? { top: r.top, left: r.left, width: r.width, height: r.height } : null,
        radius: p?.radius || "9999px",
      });
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    if (!d) return;
    const t = window.setTimeout(() => setD(null), 1600);
    return () => window.clearTimeout(t);
  }, [d]);
  if (typeof document === "undefined") return null;
  const label = d ? LABELS[d.kind] : "";
  const style = d?.rect
    ? {
        top: d.rect.top,
        left: d.rect.left,
        width: Math.max(d.rect.width, 44),
        height: Math.max(d.rect.height, 32),
        borderRadius: d.radius,
      }
    : { bottom: 96, left: "50%", x: "-50%", height: 44, paddingInline: 18, borderRadius: 9999 };
  return createPortal(
    <AnimatePresence>
      {d ? (
        <motion.div
          key={d.n}
          role="status"
          aria-live="polite"
          title={d.sub}
          data-approval-celebration={d.kind}
          className="pointer-events-none fixed z-[2147483000] flex items-center justify-center gap-1.5 bg-emerald-600 text-sm font-semibold text-white shadow-lg shadow-emerald-900/20"
          style={style}
          initial={{ opacity: 0, scale: reduce ? 1 : 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.25 } }}
          transition={{ type: "spring", stiffness: 420, damping: 26 }}
        >
          {!reduce ? (
            <motion.span
              aria-hidden
              className="absolute inset-0 rounded-[inherit] ring-2 ring-emerald-400"
              initial={{ opacity: 0.8, scale: 1 }}
              animate={{ opacity: 0, scale: 1.35 }}
              transition={{ duration: 0.7, ease: "easeOut" }}
            />
          ) : null}
          <motion.span
            className="flex"
            initial={reduce ? false : { scale: 0, rotate: -35 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 14, delay: 0.05 }}
          >
            <ThumbsUp className="h-4 w-4" strokeWidth={2.4} />
          </motion.span>
          {(d.rect?.width ?? 200) >= 96 ? <span>{label}</span> : null}
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
