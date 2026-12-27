import { useEffect } from "react";

/**
 * Full-screen alerts (start of duty, new duty, presence check) can appear while a normal pop-up is open. The pop-up
 * switches off clicks everywhere outside itself and pulls the cursor back, so the alert looked frozen. Spread the
 * returned props on the alert's outer element: it takes clicks, and typing in it is left alone.
 */
export function useTopAlert() {
  useEffect(() => {
    const inAlert = (t: EventTarget | null) => t instanceof Element && !!t.closest("[data-top-alert]");
    // The pop-up listens on `document`; stopping one step earlier leaves the app's own focus handlers working.
    const stop = (e: FocusEvent) => { if (inAlert(e.target) || inAlert(e.relatedTarget)) e.stopPropagation(); };
    const root = document.documentElement;
    root.addEventListener("focusin", stop);
    root.addEventListener("focusout", stop);
    // The pop-up also hides everything else from screen readers; the alert in front must stay readable.
    const show = () => document.querySelectorAll("[data-top-alert][aria-hidden]").forEach((el) => el.removeAttribute("aria-hidden"));
    show();
    const seen = new MutationObserver(show);
    for (const el of document.querySelectorAll("[data-top-alert]")) seen.observe(el, { attributes: true, attributeFilter: ["aria-hidden"] });
    return () => { seen.disconnect(); root.removeEventListener("focusin", stop); root.removeEventListener("focusout", stop); };
  }, []);
  return { "data-top-alert": "", style: { pointerEvents: "auto" as const } };
}
