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

type Cap = { isNativePlatform?: () => boolean; getPlatform?: () => string; isPluginAvailable?: (name: string) => boolean };
const cap = () => (window as unknown as { Capacitor?: Cap }).Capacitor;
/** The app installed on this phone has the vibration part. */
const nativeReady = () => !!cap()?.isNativePlatform?.() && cap()?.isPluginAvailable?.("Haptics") !== false;

/** This device can vibrate for a tap: the app, or a touch phone whose browser allows it. */
export function hapticsAvailable(): boolean {
  if (typeof window === "undefined") return false;
  if (nativeReady()) return true;
  return typeof navigator.vibrate === "function" && window.matchMedia("(pointer: coarse)").matches;
}

type Native = typeof import("@capacitor/haptics");
let native: Native | null = null;
let loading: Promise<Native> | null = null;
const loadNative = () => (loading ??= import("@capacitor/haptics").then((m) => (native = m)));
const isAndroidApp = () => cap()?.getPlatform?.() === "android";

/** Android's own "light" and "selection" effects run 50-100 ms, which feels late and long. A crisp tap is this short (ms). */
export const ANDROID_TAP_MS = { tap: 14, select: 10, strong: 28 } as const;

function play({ Haptics, ImpactStyle, NotificationType }: Native, kind: HapticKind): Promise<void> {
  if (kind === "tap" || kind === "select" || kind === "strong") {
    if (isAndroidApp()) return Haptics.vibrate({ duration: ANDROID_TAP_MS[kind] });
    // iPhone: one call each. selectionStart ran when the finger landed (warmUp), so the motor is already awake.
    if (kind === "select") return Haptics.selectionChanged();
    return Haptics.impact({ style: kind === "strong" ? ImpactStyle.Medium : ImpactStyle.Light });
  }
  return Haptics.notification({
    type: kind === "success" ? NotificationType.Success : kind === "warning" ? NotificationType.Warning : NotificationType.Error,
  });
}

/** iPhone: wake the vibration motor as the finger lands; waking it at the tap itself is what made it late. */
let warmed = 0;
function warmUp() {
  if (!native || isAndroidApp() || !readHapticsOn() || Date.now() - warmed < 700) return;
  warmed = Date.now();
  void native.Haptics.selectionStart().catch(() => undefined);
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
  const done = native ? play(native, kind) : loadNative().then((m) => play(m, kind));
  void done.catch(() => undefined); // an older installed app without the vibration part
}

/** Bars and floating buttons never scroll, so a finger landing there is always a press: feel it at once. */
const INSTANT = 'nav[data-bottom-nav], [data-m3-fab], [data-fab-items], header[data-m3-appbar], [data-haptic="now"]';
/** Longest wait on a button inside a page: by then a finger that means to scroll has already moved. */
const HOLD_MS = 70;
const MOVED_PX = 8;

/**
 * Every real finger press in the app, felt while the finger is still on the glass — not after the page has
 * handled the click (owner 27-Dec: it came late). Scrolling never counts: the finger moves first.
 */
export function startTapHaptics(): () => void {
  if (!hapticsAvailable()) return () => undefined;
  if (nativeReady()) void loadNative().catch(() => undefined); // before the first tap, so that one is not late
  let press: { kind: HapticKind; x: number; y: number; timer: number } | null = null;
  let touched = 0;
  let felt = false;
  const drop = () => {
    if (press) window.clearTimeout(press.timer);
    press = null;
  };
  const feel = () => {
    if (!press) return;
    const { kind } = press;
    drop();
    felt = true;
    haptic(kind);
  };
  const onStart = (e: TouchEvent) => {
    drop();
    touched = Date.now();
    felt = false;
    if (e.touches.length !== 1) return;
    const target = e.target instanceof Element ? e.target : null;
    const kind = hapticFor(target);
    if (!kind) return;
    press = { kind, x: e.touches[0].clientX, y: e.touches[0].clientY, timer: 0 };
    if (target!.closest(INSTANT)) return feel();
    warmUp();
    press.timer = window.setTimeout(feel, HOLD_MS);
  };
  const onMove = (e: TouchEvent) => {
    const f = e.touches[0];
    if (press && f && Math.hypot(f.clientX - press.x, f.clientY - press.y) > MOVED_PX) drop();
  };
  const onEnd = () => {
    touched = Date.now();
    feel();
  };
  // Whatever only shows itself as a click (a list row that opens on tap) still gets its vibration.
  const onClick = (e: MouseEvent) => {
    if (felt || !e.isTrusted || Date.now() - touched > 1_500) return;
    const kind = hapticFor(e.target instanceof Element ? e.target : null);
    if (kind) haptic(kind);
  };
  const quiet = { capture: true, passive: true } as const;
  document.addEventListener("touchstart", onStart, quiet);
  document.addEventListener("touchmove", onMove, quiet);
  document.addEventListener("touchend", onEnd, quiet);
  document.addEventListener("touchcancel", drop, quiet);
  document.addEventListener("click", onClick, quiet);
  return () => {
    drop();
    document.removeEventListener("touchstart", onStart, true);
    document.removeEventListener("touchmove", onMove, true);
    document.removeEventListener("touchend", onEnd, true);
    document.removeEventListener("touchcancel", drop, true);
    document.removeEventListener("click", onClick, true);
  };
}
