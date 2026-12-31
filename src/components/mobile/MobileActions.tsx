import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { chrome, pickFab, shortFabLabel, useChrome, type FabIcon } from "./mobile-app";

/** Text that marks the page's primary "create" action (shown as the FAB on phones). */
const PRIMARY_TEXT = /^(\+\s*)?(add|new|create|raise|schedule|invite)\b/i;
/** Elements that must stay on screen (period pickers, selects, tabs) — never hide them in ⋯. */
const CONTROL_SELECTOR =
  'input:not([type="hidden"]), select, textarea, [role="combobox"], [data-slot="select-trigger"], [role="tablist"], [role="switch"]';

function labelOf(el: HTMLElement): string {
  return (el.textContent || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
}

function isPrimaryCandidate(el: HTMLElement): boolean {
  if (el.closest("[data-fab-ignore]")) return false;
  if (el.hasAttribute("data-primary-action")) return true;
  const popup = el.getAttribute("aria-haspopup");
  // Menu triggers open on pointerdown and need a visible anchor — never proxy them.
  if (popup === "menu" || popup === "listbox" || popup === "true") return false;
  const variant = el.getAttribute("data-variant");
  if (variant && variant !== "default" && variant !== "ink") return false;
  if (el.getAttribute("data-icon-only") === "true") return false;
  return PRIMARY_TEXT.test(labelOf(el));
}

/**
 * Phone treatment of a header's `actions` node, used by PageHeader and RegisterCard:
 * - the first "Add / New / Create" filled button becomes the floating action button
 *   (it stays mounted here, hidden; the FAB clicks it, so page handlers are untouched);
 * - the remaining buttons go into a tray opened from a "⋯" toggle;
 * - actions that contain live controls (month picker, select, tabs) stay inline instead.
 * Everything remains mounted while the tray is closed, so dialogs opened from an
 * action keep their state.
 */
export function useMobileActions(
  actions: ReactNode,
  {
    enabled,
    priority,
    detect = true,
    label = "More actions",
  }: { enabled: boolean; priority: number; detect?: boolean; label?: string },
) {
  const trayRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"menu" | "inline">("menu");
  const [rest, setRest] = useState(0);
  const [fab, setFab] = useState<{ el: HTMLElement; label: string; disabled: boolean } | null>(
    null,
  );
  const fabEl = useRef<HTMLElement | null>(null);
  fabEl.current = fab?.el ?? null;

  const has = Boolean(actions) && enabled;

  useLayoutEffect(() => {
    if (!has) {
      setFab(null);
      return;
    }
    const tray = trayRef.current;
    if (!tray) return;
    const scan = () => {
      const controls = tray.querySelector(CONTROL_SELECTOR);
      setMode(controls ? "inline" : "menu");
      const clickable = Array.from(tray.querySelectorAll<HTMLElement>("button, a[href]")).filter(
        (el) => !el.closest("[role='dialog']"),
      );
      const src = controls || !detect ? null : (clickable.find(isPrimaryCandidate) ?? null);
      tray.querySelectorAll<HTMLElement>("[data-fab-source]").forEach((el) => {
        if (el !== src) el.removeAttribute("data-fab-source");
      });
      if (src && !src.hasAttribute("data-fab-source")) src.setAttribute("data-fab-source", "");
      setRest(clickable.filter((el) => el !== src).length);
      setFab((prev) => {
        if (!src) return null;
        const next = {
          el: src,
          label: shortFabLabel(labelOf(src)),
          disabled:
            (src as HTMLButtonElement).disabled || src.getAttribute("aria-disabled") === "true",
        };
        return prev &&
          prev.el === next.el &&
          prev.label === next.label &&
          prev.disabled === next.disabled
          ? prev
          : next;
      });
    };
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(tray, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["disabled", "aria-disabled", "data-variant"],
    });
    return () => mo.disconnect();
  }, [has, detect]);

  const proxyClick = useCallback(() => fabEl.current?.click(), []);
  // Only the source of the FAB actually on screen is hidden; a lower-priority one
  // (e.g. RegisterCard's when PageHeader also has an "Add") stays in its tray.
  const { fabs } = useChrome();
  const shown = Boolean(fab) && pickFab(fabs)?.id === `detected-${id}`;
  useEffect(() => {
    const el = fab?.el;
    if (!el) return;
    el.toggleAttribute("data-fab-shown", shown);
    return () => el.removeAttribute("data-fab-shown");
  }, [fab, shown]);

  useEffect(() => {
    const fabId = `detected-${id}`;
    if (!has || !fab) {
      chrome.removeFab(fabId);
      return;
    }
    chrome.setFab({
      id: fabId,
      label: fab.label,
      icon: Plus as FabIcon,
      onClick: proxyClick,
      disabled: fab.disabled,
      priority,
    });
    return () => chrome.removeFab(fabId);
  }, [has, fab, id, priority, proxyClick]);

  if (!has) return { toggle: null, tray: null, open: false };

  const trayCount = rest + (fab && !shown ? 1 : 0);
  const showToggle = mode === "menu" && trayCount > 0;
  const toggle = showToggle ? (
    <button
      type="button"
      data-no-pill
      aria-label={label}
      aria-expanded={open}
      onClick={() => setOpen((v) => !v)}
      className={cn(
        "grid h-12 w-12 shrink-0 place-items-center rounded-full text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        open ? "bg-brand-soft text-accent" : "hover:bg-secondary active:bg-secondary",
      )}
    >
      <MoreHorizontal className="h-5 w-5" />
    </button>
  ) : null;

  const tray = (
    <div
      ref={trayRef}
      data-m3-tray
      data-mode={mode}
      data-open={open ? "true" : "false"}
      data-empty={trayCount === 0 ? "true" : "false"}
      onClick={(e) => {
        if (mode !== "menu") return;
        const hit = (e.target as HTMLElement).closest<HTMLElement>("button, a[href]");
        if (!hit) return;
        const popup = hit.getAttribute("aria-haspopup");
        if (popup === "menu" || popup === "listbox" || popup === "true") return;
        // Close after the action's own handler ran; the content stays mounted (hidden).
        window.setTimeout(() => setOpen(false), 0);
      }}
    >
      {actions}
    </div>
  );

  return { toggle, tray, open };
}

/** Registers an explicit PageHeader `primaryAction` as the phone FAB. */
export function useExplicitFab(
  action: { label: string; icon?: FabIcon; onClick: () => void; disabled?: boolean; round?: boolean } | undefined,
  enabled: boolean,
) {
  const id = useId();
  const latest = useRef(action?.onClick);
  latest.current = action?.onClick;
  const click = useCallback(() => latest.current?.(), []);
  const label = action?.label;
  const icon = action?.icon;
  const disabled = action?.disabled;
  const round = action?.round;
  useEffect(() => {
    const fabId = `explicit-${id}`;
    if (!enabled || !label) {
      chrome.removeFab(fabId);
      return;
    }
    chrome.setFab({
      id: fabId,
      label: shortFabLabel(label),
      icon,
      onClick: click,
      disabled,
      round,
      priority: 3,
    });
    return () => chrome.removeFab(fabId);
  }, [enabled, label, icon, disabled, round, click, id]);
}
