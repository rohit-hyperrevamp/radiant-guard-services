import { useEffect } from "react";
import { isLite } from "@/lib/device-perf";

/**
 * Cards slide in (staggered) when a page opens — including cards that only appear once their
 * data loads. Watches the admin <main> for a few seconds after each navigation, tags newly
 * inserted cards with `.card-enter` and a growing delay, then removes the class when the
 * animation ends (no transform layer is left behind). Later inserts (filtering, refetches)
 * appear instantly. Honours prefers-reduced-motion. Styles: `.card-enter` in styles.css.
 */
export const CARD_SELECTOR = [
  ".page-hero",
  '[data-register-card]',
  '[class*="rounded-[var(--r-card)]"][class*="bg-card"]',
  '[class*="rounded-[var(--r-card"][class*="bg-card"]',
  '[class*="rounded-[var(--r-card)]"][class*="bg-card"]',
  '[class*="rounded-[var(--r-outer)]"][class*="bg-card"]',
  '[class*="rounded-[var(--r-outer)]"][class*="bg-card"]',
].join(",");

const WINDOW_MS = 4000;
const STEP_MS = 55;
const MAX_STEPS = 9;

export function useCardEntrance(routeKey: string) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isLite() || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const main = document.querySelector<HTMLElement>("main[data-admin-scroll]");
    if (!main) return;
    const seen = new WeakSet<Element>();
    let step = 0;
    let lastAt = 0;
    const tag = (el: HTMLElement) => {
      if (seen.has(el)) return;
      seen.add(el);
      // Nested cards ride on their parent's animation.
      if (el.parentElement?.closest(".card-enter")) return;
      const now = performance.now();
      if (now - lastAt > 260) step = 0; // a new wave (e.g. data arrived) restarts the stagger
      lastAt = now;
      el.style.animationDelay = `${Math.min(step++, MAX_STEPS) * STEP_MS}ms`;
      el.classList.add("card-enter");
      el.addEventListener(
        "animationend",
        () => {
          el.classList.remove("card-enter");
          el.style.animationDelay = "";
        },
        { once: true },
      );
    };
    const scan = (root: ParentNode) => {
      if (root instanceof HTMLElement && root.matches(CARD_SELECTOR)) tag(root);
      root.querySelectorAll<HTMLElement>(CARD_SELECTOR).forEach(tag);
    };
    scan(main);
    const observer = new MutationObserver((records) => {
      for (const r of records) r.addedNodes.forEach((n) => n instanceof HTMLElement && scan(n));
    });
    observer.observe(main, { childList: true, subtree: true });
    const stop = window.setTimeout(() => observer.disconnect(), WINDOW_MS);
    return () => {
      window.clearTimeout(stop);
      observer.disconnect();
    };
  }, [routeKey]);
}
