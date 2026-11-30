import * as React from "react";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * HeroTile — the unified page hero used across every admin page.
 * Mirrors the dashboard "Leadership snapshot" tile.
 *
 *  ┌────────────────────────────────────────────────────────┐
 *  │ ◦ EYEBROW                            [right slot]      │
 *  │ Big Title       chip / subtitle                        │
 *  │ optional description line                              │
 *  └────────────────────────────────────────────────────────┘
 */
export interface HeroTileProps {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  chip?: React.ReactNode;
  description?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
  icon?: React.ComponentType<{ className?: string }>;
}

export function HeroTile({
  eyebrow,
  title,
  subtitle,
  chip,
  description,
  right,
  className,
  icon: Icon = Sparkles,
}: HeroTileProps) {
  void Icon;
  return (
    <div
      className={cn(
        // Reference page header: title straight on the grey panel, breadcrumb underneath,
        // actions on the right. Mobile keeps a compact glass bar.
        "mobile-glass-surface relative px-3 py-2.5 sm:px-1 sm:py-1",
        className,
      )}
    >
      <div className="relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate font-display text-[22px] font-medium leading-tight tracking-[-0.02em] text-foreground sm:text-[30px]">
              {title}
            </h1>
            {chip && (
              <span className="inline-flex items-center rounded-full bg-ink px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-foreground">
                {chip}
              </span>
            )}
          </div>
          {(eyebrow || subtitle) && (
            <nav aria-label="Breadcrumb" className="mt-1.5 hidden items-center gap-1.5 text-[13px] text-muted-foreground sm:flex">
              {eyebrow && <span>{eyebrow}</span>}
              {eyebrow && subtitle && <span aria-hidden>›</span>}
              {subtitle && <span className="text-foreground/70">{subtitle}</span>}
            </nav>
          )}
          {description && !subtitle && (
            <p className="mt-1 hidden max-w-2xl text-[13px] leading-snug text-muted-foreground sm:block">{description}</p>
          )}
        </div>
        {right && <div className="scrollbar-hide flex shrink-0 items-center gap-2 overflow-x-auto sm:flex-wrap">{right}</div>}
      </div>
    </div>
  );
}

