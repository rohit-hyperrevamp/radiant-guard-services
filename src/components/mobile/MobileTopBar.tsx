import { PageFlag } from "@/components/PageFlag";
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useChrome, useScrolled } from "./mobile-app";

/**
 * Material 3 small top app bar. Leading: logo (top-level screens) or back (detail screens).
 * The page title lives large in PageHeader; it slides into this bar once scrolled away.
 */
export function MobileTopBar({
  logoSrc,
  homeHref,
  showBack,
  onBack,
  fallbackTitle,
  trailing,
}: {
  logoSrc: string;
  homeHref: string;
  showBack: boolean;
  onBack: () => void;
  /** Used for the collapsed title when the page has no PageHeader. */
  fallbackTitle?: string;
  trailing: ReactNode;
}) {
  const { title, titleCollapsed } = useChrome();
  const scrolled = useScrolled(true);
  const shownTitle = title
    ? titleCollapsed
      ? title
      : null
    : scrolled
      ? (fallbackTitle ?? null)
      : null;

  return (
    <header
      data-app-header
      data-m3-appbar
      data-scrolled={scrolled ? "true" : "false"}
      className="sticky top-0 z-30"
    >
      <PageFlag name="data-has-appbar" />
      <div className="flex h-16 items-center gap-1 pl-1 pr-1">
        {showBack ? (
          <button
            type="button"
            data-no-pill
            onClick={onBack}
            aria-label="Back"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-secondary active:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-6 w-6" />
          </button>
        ) : (
          <Link
            to={homeHref}
            aria-label="Home"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={logoSrc} alt="Radiant" className="h-8 w-8 object-contain" />
          </Link>
        )}
        <div data-m3-appbar-text className="relative min-w-0 flex-1 overflow-hidden">
          <div
            data-m3-appbar-brand
            data-hidden={shownTitle ? "true" : "false"}
            aria-hidden={shownTitle ? true : undefined}
            className="overflow-hidden whitespace-nowrap font-display text-[18px] font-medium leading-tight text-foreground [text-overflow:clip]"
          >
            <span>{showBack ? "" : "Radiant"}</span>
          </div>
          <div
            data-m3-appbar-title
            data-shown={shownTitle ? "true" : "false"}
            className="absolute inset-0 flex items-center truncate font-display text-[20px] font-medium leading-tight tracking-[-0.01em] text-foreground"
          >
            <span className="truncate">{shownTitle}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center">{trailing}</div>
      </div>
    </header>
  );
}
