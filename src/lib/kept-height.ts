import { useCallback, useState } from "react";

const PREFIX = "radiant.height.";

export function readKeptHeight(key: string, fallback: number): number {
  try {
    const n = Number(localStorage.getItem(PREFIX + key));
    return Number.isFinite(n) && n >= 40 && n <= 2_000 ? n : fallback;
  } catch {
    return fallback;
  }
}

/**
 * How tall a card was the last time it was seen on this device (a number only, no content), so its
 * place can be kept while its data loads and the cards below never move. Put `ref` on the real card.
 */
export function useKeptHeight(key: string, fallback: number) {
  const [height] = useState(() => readKeptHeight(key, fallback));
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const h = Math.round(el.offsetHeight);
      if (h < 40) return;
      try { localStorage.setItem(PREFIX + key, String(h)); } catch { /* private window: the usual height is used */ }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [key]);
  return { height, ref };
}
