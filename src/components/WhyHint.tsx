import { useEffect, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Why } from "@/lib/why";
import { cn } from "@/lib/utils";

const TONE = {
  info: "bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:text-sky-300",
  warn: "bg-amber-500/20 text-amber-800 hover:bg-amber-500/30 dark:text-amber-300",
  stop: "bg-red-500/15 text-red-700 hover:bg-red-500/25 dark:text-red-300",
} as const;

/**
 * The one "!" of Radiant: hover or tap shows what is happening, why, and what to do.
 * Words come from `src/lib/why.ts`. Draws nothing without a reason. Safe inside rows,
 * links and dialogs (never opens the row behind it); a span, because it often sits inside a
 * clickable tile, row or link.
 */
/** `glyph="i"` = the same pop-up as an explanation of an option ("how it works"), not a warning. */
export function WhyHint({ why, className, glyph = "!" }: { why: Why | null | undefined; className?: string; glyph?: "!" | "i" }) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!why) return null;
  const later = (next: boolean, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), ms);
  };
  const hover = {
    onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === "mouse") later(true, 120); },
    onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType === "mouse" && !pinned.current) later(false, 180); },
  };
  const lines = Array.isArray(why.why) ? why.why : [why.why];
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) { pinned.current = false; clearTimeout(timer.current); setOpen(false); } }}>
      <PopoverTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          data-why
          aria-label={`${glyph === "i" ? "How it works" : "Why"}: ${why.title}`}
          {...hover}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            clearTimeout(timer.current);
            pinned.current = !pinned.current || !open;
            setOpen(pinned.current);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            pinned.current = !open;
            setOpen(!open);
          }}
          className={cn(
            "relative ml-1 inline-grid h-[18px] w-[18px] shrink-0 cursor-help select-none place-items-center rounded-full align-middle text-[11px] font-bold leading-none transition-colors before:absolute before:-inset-2 print:hidden",
            TONE[why.tone ?? "warn"],
            className,
          )}
        >
          {glyph}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        {...hover}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
        className="w-80 max-w-[calc(100vw-2rem)] space-y-2 whitespace-normal text-left text-[13px] font-normal normal-case leading-snug tracking-normal"
      >
        <div className="text-sm font-semibold text-foreground">{why.title}</div>
        {lines.map((l) => <p key={l} className="text-muted-foreground">{l}</p>)}
        {why.fix ? (
          <p className="border-t border-border/60 pt-2 text-foreground"><span className="font-semibold">What to do: </span>{why.fix}</p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** Beside a figure that shows "—": stays quiet while loading, explains itself if the figure has not come. */
export function LateFigureHint({ label, className }: { label: string; className?: string }) {
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), 12_000); return () => clearTimeout(t); }, []);
  if (!late) return null;
  return (
    <WhyHint
      className={className}
      why={{ title: `${label} has not loaded`, why: "Radiant shows — instead of 0, so a missing number is never read as zero.", fix: "Check the internet and refresh the page. If it stays, tell the office which page it is.", tone: "warn" }}
    />
  );
}
