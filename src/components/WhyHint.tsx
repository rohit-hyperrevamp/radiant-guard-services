import { useEffect, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CARD_HELP, helpAsWhy, pageHelp, type CardKey } from "@/lib/card-help";
import type { Why } from "@/lib/why";
import { cn } from "@/lib/utils";

const TONE = {
  info: "bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:text-sky-300",
  warn: "bg-amber-500/20 text-amber-800 hover:bg-amber-500/30 dark:text-amber-300",
  stop: "bg-red-500/15 text-red-700 hover:bg-red-500/25 dark:text-red-300",
  /** Explains a card: takes the card's own ink, stays faint until the card is hovered (styles.css). */
  quiet: "bg-[color-mix(in_srgb,currentColor_14%,transparent)] text-inherit before:!-inset-[13px]",
} as const;

/**
 * The one "!" of Radiant: hover or tap shows what is happening, why, and what to do.
 * Words come from `src/lib/why.ts`. Draws nothing without a reason. Safe inside rows,
 * links and dialogs (never opens the row behind it); a span, because it often sits inside a
 * clickable tile, row or link.
 */
/** `glyph="i"` = the same pop-up as an explanation of an option ("how it works"), not a warning. */
export function WhyHint({ why, className, glyph = "!", quiet = false }: { why: Why | null | undefined; className?: string; glyph?: "!" | "i"; quiet?: boolean }) {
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
          data-card-info={quiet ? "" : undefined}
          aria-label={`${quiet ? "What is this" : glyph === "i" ? "How it works" : "Why"}: ${why.title}`}
          {...hover}
          // Keyboard focus opens it, moving on closes it; a tap or click never counts as focus here.
          onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) later(true, 120); }}
          onBlur={() => { if (!pinned.current) later(false, 0); }}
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
            quiet ? TONE.quiet : TONE[why.tone ?? "warn"],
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
        onCloseAutoFocus={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
        className="w-80 max-w-[calc(100vw-2rem)] space-y-2 whitespace-normal text-left text-[13px] font-normal normal-case leading-snug tracking-normal"
      >
        <div className="text-sm font-semibold text-foreground">{why.title}</div>
        {lines.map((l) => <p key={l} className="text-muted-foreground">{l}</p>)}
        {why.facts?.map((f) => (
          <p key={f.label} className="text-muted-foreground"><span className="font-semibold text-foreground">{f.label}: </span>{f.text}</p>
        ))}
        {why.fix ? (
          <p className="border-t border-border/60 pt-2 text-foreground"><span className="font-semibold">{why.fixLabel ?? "What to do"}: </span>{why.fix}</p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * "What is this?" beside a card's title. Words come from `src/lib/card-help.ts`: pass the card's key,
 * or `page` for the text of a list page. Draws nothing when there is no text.
 */
export function CardInfo({ k, page, className }: { k?: CardKey; page?: string; className?: string }) {
  const help = k ? CARD_HELP[k] : page ? pageHelp(page) : null;
  return help ? <WhyHint quiet glyph="i" className={className} why={helpAsWhy(help)} /> : null;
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
