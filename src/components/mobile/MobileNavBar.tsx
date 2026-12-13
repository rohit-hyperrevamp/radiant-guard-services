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
}: {
  items: NavBarItem[];
  onMore: () => void;
  moreActive?: boolean;
  hideMore?: boolean;
}) {
  const t = useT();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => setTarget(document.body), []);
  const primary = items.slice(0, hideMore ? 5 : 4);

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
      <div className="mx-auto grid h-full w-full grid-flow-col auto-cols-fr">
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
              className="min-w-0 outline-none"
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
            aria-label="More"
            aria-expanded={Boolean(moreActive)}
            className="min-w-0 outline-none"
          >
            {cell(t("More"), LayoutGrid, Boolean(moreActive))}
          </button>
        )}
      </div>
    </nav>
  );
  return target ? createPortal(nav, target) : null;
}
