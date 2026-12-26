/**
 * Small vibrations when something is tapped (owner 26-Dec). One listener for the whole app, so every button,
 * tab, switch and list row feels the same and no page has to ask for it.
 *
 * iPhone and Android app: the phone's own haptics (@capacitor/haptics). Android browser: a very short vibration.
 * iPhone browser and laptops: browsers offer no haptics there, so nothing happens.
 */
export type HapticKind = "tap" | "select" | "strong" | "success" | "warning" | "error";

const OFF_KEY = "radiant.haptics";

const TAPPABLE =
  'button, a[href], summary, label, select, input[type="checkbox"], input[type="radio"], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="option"], [role^="menuitem"], [data-m3-row]';
const CHOICE =
  'select, input[type="checkbox"], input[type="radio"], label, [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="option"], [role^="menuitem"], [data-m3-dest]';
const STRONG = '[data-haptic="strong"], .bg-destructive';

/** What a tap on this element should feel like; null = nothing to press there. */
export function hapticFor(target: Element | null): HapticKind | null {
  const el = target?.closest(TAPPABLE);
  if (!el || el.closest('[data-haptic="off"]')) return null;
  if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]')) return null;
  // A label only counts when it belongs to a tick box or choice, not when it is just the name of a text box.
  if (el.tagName === "LABEL" && !el.querySelector('input[type="checkbox"], input[type="radio"], input[type="file"]')) return null;
  if (el.matches(STRONG)) return "strong";
  return el.matches(CHOICE) ? "select" : "tap";
}

/** Android browser only: milliseconds of vibration. */
export const WEB_PATTERN: Record<HapticKind, number | number[]> = {
  tap: 8,
  select: 6,
  strong: 18,
  success: [12, 60, 18],
  warning: [18, 70, 18],
  error: [24, 60, 24, 60, 24],
};

export function readHapticsOn(): boolean {
  try {
    return window.localStorage.getItem(OFF_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setHapticsOn(on: boolean) {
  try {
    if (on) window.localStorage.removeItem(OFF_KEY);
    else window.localStorage.setItem(OFF_KEY, "off");
  } catch {
    /* private mode: stays on */
  }
}

type Cap = { isNativePlatform?: () => boolean; isPluginAvailable?: (name: string) => boolean };
const cap = () => (window as unknown as { Capacitor?: Cap }).Capacitor;
/** The app installed on this phone has the vibration part. */
const nativeReady = () => !!cap()?.isNativePlatform?.() && cap()?.isPluginAvailable?.("Haptics") !== false;

/** This device can vibrate for a tap: the app, or a touch phone whose browser allows it. */
export function hapticsAvailable(): boolean {
  if (typeof window === "undefined") return false;
  if (nativeReady()) return true;
  return typeof navigator.vibrate === "function" && window.matchMedia("(pointer: coarse)").matches;
}

let last = 0;

export function haptic(kind: HapticKind) {
  if (!hapticsAvailable() || !readHapticsOn()) return;
  const now = Date.now();
  // A tap that also changes a switch must not buzz twice; an answer (success / error) always comes through.
  if ((kind === "tap" || kind === "select" || kind === "strong") && Math.abs(now - last) < 60) return; // abs: a phone clock set back must not silence it
  last = now;
  if (!nativeReady()) {
    navigator.vibrate(WEB_PATTERN[kind]);
    return;
  }
  void import("@capacitor/haptics")
    .then(({ Haptics, ImpactStyle, NotificationType }) => {
      if (kind === "tap") return Haptics.impact({ style: ImpactStyle.Light });
      if (kind === "strong") return Haptics.impact({ style: ImpactStyle.Medium });
      if (kind === "select") return Haptics.selectionStart().then(() => Haptics.selectionChanged()).then(() => Haptics.selectionEnd());
      return Haptics.notification({
        type: kind === "success" ? NotificationType.Success : kind === "warning" ? NotificationType.Warning : NotificationType.Error,
      });
    })
    .catch(() => undefined); // an older installed app without the vibration part
}

/** Every real finger tap in the app. Scrolling never counts: the browser sends no click for it. */
export function startTapHaptics(): () => void {
  if (!hapticsAvailable()) return () => undefined;
  let touched = 0;
  const onTouch = () => { touched = Date.now(); };
  const onClick = (e: MouseEvent) => {
    if (!e.isTrusted || Date.now() - touched > 1_500) return;
    const kind = hapticFor(e.target instanceof Element ? e.target : null);
    if (kind) haptic(kind);
  };
  document.addEventListener("touchend", onTouch, { capture: true, passive: true });
  document.addEventListener("click", onClick, { capture: true, passive: true });
  if (nativeReady()) void import("@capacitor/haptics"); // loaded before the first tap, so that one is not late
  return () => {
    document.removeEventListener("touchend", onTouch, true);
    document.removeEventListener("click", onClick, true);
  };
}
