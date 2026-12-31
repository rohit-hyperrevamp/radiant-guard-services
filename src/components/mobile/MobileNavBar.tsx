import { PageFlag } from "@/components/PageFlag";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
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
  /** Small mark beside the icon, e.g. a night route waiting. */
  badge?: ReactNode;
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
  loading = false,
}: {
  items: NavBarItem[];
  onMore: () => void;
  moreActive?: boolean;
  hideMore?: boolean;
  /** Replace the "More" cell's label/icon (guards: "Help"). */
  moreAs?: { label: string; icon: typeof LayoutGrid };
  /** The person's access is still being read: an empty dock of the same size, never a wrong set of buttons. */
  loading?: boolean;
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

  // The dock stays fixed in place (owner 16-Dec): it never hides while scrolling.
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

  if (loading) {
    const wait = <nav aria-label="Primary" aria-busy data-bottom-nav data-m3-nav data-glass="dock"><PageFlag name="data-has-dock" /></nav>;
    return target ? createPortal(wait, target) : wait;
  }

  const nav = (
    <nav aria-label="Primary" data-bottom-nav data-m3-nav data-glass="dock">
      <PageFlag name="data-has-dock" />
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
              // A page inside another entry's address must not light both.
              activeOptions={{ exact: true }}
              aria-current={active ? "page" : undefined}
              aria-label={t(it.label)}
              data-m3-dest
              onClick={markTab}
              className="relative z-[1] min-w-0 outline-none"
            >
              {cell(label, it.icon, active)}
              {it.badge}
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
