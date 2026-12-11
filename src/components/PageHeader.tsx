import { Children, cloneElement, Fragment, isValidElement, useEffect, useId, useRef, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { chrome, useMobileApp } from "@/components/mobile/mobile-app";
import { useExplicitFab, useMobileActions } from "@/components/mobile/MobileActions";
import { TileNumber } from "@/components/TileNumber";
import {
  Activity,
  AlertTriangle,
  Archive,
  Building2,
  CheckCircle2,
  Clock3,
  FileText,
  Layers3,
  MapPin,
  Package,
  Plus,
  ReceiptText,
  ShieldCheck,
  Users,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ACCENT_CHIP,
  accentFromKey,
  accentFromTone,
  type Accent,
} from "@/components/tile-theme";

export type Crumb = { label: string; to?: string };

/** The page's main create action: a header button on desktop, the floating action button on phones. */
export type PrimaryAction = {
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
};

export function PageHeader({
  title,
  description,
  actions,
  primaryAction,
  icon: Icon,
  eyebrow,
  kpis,
  crumbs,
  className,
}: {
  title: string;
  description?: string;
  /** Breadcrumb trail shown under the title on desktop ("Overview › All Reports"). */
  crumbs?: Crumb[];
  actions?: React.ReactNode;
  /** Optional main action (e.g. "Add client"). Desktop: last header button. Phones: extended FAB. */
  primaryAction?: PrimaryAction;
  icon?: LucideIcon;
  eyebrow?: string;
  /** Optional KPI/stat row rendered below the title inside the hero */
  kpis?: React.ReactNode;
  className?: string;
}) {
  const mobile = useMobileApp();
  const { toggle, tray } = useMobileActions(actions, { enabled: mobile, priority: 2, detect: !primaryAction });
  useExplicitFab(primaryAction, mobile);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const owner = useId();

  // Phones: hand the title to the top app bar, which shows it once the large title scrolls away.
  useEffect(() => {
    if (!mobile) return;
    chrome.setTitle(owner, title);
    return () => chrome.clearTitle(owner);
  }, [mobile, owner, title]);
  useEffect(() => {
    const el = titleRef.current;
    if (!mobile || !el || typeof IntersectionObserver === "undefined") return;
    const bar = document.querySelector("header[data-m3-appbar]")?.getBoundingClientRect().bottom ?? 64;
    const io = new IntersectionObserver(
      ([entry]) => chrome.setTitleCollapsed(owner, !entry.isIntersecting && entry.boundingClientRect.top < bar + 1),
      { rootMargin: `-${Math.round(bar)}px 0px 0px 0px`, threshold: 0 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [mobile, owner]);

  if (mobile) {
    return (
      <div data-m3-page-header className={cn("relative mb-4", className)}>
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1 pt-1">
            <h1
              ref={titleRef}
              className="font-display text-[28px] font-medium leading-[1.15] tracking-[-0.02em] text-foreground"
            >
              {title}
            </h1>
            {description && (
              <p className="mt-1 truncate text-[14px] leading-5 text-muted-foreground">{description}</p>
            )}
          </div>
          {toggle && <div className="-mr-2 shrink-0">{toggle}</div>}
        </div>
        {tray}
        {kpis && <div data-m3-kpis className="mt-4">{withHeroTiles(kpis)}</div>}
      </div>
    );
  }

  const PrimaryIcon = primaryAction?.icon ?? Plus;
  return (
    <div
      className={cn("relative mb-2 pt-[env(safe-area-inset-top,0px)] sm:mb-5 sm:pt-0", className)}
    >
      {/* Mobile: compact glass bar. Desktop: large title straight on the canvas (no box), pill actions on the right. */}
      <div className="relative px-1 pb-1 pt-1">
        <div className="relative flex min-w-0 flex-col gap-2.5 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-4">
          <div className="flex min-w-0 items-center gap-2.5 sm:items-start sm:gap-3">
            {Icon && (
              <div className="mt-0.5 shrink-0 sm:hidden">
                <div className="grid h-8 w-8 place-items-center rounded-full bg-accent/10 text-accent sm:h-12 sm:w-12 sm:bg-card sm:text-foreground">
                  <Icon className="h-4.5 w-4.5 sm:h-[19px] sm:w-[19px]" />
                </div>
              </div>
            )}
            <div className="min-w-0">
              {eyebrow && (
                <div className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-accent sm:hidden">
                  {eyebrow}
                </div>
              )}
              <h1 className="font-display text-[20px] font-medium leading-tight tracking-[-0.025em] text-foreground sm:truncate sm:text-[30px] sm:leading-[1.1]">
                {title}
              </h1>
              {crumbs && dedupeCrumbs([...crumbs, { label: title }]).length > 1 && (
                <nav aria-label="Breadcrumb" className="mt-1.5 hidden items-center gap-1.5 text-[13px] text-muted-foreground sm:flex">
                  {dedupeCrumbs([...crumbs, { label: title }]).map((c, i, all) => (
                    <span key={`${c.label}-${i}`} className="flex items-center gap-1.5">
                      {c.to ? (
                        <a href={c.to} className="hover:text-foreground">{c.label}</a>
                      ) : (
                        <span className={i === all.length - 1 ? "text-foreground/70" : undefined}>{c.label}</span>
                      )}
                      {i < all.length - 1 && <span aria-hidden>›</span>}
                    </span>
                  ))}
                </nav>
              )}
              {description && (
                <p className="mt-1 hidden max-w-2xl text-[14px] leading-snug text-muted-foreground sm:block">
                  {description}
                </p>
              )}
            </div>
          </div>
          {(actions || primaryAction) && (
            <div className="page-header-actions flex min-w-0 flex-wrap items-center gap-2 self-start sm:justify-end [&>*]:h-10 [&>*]:shrink-0">
              {actions}
              {primaryAction && (
                <Button type="button" className="rounded-full" onClick={primaryAction.onClick} disabled={primaryAction.disabled}>
                  <PrimaryIcon className="mr-1.5 h-4 w-4" />
                  {primaryAction.label}
                </Button>
              )}
            </div>
          )}
        </div>

        {kpis && (
          <div className="relative mt-3 grid grid-cols-2 gap-2 sm:mt-5 sm:gap-3 lg:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] [&>*]:min-w-0 max-lg:[&>*:last-child:nth-child(odd)]:col-span-2">
            {withHeroTiles(kpis)}
          </div>
        )}
      </div>
    </div>
  );
}

/** "Organizations › Organizations › Organizations" → "Organizations": drop repeated neighbours. */
function dedupeCrumbs(crumbs: Crumb[]): Crumb[] {
  return crumbs.filter((c, i) => i === 0 || c.label.trim().toLowerCase() !== crumbs[i - 1].label.trim().toLowerCase());
}

/** Same tile set as the Attendance and Dashboard pages: ink hero, blue hero, then plain tiles. */
function withHeroTiles(kpis: ReactNode): ReactNode {
  const flat: ReactNode[] = [];
  Children.forEach(kpis, (child) => {
    if (isValidElement(child) && child.type === Fragment) Children.forEach((child.props as { children?: ReactNode }).children, (c) => flat.push(c));
    else flat.push(child);
  });
  let stat = 0;
  return flat.map((child, i) => {
    if (!isValidElement(child) || child.type !== PageStat) return child;
    const hero = stat === 0 ? "ink" : stat === 1 && flat.length > 2 ? "brand" : undefined;
    stat += 1;
    const el = child as ReactElement<{ hero?: "ink" | "brand" }>;
    return cloneElement(el, { key: el.key ?? i, hero: el.props.hero ?? hero });
  });
}

const HERO_VARS = {
  "--foreground": "oklch(0.99 0 0)",
  "--muted-foreground": "oklch(1 0 0 / 0.68)",
  "--card": "oklch(1 0 0 / 0.14)",
  "--border": "oklch(1 0 0 / 0.18)",
} as CSSProperties;

/**
 * Compact stat pill used inside <PageHeader kpis={...}>.
 */
export function PageStat({
  label,
  value,
  tone = "default",
  icon: Icon,
  trend,
  onClick,
  active,
  sub,
  accent,
  hero,
}: {
  /** Set by PageHeader for the first two tiles (ink / blue hero). */
  hero?: "ink" | "brand";
  label: string;
  value: React.ReactNode;
  tone?: "default" | "accent" | "success" | "warning" | "destructive";
  icon?: LucideIcon;
  trend?: { delta: string; direction?: "up" | "down" | "flat" };
  onClick?: () => void;
  active?: boolean;
  sub?: string;
  accent?: Accent;
}) {
  const resolvedAccent: Accent = accent ?? accentFromTone(tone) ?? accentFromKey(label);
  const ResolvedIcon = Icon ?? iconForStatLabel(label);
  const trendCls =
    trend?.direction === "down"
      ? "text-rose-700 bg-rose-500/15 ring-rose-500/25"
      : trend?.direction === "flat"
        ? "text-muted-foreground bg-card/70 ring-border"
        : "text-emerald-700 bg-emerald-500/15 ring-emerald-500/25";
  const Wrapper: React.ElementType = onClick ? "button" : "div";
  return (
    <Wrapper
      {...(onClick ? { type: "button", onClick } : {})}
      style={hero ? HERO_VARS : undefined}
      className={cn(
        "dashboard-summary-tile group relative flex h-[112px] w-full min-w-0 flex-col overflow-hidden rounded-[22px] p-3 text-left transition-all duration-200 hover:-translate-y-0.5 sm:h-[128px] sm:p-5",
        hero === "ink" ? "glass-ink" : hero === "brand" ? "glass-brand" : "tile",
        onClick && "cursor-pointer",
        active && (hero ? "ring-2 ring-inset ring-white/45" : "ring-2 ring-accent/40"),
      )}
    >
      {hero && (
        <span aria-hidden className="pointer-events-none absolute inset-0">
          <span className="absolute -right-12 -top-14 h-44 w-44 rounded-full bg-gradient-to-br from-white/25 via-white/5 to-transparent" />
          <span className="absolute right-10 top-12 h-24 w-24 rotate-12 rounded-[26px] bg-gradient-to-br from-white/20 to-white/[0.03]" />
        </span>
      )}
      <div className="relative flex items-start justify-between gap-2">
        <div className="min-w-0">
          <TileNumber
            variant="label"
            className="dashboard-tile-title font-display text-[12px] font-medium leading-tight text-foreground sm:text-[15px]"
          >
            {label}
          </TileNumber>
          {sub && (
            <div className="mt-0.5 hidden truncate text-[11.5px] text-muted-foreground sm:block">
              {sub}
            </div>
          )}
        </div>
        {trend && (
          <span
            className={cn(
              "shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset tabular-nums",
              trendCls,
            )}
          >
            {trend.delta}
          </span>
        )}
      </div>
      <div className="relative mt-auto flex items-end justify-between gap-2">
        <TileNumber className="min-w-0 whitespace-nowrap font-display text-[26px] font-medium leading-none tabular-nums text-foreground sm:text-[40px]">
          {value}
        </TileNumber>
        <span
          className={cn(
            "grid h-7 w-7 shrink-0 place-items-center rounded-full ring-1 ring-inset sm:h-9 sm:w-9",
            hero ? "bg-white text-neutral-900 ring-transparent" : ACCENT_CHIP[resolvedAccent],
          )}
        >
          <ResolvedIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        </span>
      </div>
    </Wrapper>
  );
}

function iconForStatLabel(label: string): LucideIcon {
  const value = label.toLowerCase();
  if (value.includes("organization") || value.includes("branch")) return Building2;
  if (value.includes("client") || value.includes("unit") || value.includes("site")) return MapPin;
  if (value.includes("employee") || value.includes("candidate") || value.includes("people"))
    return Users;
  if (value.includes("active") || value.includes("approved") || value.includes("complete"))
    return CheckCircle2;
  if (
    value.includes("inactive") ||
    value.includes("expired") ||
    value.includes("lost") ||
    value.includes("reject")
  )
    return XCircle;
  if (value.includes("pending") || value.includes("renewal") || value.includes("open"))
    return Clock3;
  if (value.includes("invoice") || value.includes("tax") || value.includes("billing"))
    return ReceiptText;
  if (value.includes("stock") || value.includes("item") || value.includes("asset")) return Package;
  if (value.includes("state") || value.includes("region") || value.includes("location"))
    return MapPin;
  if (value.includes("security") || value.includes("guard")) return ShieldCheck;
  if (value.includes("document") || value.includes("contract")) return FileText;
  if (value.includes("alert") || value.includes("due")) return AlertTriangle;
  if (value.includes("archive")) return Archive;
  if (value.includes("layer") || value.includes("category")) return Layers3;
  return Activity;
}

export function ComingSoonCard({
  icon: Icon,
  title,
  message,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  message: string;
}) {
  return (
    <div className="glass rounded-2xl p-10 text-center sm:p-14">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/15 text-accent">
        <Icon className="h-7 w-7" />
      </div>
      <h2 className="mt-5 font-display text-xl tracking-tight text-foreground">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{message}</p>
      <span className="mt-5 inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-[11px] uppercase tracking-[0.2em] text-accent">
        Coming soon
      </span>
    </div>
  );
}
