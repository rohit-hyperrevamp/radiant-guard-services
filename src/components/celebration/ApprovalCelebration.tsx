import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import { ThumbsUp } from "lucide-react";
import { Confetti } from "@/components/celebration/Confetti";

/** What was just completed (owner 23-Dec): each gets the same full-screen thumbs up + poppers. */
export type ApprovalCelebrationKind = "attendance" | "payroll" | "invoice" | "employee";

const TITLES: Record<ApprovalCelebrationKind, string> = {
  attendance: "Attendance approved",
  payroll: "Payroll approved",
  invoice: "Invoice generated",
  employee: "Employee created",
};

type Detail = { kind: ApprovalCelebrationKind; sub?: string };
const EVENT = "radiant:approval-celebration";

/** Show the approval celebration (call after the save has succeeded). */
export function celebrateApproval(kind: ApprovalCelebrationKind, sub?: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<Detail>(EVENT, { detail: { kind, sub } }));
}

/** Mounted once in the admin shell; closes by itself after 2.6 s or on any tap / Escape. */
export function ApprovalCelebrationHost() {
  const [d, setD] = useState<(Detail & { n: number }) | null>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    const on = (e: Event) => setD({ ...(e as CustomEvent<Detail>).detail, n: Date.now() });
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    if (!d) return;
    const t = window.setTimeout(() => setD(null), 2600);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setD(null);
    window.addEventListener("keydown", k);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", k);
    };
  }, [d]);
  if (!d || typeof document === "undefined") return null;
  return createPortal(
    <div
      key={d.n}
      role="status"
      aria-live="polite"
      data-approval-celebration={d.kind}
      onClick={() => setD(null)}
      className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 backdrop-blur-md"
    >
      <Confetti above />
      {/* Party poppers from both bottom corners */}
      {!reduce &&
        (["left", "right"] as const).map((side) => (
          <motion.span
            key={side}
            aria-hidden
            className="pointer-events-none absolute bottom-6 select-none text-6xl sm:text-7xl"
            style={side === "left" ? { left: 24 } : { right: 24, transform: "scaleX(-1)" }}
            initial={{ y: 80, opacity: 0, rotate: side === "left" ? -30 : 30 }}
            animate={{ y: 0, opacity: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 14 }}
          >
            🎉
          </motion.span>
        ))}
      <motion.div
        initial={{ scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 280, damping: 16 }}
        className="flex flex-col items-center gap-4 px-6 text-center text-white"
      >
        <motion.span
          className="flex h-32 w-32 items-center justify-center rounded-full bg-emerald-500 shadow-[0_0_60px_rgba(16,185,129,0.6)] ring-8 ring-emerald-400/30"
          animate={reduce ? undefined : { rotate: [0, -14, 10, -6, 0], scale: [1, 1.08, 1] }}
          transition={{ duration: 0.9, delay: 0.25 }}
        >
          <ThumbsUp className="h-16 w-16" strokeWidth={2.2} />
        </motion.span>
        <div className="text-2xl font-bold sm:text-3xl">{TITLES[d.kind]}</div>
        {d.sub ? <div className="max-w-md text-sm text-white/80 sm:text-base">{d.sub}</div> : null}
      </motion.div>
    </div>,
    document.body,
  );
}
