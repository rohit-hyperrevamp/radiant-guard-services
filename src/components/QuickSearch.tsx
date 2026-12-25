// Search window (⌘K / Ctrl+K, or the magnifier in the top bar): the button and the shortcut. The window itself is
// kept out of the first download (fetched when the app is idle) — src/components/quick-search/QuickSearchWindow.tsx.
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { readyModule } from "@/lib/ready-module";
import type { NavGroupLike } from "@/lib/quick-search";

const OPEN_EVENT = "radiant:quick-search";
const parts = readyModule(() => import("@/components/quick-search/QuickSearchWindow"));
const QuickSearchWindow = parts.part((m) => m.QuickSearchWindow);

export function QuickSearchButton({ className, wide }: { className?: string; wide?: boolean }) {
  return (
    <button type="button" data-no-pill aria-label="Search" title="Search (Ctrl or ⌘ + K)" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))} className={className}>
      <Search className="h-[18px] w-[18px] shrink-0" />
      {wide && <><span className="hidden 2xl:inline">Search</span><kbd className="hidden rounded-md border border-border/70 px-1.5 font-sans text-[11px] text-muted-foreground 2xl:inline">⌘K</kbd></>}
    </button>
  );
}

export function QuickSearch({ groups }: { groups: readonly NavGroupLike[] }) {
  parts.useReady();
  const [open, setOpen] = useState(false);
  // Stays mounted after the first opening, so closing keeps its animation.
  const [used, setUsed] = useState(false);

  useEffect(() => {
    const show = () => { setUsed(true); setOpen(true); };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); show(); }
    };
    window.addEventListener(OPEN_EVENT, show);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(OPEN_EVENT, show); window.removeEventListener("keydown", onKey); };
  }, []);

  return used ? <QuickSearchWindow open={open} onOpenChange={setOpen} groups={groups} /> : null;
}
