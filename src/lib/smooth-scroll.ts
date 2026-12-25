import type Lenis from "lenis";
import { isLite } from "@/lib/device-perf";

/**
 * Smooth mouse-wheel / trackpad scrolling on computers (owner 20-Dec), via Lenis.
 * Phones and the Capacitor app keep the device's own momentum scrolling (already
 * smooth and native 90/120 Hz). Inner scroll areas (tables, dialogs, menus)
 * scroll natively (`allowNestedScroll`), and while a pop-up locks the page
 * (`data-scroll-locked` from Radix) Lenis pauses. Respects "reduce motion" and is off on weak devices.
 */
export function shouldSmoothScroll(env: {
  finePointer: boolean;
  reducedMotion: boolean;
  nativeApp: boolean;
  lite?: boolean;
}): boolean {
  return env.finePointer && !env.reducedMotion && !env.nativeApp && !env.lite;
}

export async function startSmoothScroll(): Promise<() => void> {
  if (typeof window === "undefined") return () => undefined;
  const nativeApp =
    !!(
      window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }
    ).Capacitor?.isNativePlatform?.() || document.documentElement.hasAttribute("data-mobile-app");
  const ok = shouldSmoothScroll({
    finePointer: window.matchMedia("(pointer: fine)").matches,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    nativeApp,
    lite: isLite(),
  });
  if (!ok) return () => undefined;

  const { default: LenisCtor } = await import("lenis");
  const lenis: Lenis = new LenisCtor({
    lerp: 0.12,
    smoothWheel: true,
    syncTouch: false,
    allowNestedScroll: true,
    stopInertiaOnNavigate: true,
    autoRaf: true,
  });

  // Pause while a dialog / sheet / menu locks page scrolling.
  const body = document.body;
  const sync = () => {
    if (body.hasAttribute("data-scroll-locked")) lenis.stop();
    else lenis.start();
  };
  const mo = new MutationObserver(sync);
  mo.observe(body, { attributes: true, attributeFilter: ["data-scroll-locked", "style"] });
  sync();

  return () => {
    mo.disconnect();
    lenis.destroy();
  };
}
