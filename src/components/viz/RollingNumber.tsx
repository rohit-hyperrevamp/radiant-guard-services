import { useEffect, useRef, useState } from "react";
import { isLite } from "@/lib/device-perf";

/**
 * Rolls the first number inside a formatted value up from zero ("₹14.36Cr", "1,580", "42%",
 * "-₹59.9K"), keeping its prefix, suffix, decimals and Indian digit grouping. Re-rolls from the
 * previous value when it changes. Text that isn't a plain number is shown as is.
 * Honours prefers-reduced-motion; phones and weak devices show the number at once (a page of counting
 * tiles is what made opening a page jerk there).
 */
const NUM = /-?\d[\d,]*(?:\.\d+)?/;

function parse(text: string) {
  const m = NUM.exec(text);
  if (!m) return null;
  const raw = m[0];
  const value = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  const decimals = raw.includes(".") ? raw.split(".")[1].length : 0;
  return { value, decimals, grouped: raw.includes(","), pre: text.slice(0, m.index), post: text.slice(m.index + raw.length) };
}

const fmtCache = new Map<string, Intl.NumberFormat>();
function fmt(n: number, decimals: number, grouped: boolean) {
  const key = `${decimals}|${grouped}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped });
    fmtCache.set(key, f);
  }
  return f.format(n);
}

const reduced = () => typeof window !== "undefined" && (isLite() || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || !!window.matchMedia?.("(pointer: coarse) and (max-width: 1023px)").matches);

export function useRollingText(text: string, duration = 900): string {
  const target = parse(text);
  const from = useRef(0);
  const [shown, setShown] = useState(() => (target && !reduced() ? `${target.pre}${fmt(0, target.decimals, target.grouped)}${target.post}` : text));
  useEffect(() => {
    const t = parse(text);
    if (!t || reduced() || typeof requestAnimationFrame === "undefined") {
      setShown(text);
      if (t) from.current = t.value;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - p, 3);
      setShown(p >= 1 ? text : `${t.pre}${fmt(a + (t.value - a) * e, t.decimals, t.grouped)}${t.post}`);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = t.value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, duration]);
  return shown;
}

export function RollingNumber({ value }: { value: string | number }) {
  return <>{useRollingText(String(value))}</>;
}

/** Wrap plain string/number children; leave rich nodes untouched. */
export function rollIfPlain(children: React.ReactNode): React.ReactNode {
  return typeof children === "string" || typeof children === "number" ? <RollingNumber value={children} /> : children;
}
