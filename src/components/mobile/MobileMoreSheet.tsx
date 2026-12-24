import { useDeferredValue, useMemo, useState, type ComponentType } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, CircleHelp, LogOut, Moon, Search, Sun } from "lucide-react";
import { useT } from "@/lib/i18n";
import { matchesSearch } from "@/lib/search-match";
import { cn } from "@/lib/utils";
import { MobileSheet } from "./MobileSheet";

type Icon = ComponentType<{ className?: string; strokeWidth?: number }>;

export type MoreLeaf = {
  key: string;
  label: string;
  icon: Icon;
  to: string;
  search?: Record<string, unknown>;
  active?: boolean;
};

export type MoreGroup = {
  key: string;
  label: string;
  icon: Icon;
  to?: string;
  active?: boolean;
  children?: MoreLeaf[];
};

export type MoreSection = { label: string; groups: MoreGroup[] };

/**
 * Full-height "More" sheet: every module the person can open, grouped like the
 * desktop sidebar, with search, their profile and sign-out.
 */
export function MobileMoreSheet({
  open,
  onOpenChange,
  sections,
  account,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sections: MoreSection[];
  account: {
    name: string;
    subtitle: string;
    photoUrl?: string | null;
    initials: string;
    isDark: boolean;
    onToggleTheme: () => void;
    onLogout: () => void;
  };
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query);
  const close = () => onOpenChange(false);

  const filtered = useMemo(() => {
    if (!q.trim()) return sections;
    return sections
      .map((s) => ({
        ...s,
        groups: s.groups
          .map((g) => {
            const groupHit = matchesSearch(q, [t(g.label), g.label, t(s.label)]);
            const kids = (g.children ?? []).filter(
              (c) => groupHit || matchesSearch(q, [t(c.label), c.label, t(g.label)]),
            );
            if (g.children?.length) return kids.length ? { ...g, children: kids } : null;
            return groupHit ? g : null;
          })
          .filter((g): g is MoreGroup => Boolean(g)),
      }))
      .filter((s) => s.groups.length > 0);
  }, [q, sections, t]);

  const row = (
    key: string,
    label: string,
    Ico: Icon,
    to: string,
    active?: boolean,
    search?: Record<string, unknown>,
    sub = false,
  ) => (
    <Link
      key={key}
      to={to}
      search={search as never}
      onClick={close}
      aria-current={active ? "page" : undefined}
      data-m3-more-row
      data-active={active ? "true" : "false"}
      className={cn("flex min-h-14 items-center gap-4 pr-3 outline-none", sub ? "pl-6" : "pl-4")}
    >
      <Ico className={cn("shrink-0", sub ? "h-5 w-5" : "h-6 w-6")} strokeWidth={1.9} />
      <span className="min-w-0 flex-1 truncate text-[15px] leading-5">{t(label)}</span>
      <ChevronRight className="h-4 w-4 shrink-0 opacity-40" />
    </Link>
  );

  return (
    <MobileSheet
      open={open}
      onOpenChange={(v) => {
        if (!v) setQuery("");
        onOpenChange(v);
      }}
      title={t("All modules")}
      full
      headerExtra={
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Search modules")}
            aria-label={t("Search modules")}
            type="search"
            data-m3-search-input
            className="h-12 w-full rounded-full border-0 bg-secondary pl-12 pr-4 text-[16px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-accent/40"
          />
        </div>
      }
    >
      {!q.trim() && (
        <Link
          to="/admin/profile"
          onClick={close}
          data-m3-more-card
          className="mb-5 flex items-center gap-4 p-4 outline-none"
        >
          <span className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full bg-brand-soft text-[14px] font-medium text-accent">
            {account.photoUrl ? (
              <img
                src={account.photoUrl}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              account.initials || "U"
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[16px] font-medium text-foreground">
              {account.name}
            </span>
            <span className="block truncate text-[13px] capitalize text-muted-foreground">
              {account.subtitle}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {filtered.length === 0 && (
        <p className="py-10 text-center text-[14px] text-muted-foreground">
          {t("No module matches")} “{q}”
        </p>
      )}

      {filtered.map((s) => (
        <section key={s.label} className="mb-5">
          <h3 className="px-4 pb-2 text-[13px] font-medium text-muted-foreground">{t(s.label)}</h3>
          <div data-m3-more-card className="overflow-hidden">
            {s.groups.map((g) =>
              g.children?.length ? (
                <div key={g.key} data-m3-more-group>
                  {g.to ? (
                    row(g.key, g.label, g.icon, g.to, g.active && !g.children.some((c) => c.active))
                  ) : (
                    <div className="flex min-h-12 items-center gap-4 pl-4 pr-3 pt-2 text-[13px] font-medium text-muted-foreground">
                      <g.icon className="h-5 w-5 shrink-0" strokeWidth={1.9} />
                      <span className="truncate">{t(g.label)}</span>
                    </div>
                  )}
                  {g.children.map((c) =>
                    row(`${g.key}:${c.key}`, c.label, c.icon, c.to, c.active, c.search, true),
                  )}
                </div>
              ) : g.to ? (
                row(g.key, g.label, g.icon, g.to, g.active)
              ) : null,
            )}
          </div>
        </section>
      ))}

      {!q.trim() && (
        <div data-m3-more-card className="mb-2 overflow-hidden">
          <button
            type="button"
            data-no-pill
            data-m3-more-row
            onClick={() => {
              close();
              window.dispatchEvent(new Event("radiant:help-open"));
            }}
            className="flex min-h-14 w-full items-center gap-4 pl-4 pr-3 text-left outline-none"
          >
            <CircleHelp className="h-6 w-6 shrink-0" strokeWidth={1.9} />
            <span className="flex-1 text-[15px]">{t("Help — find a training guide")}</span>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
          </button>
          <button
            type="button"
            data-no-pill
            data-m3-more-row
            onClick={account.onToggleTheme}
            className="flex min-h-14 w-full items-center gap-4 pl-4 pr-3 text-left outline-none"
          >
            {account.isDark ? (
              <Sun className="h-6 w-6 shrink-0" strokeWidth={1.9} />
            ) : (
              <Moon className="h-6 w-6 shrink-0" strokeWidth={1.9} />
            )}
            <span className="flex-1 text-[15px]">
              {account.isDark ? t("Light mode") : t("Dark mode")}
            </span>
          </button>
          <button
            type="button"
            data-no-pill
            data-m3-more-row
            onClick={() => {
              close();
              account.onLogout();
            }}
            className="flex min-h-14 w-full items-center gap-4 pl-4 pr-3 text-left text-destructive outline-none"
          >
            <LogOut className="h-6 w-6 shrink-0" strokeWidth={1.9} />
            <span className="flex-1 text-[15px]">{t("Log out of Radiant")}</span>
          </button>
        </div>
      )}
    </MobileSheet>
  );
}
