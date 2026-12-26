import { useId, useState, type ComponentType, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useMediaQuery } from "@/components/DashboardLazy";
import { cn } from "@/lib/utils";

const keyOf = (id: string) => `radiant.fold.${id}`;

function readOpen(id: string): boolean {
  try {
    return window.localStorage.getItem(keyOf(id)) === "1";
  } catch {
    return false;
  }
}

/**
 * Phones only (under 768px): cards a person rarely needs sit behind one row that opens on a tap, so the
 * daily work stays on the first screens. Closed cards are not mounted (nothing is fetched); the choice is
 * kept on the device. Wider screens show the cards as they are.
 */
export function PhoneFold({
  id,
  title,
  hint,
  icon: Icon,
  enabled = true,
  children,
}: {
  /** Kept in localStorage as `radiant.fold.<id>`. */
  id: string;
  title: string;
  /** What is inside, in a few plain words. */
  hint?: string;
  icon: ComponentType<{ className?: string }>;
  /** False = never folded (the same page for a role that reads these cards every day). */
  enabled?: boolean;
  children: ReactNode;
}) {
  const wide = useMediaQuery("(min-width: 768px)");
  const [open, setOpen] = useState(() => readOpen(id));
  const body = useId();
  // Not measured yet: mount nothing, so a phone never fetches what it is about to fold away.
  if (enabled && wide === null) return null;
  if (!enabled || wide) return <>{children}</>;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      window.localStorage.setItem(keyOf(id), next ? "1" : "0");
    } catch {
      /* private mode: until the page closes */
    }
  };
  return (
    <div className="min-w-0 space-y-3" data-phone-fold={id}>
      <button
        type="button"
        data-no-pill
        data-panel
        aria-expanded={open}
        aria-controls={body}
        onClick={toggle}
        className="flex min-h-16 w-full items-center gap-3 rounded-[var(--r-card)] bg-card px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-secondary"
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-secondary text-foreground">
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium leading-5 text-foreground">{title}</span>
          {hint && <span className="mt-0.5 block text-[13px] leading-4 text-muted-foreground">{hint}</span>}
        </span>
        <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div id={body} className="min-w-0 space-y-3">{children}</div>}
    </div>
  );
}
