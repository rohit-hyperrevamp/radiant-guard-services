import { useEffect } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { pickFab, useChrome, useScrollDirection } from "./mobile-app";

/**
 * Material 3 extended FAB, bottom-right above the navigation bar. Shows the page's
 * primary action (PageHeader primaryAction, or the detected "Add …" button) and
 * shrinks to the icon while scrolling down.
 */
export function MobileFab() {
  const { fabs } = useChrome();
  const fab = pickFab(fabs);
  const dir = useScrollDirection(Boolean(fab));

  useEffect(() => {
    const root = document.documentElement;
    if (fab) root.setAttribute("data-has-fab", "");
    else root.removeAttribute("data-has-fab");
    return () => root.removeAttribute("data-has-fab");
  }, [fab]);

  if (!fab) return null;
  const Icon = fab.icon ?? Plus;
  const collapsed = dir === "down";
  return (
    <button
      type="button"
      data-m3-fab
      data-no-pill
      data-collapsed={collapsed ? "true" : "false"}
      aria-label={fab.label}
      disabled={fab.disabled}
      onClick={() => fab.onClick()}
      className={cn(
        "fixed z-40 flex h-14 items-center justify-center gap-3 overflow-hidden bg-accent text-accent-foreground outline-none",
        "focus-visible:ring-4 focus-visible:ring-accent/30 disabled:opacity-50",
      )}
    >
      <Icon className="h-6 w-6 shrink-0" strokeWidth={2.25} />
      <span data-m3-fab-label className="whitespace-nowrap text-[15px] font-medium leading-none">
        {fab.label}
      </span>
    </button>
  );
}
