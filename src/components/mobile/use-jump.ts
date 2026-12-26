import { useEffect, useRef, useState } from "react";
import { useExplicitFab } from "./MobileActions";
import { isMobileAppNow, useMobileApp, type FabIcon } from "./mobile-app";

/** Space kept above the target: the top app bar. */
const TOP_BAR = 76;

function scrollToEl(el: Element, smooth: boolean) {
  const top = window.scrollY + el.getBoundingClientRect().top - TOP_BAR;
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: Math.max(0, top), behavior: smooth && !calm ? "smooth" : "auto" });
}

/**
 * Phones: a home card that opens a register already filtered ("2 to approve") lands on that list, not on
 * the period pickers and totals a screen above it. Runs once, for the visit that came from the link, and
 * never after the person has started to scroll.
 */
export function useJumpToRegister(fromLink: boolean, ready: boolean) {
  const [wanted] = useState(() => fromLink && isMobileAppNow());
  const done = useRef(false);
  useEffect(() => {
    if (!wanted) return;
    const stop = () => { done.current = true; };
    window.addEventListener("touchmove", stop, { passive: true, once: true });
    window.addEventListener("wheel", stop, { passive: true, once: true });
    return () => {
      window.removeEventListener("touchmove", stop);
      window.removeEventListener("wheel", stop);
    };
  }, [wanted]);
  useEffect(() => {
    if (!wanted || !ready || done.current) return;
    // Two frames: the list replaces its loading rows first, so the page is tall enough to scroll.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const el = document.querySelector("[data-m3-register]");
        if (!el || done.current) return;
        done.current = true;
        scrollToEl(el, false);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [wanted, ready]);
}

/**
 * Phones: the floating button takes the person to a decision further down a long page (it never decides
 * by itself), and steps aside while that place is on the screen.
 */
export function useJumpFab(targetId: string, label: string, icon: FabIcon, enabled: boolean) {
  const mobile = useMobileApp();
  const on = mobile && enabled;
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    const el = on ? document.getElementById(targetId) : null;
    if (!el || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    // The dock and the floating button cover the last 150px of the screen.
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { rootMargin: "-60px 0px -150px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [on, targetId]);
  useExplicitFab(
    { label, icon, onClick: () => { const el = document.getElementById(targetId); if (el) scrollToEl(el, true); } },
    on && !seen,
  );
}
