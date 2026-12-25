import { useMemo } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { isLite } from "@/lib/device-perf";

const COLOURS = ["#f43f5e", "#f59e0b", "#10b981", "#3b82f6", "#a855f7", "#facc15"];

/** A short confetti burst (framer-motion, no library); skipped for reduced motion and weak devices. */
export function Confetti({ above = false }: { above?: boolean } = {}) {
  const reduce = useReducedMotion();
  const pieces = useMemo(
    () => Array.from({ length: 70 }, (_, i) => ({
      i, x: Math.random() * 100, drift: (Math.random() - 0.5) * 40, delay: Math.random() * 0.6,
      dur: 2.4 + Math.random() * 1.6, rot: Math.random() * 720 - 360, w: 6 + Math.random() * 6, round: Math.random() > 0.6,
      c: COLOURS[i % COLOURS.length],
    })),
    [],
  );
  if (reduce || isLite() || typeof document === "undefined") return null;
  return createPortal(
    <div aria-hidden className={cn("pointer-events-none fixed inset-0 overflow-hidden", above ? "z-[2147483001]" : "z-[170]")}>
      {pieces.map((p) => (
        <motion.span
          key={p.i}
          className={cn("absolute top-0 block", p.round ? "rounded-full" : "rounded-[2px]")}
          style={{ left: `${p.x}vw`, width: p.w, height: p.round ? p.w : p.w * 1.6, background: p.c }}
          initial={{ y: "-5vh", x: 0, rotate: 0, opacity: 1 }}
          animate={{ y: "105vh", x: `${p.drift}vw`, rotate: p.rot, opacity: [1, 1, 0.9, 0] }}
          transition={{ duration: p.dur, delay: p.delay, ease: "easeIn" }}
        />
      ))}
    </div>,
    document.body,
  );
}
