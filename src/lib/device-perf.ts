/**
 * Weak devices get a lighter app by themselves: no live blur, no decorative motion, slower
 * display-only refreshes. `<html data-perf="lite">` and `<html data-net="slow">` are set before the
 * first paint by PERF_BOOT (inlined in __root's THEME_BOOT) and kept in step here. A value the
 * browser does not report counts as a strong device, so nobody loses the full look by mistake.
 */
export type EffectsChoice = "auto" | "full" | "light";
export type DeviceFacts = {
  /** navigator.deviceMemory in GB (Chrome / Android only). */
  memory?: number;
  cores?: number;
  coarsePointer?: boolean;
  /** This phone was seen dropping frames while scrolling (frame-watch.ts). */
  jerky?: boolean;
};
export type NetFacts = { saveData?: boolean; effectiveType?: string };

export const EFFECTS_KEY = "radiant.effects";
const CHANGE_EVENT = "radiant:perf-change";

export function decideLite(d: DeviceFacts, choice: EffectsChoice = "auto"): boolean {
  if (choice === "light") return true;
  if (choice === "full") return false;
  if (d.jerky) return true;
  const m = d.memory || Infinity;
  const c = d.cores || Infinity;
  return m <= 2 || (m <= 4 && !!d.coarsePointer) || c <= 2 || (m <= 4 && c <= 4);
}

/**
 * Live blur (glass) redraws everything behind it on every scrolled frame. iPhones do that in hardware; Android
 * phones drop frames, so there the same surfaces are solid. "Full" in Profile keeps the glass.
 */
export function decideNoBlur(d: { lite: boolean; android: boolean; coarsePointer: boolean }, choice: EffectsChoice = "auto"): boolean {
  return d.lite || (choice !== "full" && d.android && d.coarsePointer);
}

/** Set by frame-watch.ts; holds until this moment (ms), then the phone is judged again. */
export const JERKY_KEY = "radiant.effects.jerkyUntil";
export function readJerky(now = Date.now()): boolean {
  try {
    return Number(window.localStorage.getItem(JERKY_KEY)) > now;
  } catch {
    return false;
  }
}

export function decideSlowNet(n: NetFacts | null | undefined): boolean {
  return !!n && (!!n.saveData || /^(slow-2g|2g|3g)$/.test(n.effectiveType ?? ""));
}

/** The same two rules as plain script text (test `device-perf` runs both side by side). */
export const PERF_BOOT = `(function(){try{var r=document.documentElement,n=navigator,e=null;try{e=localStorage.getItem("${EFFECTS_KEY}");}catch(x){}var m=n.deviceMemory||1/0,c=n.hardwareConcurrency||1/0,p=!!(window.matchMedia&&matchMedia("(pointer: coarse)").matches);var j=0;try{j=+localStorage.getItem("${JERKY_KEY}")>Date.now();}catch(x){}var l=e==="light"||(e!=="full"&&(j||m<=2||(m<=4&&p)||c<=2||(m<=4&&c<=4)));if(l)r.setAttribute("data-perf","lite");if(l||(e!=="full"&&p&&/Android/i.test(n.userAgent)))r.setAttribute("data-blur","off");var k=n.connection;if(k&&(k.saveData||/^(slow-2g|2g|3g)$/.test(k.effectiveType||"")))r.setAttribute("data-net","slow");}catch(x){}})();`;

type Connection = NetFacts & {
  addEventListener?: (type: "change", cb: () => void) => void;
  removeEventListener?: (type: "change", cb: () => void) => void;
};
const connection = () => (navigator as unknown as { connection?: Connection }).connection;

export function readEffectsChoice(): EffectsChoice {
  try {
    const v = window.localStorage.getItem(EFFECTS_KEY);
    return v === "full" || v === "light" ? v : "auto";
  } catch {
    return "auto";
  }
}

function setFlag(name: string, value: string | null) {
  const root = document.documentElement;
  if (root.getAttribute(name) === value) return;
  if (value === null) root.removeAttribute(name);
  else root.setAttribute(name, value);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function applyDevicePerf(): void {
  if (typeof document === "undefined") return;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const choice = readEffectsChoice();
  const coarsePointer = !!window.matchMedia?.("(pointer: coarse)").matches;
  const lite = decideLite(
    {
      memory: nav.deviceMemory,
      cores: nav.hardwareConcurrency,
      coarsePointer,
      jerky: readJerky(),
    },
    choice,
  );
  setFlag("data-perf", lite ? "lite" : null);
  setFlag("data-blur", decideNoBlur({ lite, android: /Android/i.test(nav.userAgent), coarsePointer }, choice) ? "off" : null);
  setFlag("data-net", decideSlowNet(connection()) ? "slow" : null);
}

/** Applies the flags and follows connection changes; returns the clean-up. */
export function watchDevicePerf(): () => void {
  applyDevicePerf();
  const c = connection();
  c?.addEventListener?.("change", applyDevicePerf);
  return () => c?.removeEventListener?.("change", applyDevicePerf);
}

export function setEffectsChoice(choice: EffectsChoice): void {
  try {
    if (choice === "auto") window.localStorage.removeItem(EFFECTS_KEY);
    else window.localStorage.setItem(EFFECTS_KEY, choice);
  } catch {
    /* private mode: the choice lasts until reload */
  }
  applyDevicePerf();
}

export function onPerfChange(cb: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, cb);
  return () => window.removeEventListener(CHANGE_EVENT, cb);
}

export function isLite(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute("data-perf") === "lite";
}
export function isSlowNet(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute("data-net") === "slow";
}

/**
 * How often a DISPLAY-ONLY card refreshes: half as often on weak devices, slow internet or a hidden
 * tab. Pass as `refetchInterval: () => pollMs(60_000)` so it is asked again every time. Never use
 * it for presence checks, duty alerts, log in / log out or location.
 */
export function pollMs(base: number): number {
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  return isLite() || isSlowNet() || hidden ? base * 2 : base;
}
