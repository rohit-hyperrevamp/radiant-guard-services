/**
 * Watches real frames while a finger scrolls. A phone that keeps dropping them gets the light look by itself
 * (device-perf.ts) instead of its owner having to find the setting. Phones only, "Automatic" only.
 */
import { applyDevicePerf, isLite, JERKY_KEY, readEffectsChoice } from "@/lib/device-perf";

/** A frame later than this was seen as a jerk (60 Hz = 16.7 ms; two missed frames). */
export const SLOW_FRAME_MS = 42;
const ENOUGH_FRAMES = 240;
const JERKY_SHARE = 0.12;
const HOLD_MS = 14 * 24 * 60 * 60_000;

/** Enough scrolling seen, and more than about one frame in eight came late. */
export function isJerky(frames: number, slow: number): boolean {
  return frames >= ENOUGH_FRAMES && slow / frames > JERKY_SHARE;
}

export function watchFrames(): () => void {
  if (!window.matchMedia?.("(pointer: coarse)").matches || isLite() || readEffectsChoice() !== "auto") return () => undefined;
  let frames = 0;
  let slow = 0;
  let raf = 0;
  let until = 0;
  let before = 0;
  const opened = performance.now();
  const stop = () => {
    window.removeEventListener("scroll", onScroll);
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const tick = (now: number) => {
    if (before && !document.hidden) {
      frames += 1;
      if (now - before > SLOW_FRAME_MS) slow += 1;
    }
    before = now;
    if (now < until) {
      raf = requestAnimationFrame(tick);
      return;
    }
    raf = 0;
    if (frames < ENOUGH_FRAMES) return;
    if (isJerky(frames, slow)) {
      stop();
      try { window.localStorage.setItem(JERKY_KEY, String(Date.now() + HOLD_MS)); } catch { /* private mode */ }
      applyDevicePerf();
    } else {
      frames = 0;
      slow = 0;
    }
  };
  function onScroll() {
    const now = performance.now();
    if (now - opened < 6_000) return; // the app is still starting: not the phone's fault
    until = now + 120;
    if (!raf) {
      before = 0;
      raf = requestAnimationFrame(tick);
    }
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  return stop;
}
