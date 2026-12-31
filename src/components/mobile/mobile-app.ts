import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";

/**
 * Phone / native-app shell state shared by the admin layout, PageHeader and RegisterCard.
 * "Mobile app" = viewport under 1024px OR the Capacitor wrapper (any width), so the
 * native app always gets the app chrome. Desktop (>=1024px browser) never sees any of it.
 */
export const MOBILE_APP_QUERY = "(max-width: 1023px)";

function isNative(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function isMobileAppNow(): boolean {
  if (typeof window === "undefined") return false;
  if (isNative()) return true;
  return typeof window.matchMedia === "function" && window.matchMedia(MOBILE_APP_QUERY).matches;
}

function subscribeViewport(cb: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(MOBILE_APP_QUERY);
  mql.addEventListener("change", cb);
  return () => mql.removeEventListener("change", cb);
}

/** True on phones/tablets under 1024px and inside the native app. */
export function useMobileApp(): boolean {
  return useSyncExternalStore(subscribeViewport, isMobileAppNow, () => false);
}

/** Phones however they are held, foldables and touch tablets under 1024px; right from the first drawing. */
const PHONE_QUERY = "(max-width: 767px), (max-width: 1023px) and (pointer: coarse)";
const isPhoneWidth = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;
function subscribePhone(cb: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(PHONE_QUERY);
  mql.addEventListener("change", cb);
  return () => mql.removeEventListener("change", cb);
}
export const usePhoneWidth = (): boolean => useSyncExternalStore(subscribePhone, isPhoneWidth, () => false);

/** Keeps <html data-mobile-app> in step so mobile-app.css only ever styles the app shell. */
export function useMobileAppRootFlag(on: boolean) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (on) root.setAttribute("data-mobile-app", "");
    else root.removeAttribute("data-mobile-app");
    return () => root.removeAttribute("data-mobile-app");
  }, [on]);
}

/* ------------------------------------------------------------------ */
/* Chrome store: page title for the top app bar + the floating action. */
/* ------------------------------------------------------------------ */

export type FabIcon = ComponentType<{ className?: string; strokeWidth?: number }>;
export type FabEntry = {
  id: string;
  label: string;
  icon?: FabIcon;
  onClick: () => void;
  disabled?: boolean;
  /** Always the small round button (its words are on the page already). */
  round?: boolean;
  /** Higher wins: explicit primaryAction 3, PageHeader detected 2, RegisterCard detected 1. */
  priority: number;
  order: number;
};

type ChromeState = {
  title: string | null;
  titleOwner: string | null;
  /** The large page title has scrolled under the app bar. */
  titleCollapsed: boolean;
  fabs: FabEntry[];
};

let state: ChromeState = { title: null, titleOwner: null, titleCollapsed: false, fabs: [] };
const listeners = new Set<() => void>();
let orderSeq = 0;

function emit(next: ChromeState) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribeChrome(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useChrome(): ChromeState {
  return useSyncExternalStore(
    subscribeChrome,
    () => state,
    () => state,
  );
}

export const chrome = {
  setTitle(owner: string, title: string | null) {
    if (state.titleOwner === owner && state.title === title) return;
    emit({
      ...state,
      title,
      titleOwner: owner,
      titleCollapsed: title ? state.titleCollapsed : false,
    });
  },
  clearTitle(owner: string) {
    if (state.titleOwner !== owner) return;
    emit({ ...state, title: null, titleOwner: null, titleCollapsed: false });
  },
  setTitleCollapsed(owner: string, collapsed: boolean) {
    if (state.titleOwner !== owner || state.titleCollapsed === collapsed) return;
    emit({ ...state, titleCollapsed: collapsed });
  },
  setFab(entry: Omit<FabEntry, "order">) {
    const existing = state.fabs.find((f) => f.id === entry.id);
    if (
      existing &&
      existing.label === entry.label &&
      existing.icon === entry.icon &&
      existing.disabled === entry.disabled &&
      existing.priority === entry.priority &&
      existing.onClick === entry.onClick
    )
      return;
    const order = existing?.order ?? ++orderSeq;
    emit({ ...state, fabs: [...state.fabs.filter((f) => f.id !== entry.id), { ...entry, order }] });
  },
  removeFab(id: string) {
    if (!state.fabs.some((f) => f.id === id)) return;
    emit({ ...state, fabs: state.fabs.filter((f) => f.id !== id) });
  },
};

/** The one action the FAB shows: highest priority, then first registered. */
export function pickFab(fabs: FabEntry[]): FabEntry | null {
  if (fabs.length === 0) return null;
  return [...fabs].sort((a, b) => b.priority - a.priority || a.order - b.order)[0];
}

/* ------------------------------------------------------------------ */
/* Scroll helpers (document scroller only; inner carousels are ignored). */
/* ------------------------------------------------------------------ */

/** One listener and one position read per frame for everybody: reading it on every scroll event made phones redo styles each time. */
const scrollReaders = new Set<(y: number) => void>();
let scrollFrame = 0;
function readScroll() {
  scrollFrame = 0;
  const y = window.scrollY;
  scrollReaders.forEach((read) => read(y));
}
const onPageScroll = () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(readScroll); };
export function onScrollFrame(read: (y: number) => void): () => void {
  if (scrollReaders.size === 0) window.addEventListener("scroll", onPageScroll, { passive: true });
  scrollReaders.add(read);
  return () => {
    scrollReaders.delete(read);
    if (scrollReaders.size > 0) return;
    window.removeEventListener("scroll", onPageScroll);
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
  };
}

/** "down" while the page is being scrolled down past 24px, else "up". */
export function useScrollDirection(enabled: boolean): "up" | "down" {
  const [dir, setDir] = useState<"up" | "down">("up");
  useEffect(() => {
    if (!enabled) return;
    let last = window.scrollY;
    return onScrollFrame((y) => {
      if (Math.abs(y - last) < 6) return;
      setDir(y > last && y > 24 ? "down" : "up");
      last = y;
    });
  }, [enabled]);
  return dir;
}

/** True once the document has scrolled more than `threshold` px. */
export function useScrolled(enabled: boolean, threshold = 4): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    setScrolled(window.scrollY > threshold);
    return onScrollFrame((y) => setScrolled(y > threshold));
  }, [enabled, threshold]);
  return scrolled;
}

/* ------------------------------------------------------------------ */

const SHORT_LABELS: Record<string, string> = {
  "Uniform Manager": "Uniform",
  "Sales & Marketing": "Sales",
  "Staff Attendance": "Staff",
  "Control Center": "Control",
  "My Dashboard": "Home",
  Dashboard: "Home",
  "Case Desk": "Cases",
  Organizations: "Orgs",
  "My Attendance": "Attendance",
  "My Uniform": "Uniform",
};

/** Bottom navigation labels must fit one short line (Material 3: 12px label). */
export function shortNavLabel(label: string): string {
  if (SHORT_LABELS[label]) return SHORT_LABELS[label];
  const plain = label.replace(/^My\s+/i, "");
  return plain.length > 11 ? plain.split(/\s+/)[0] : plain;
}

/** "Add new client register" → "Add client"-style short FAB label. */
export function shortFabLabel(text: string): string {
  const clean = text
    .replace(/\s+/g, " ")
    .replace(/^\+\s*/, "")
    .trim();
  if (clean.length <= 18) return clean;
  return clean.split(" ").slice(0, 2).join(" ");
}
