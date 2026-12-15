import { useEffect, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { LayoutGrid } from "lucide-react";
import { useT } from "@/lib/i18n";
import { shortNavLabel } from "./mobile-app";

export type NavBarItem = {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  to?: string;
  active?: boolean;
};

/**
 * Material 3 navigation bar: up to 4 destinations (+ "More"), pill indicator behind
 * the active icon, one-line labels, edge to edge with the home-indicator inset.
 * Keeps `data-bottom-nav` so existing dock-clearance rules still apply.
 */
export function MobileNavBar({
  items,
  onMore,
  moreActive,
  hideMore = false,
  moreAs,
}: {
  items: NavBarItem[];
  onMore: () => void;
  moreActive?: boolean;
  hideMore?: boolean;
  /** Replace the "More" cell's label/icon (guards: "Help"). */
  moreAs?: { label: string; icon: typeof LayoutGrid };
}) {
  const t = useT();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => setTarget(document.body), []);
  const primary = items.slice(0, hideMore ? 5 : 4);
  const count = primary.filter((it) => it.to).length + (hideMore ? 0 : 1);
  const activeIdx = moreActive && !hideMore ? count - 1 : primary.filter((it) => it.to).findIndex((it) => it.active);

  // Page motion direction for the next screen: back (browser/app back), tab (dock), else forward.
  useEffect(() => {
    const root = document.documentElement;
    let t: ReturnType<typeof setTimeout> | undefined;
    const set = (dir: string) => {
      root.dataset.navDir = dir;
      if (t) clearTimeout(t);
      t = setTimeout(() => { root.dataset.navDir = "forward"; }, 700);
    };
    const onPop = () => set("back");
    window.addEventListener("popstate", onPop);
    root.dataset.navDir = "forward";
    return () => { window.removeEventListener("popstate", onPop); if (t) clearTimeout(t); };
  }, []);

  // The dock tucks away while reading down a page and returns on the first scroll up.
  useEffect(() => {
    const root = document.documentElement;
    let last = 0;
    let ticking = false;
    const read = (e: Event) => {
      const el = e.target instanceof HTMLElement ? e.target : document.scrollingElement;
      if (!el || (el !== document.scrollingElement && !el.matches?.("main[data-admin-scroll]"))) return;
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const y = (el as HTMLElement).scrollTop;
        const dy = y - last;
        if (y < 80 || dy < -6) delete root.dataset.dockHidden;
        else if (dy > 10) root.dataset.dockHidden = "true";
        last = y;
      });
    };
    document.addEventListener("scroll", read, { capture: true, passive: true });
    return () => { document.removeEventListener("scroll", read, { capture: true }); delete root.dataset.dockHidden; };
  }, []);
  const markTab = () => {
    const root = document.documentElement;
    root.dataset.navDir = "tab";
    setTimeout(() => { if (root.dataset.navDir === "tab") root.dataset.navDir = "forward"; }, 700);
  };

  const cell = (label: string, Icon: NavBarItem["icon"], active: boolean) => (
    <span className="flex h-full min-w-0 flex-col items-center justify-center gap-1">
      <span
        data-m3-indicator
        data-active={active ? "true" : "false"}
        className="grid h-8 w-16 place-items-center rounded-full"
      >
        <Icon className="h-6 w-6" strokeWidth={active ? 2.25 : 1.9} />
      </span>
      <span
        data-m3-label
        className="block max-w-full truncate px-1 text-center text-[12px] leading-4"
      >
        {label}
      </span>
    </span>
  );

  const nav = (
    <nav aria-label="Primary" data-bottom-nav data-m3-nav data-glass="dock">
      <div className="relative mx-auto grid h-full w-full grid-flow-col auto-cols-fr">
        <span
          aria-hidden
          data-dock-lens
          data-on={activeIdx >= 0 ? "true" : "false"}
          style={{ ["--i" as string]: Math.max(0, activeIdx), ["--n" as string]: Math.max(1, count) }}
        />
        {primary.map((it) => {
          const active = Boolean(it.active) && !moreActive;
          const label = t(shortNavLabel(it.label));
          return it.to ? (
            <Link
              key={it.key}
              to={it.to}
              aria-current={active ? "page" : undefined}
              aria-label={t(it.label)}
              data-m3-dest
              onClick={markTab}
              className="relative z-[1] min-w-0 outline-none"
            >
              {cell(label, it.icon, active)}
            </Link>
          ) : null;
        })}
        {!hideMore && (
          <button
            type="button"
            data-m3-dest
            data-no-pill
            onClick={onMore}
            aria-label={moreAs ? t(moreAs.label) : "More"}
            aria-expanded={moreAs ? undefined : Boolean(moreActive)}
            className="relative z-[1] min-w-0 outline-none"
          >
            {cell(t(moreAs?.label ?? "More"), moreAs?.icon ?? LayoutGrid, Boolean(moreActive))}
          </button>
        )}
      </div>
    </nav>
  );
  return target ? createPortal(nav, target) : null;
}
