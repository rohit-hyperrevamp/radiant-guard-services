import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Plus } from "lucide-react";
import { PageFlag } from "@/components/PageFlag";
import { pickFab, useChrome, useScrollDirection, type FabEntry } from "./mobile-app";

/** Create actions the page offers, best first, one per label (PageHeader and RegisterCard may both find "Add"). */
function fabActions(fabs: FabEntry[]): FabEntry[] {
  const seen = new Set<string>();
  return [...fabs]
    .sort((a, b) => b.priority - a.priority || a.order - b.order)
    .filter((f) => {
      const k = f.label.trim().toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/**
 * Floating action button above the dock (owner 16-Dec):
 * - a page's own action with its own icon (Log in / Log out, Scan attendance) stays a labelled pill;
 * - "create" actions show as one compact "+" — one action runs at once; several open a speed dial
 *   (blurred backdrop, actions spring up with their names, "+" turns into "×").
 */
export function MobileFab() {
  const { fabs } = useChrome();
  const fab = pickFab(fabs);
  const dir = useScrollDirection(Boolean(fab));
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => setTarget(document.body), []);

  useEffect(() => {
    const root = document.documentElement;
    if (fab) root.setAttribute("data-has-fab", "");
    else root.removeAttribute("data-has-fab");
    return () => root.removeAttribute("data-has-fab");
  }, [fab]);

  // A "+" icon is a create action too; only a page's own symbol (Log in, Scan) keeps a labelled pill.
  const isCreate = (f: FabEntry) => !f.icon || f.icon === Plus;
  const named = Boolean(fab) && !isCreate(fab!);
  const actions = named ? [] : fabActions(fabs.filter(isCreate));
  const dial = actions.length > 1;

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.setAttribute("data-fab-open", "");
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { root.removeAttribute("data-fab-open"); window.removeEventListener("keydown", onKey); };
  }, [open]);
  useEffect(() => { if (!dial) setOpen(false); }, [dial]);

  if (!fab) return null;

  if (named) {
    const Icon = fab.icon ?? Plus;
    return (
      <button
        type="button"
        data-m3-fab
        data-no-pill
        data-round={fab.round ? "" : undefined}
        data-collapsed={!fab.round && dir === "down" ? "true" : "false"}
        aria-label={fab.label}
        disabled={fab.disabled}
        onClick={() => fab.onClick()}
        className="fixed z-40 flex h-14 items-center justify-center gap-3 overflow-hidden bg-accent text-accent-foreground outline-none focus-visible:ring-4 focus-visible:ring-accent/30 disabled:opacity-50"
      >
        {fab.round ? <PageFlag name="data-fab-round" /> : null}
        <Icon className="h-6 w-6 shrink-0" strokeWidth={2.25} />
        <span data-m3-fab-label className="whitespace-nowrap text-[15px] font-medium leading-none">
          {fab.label}
        </span>
      </button>
    );
  }

  const run = (f: FabEntry) => {
    setOpen(false);
    // Let the dial close before the page opens its form.
    setTimeout(() => f.onClick(), 120);
  };

  const button = (
    <button
      type="button"
      data-m3-fab
      data-fab-compact
      data-no-pill
      data-open={open ? "true" : "false"}
      aria-label={dial ? (open ? "Close" : "Create") : fab.label}
      aria-expanded={dial ? open : undefined}
      title={dial ? undefined : fab.label}
      disabled={!dial && fab.disabled}
      onClick={() => (dial ? setOpen((o) => !o) : fab.onClick())}
      className="fixed z-[61] grid h-14 w-14 place-items-center overflow-hidden bg-accent text-accent-foreground outline-none focus-visible:ring-4 focus-visible:ring-accent/30 disabled:opacity-50"
    >
      <Plus data-fab-plus className="h-6 w-6" strokeWidth={2.4} />
    </button>
  );

  const dialLayer = dial && target
    ? createPortal(
        <div data-fab-dial data-open={open ? "true" : "false"} aria-hidden={!open}>
          <button type="button" data-fab-scrim tabIndex={-1} aria-label="Close" onClick={() => setOpen(false)} />
          <ul data-fab-items role="menu" data-state={open ? "open" : "closed"} aria-label="Create">
            {actions.map((f, i) => (
              <li key={f.id} style={{ ["--d" as string]: `${(actions.length - 1 - i) * 35}ms` }}>
                <button type="button" role="menuitem" data-no-pill disabled={f.disabled} tabIndex={open ? 0 : -1} onClick={() => run(f)}>
                  <span data-fab-item-label>{f.label}</span>
                  <span data-fab-item-icon aria-hidden><Plus className="h-5 w-5" strokeWidth={2.2} /></span>
                </button>
              </li>
            ))}
          </ul>
        </div>,
        target,
      )
    : null;

  return (
    <>
      {dialLayer}
      {button}
    </>
  );
}

