import { useEffect, useRef, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

let openSheets = 0;

/**
 * Material 3 modal bottom sheet for the phone app (More menu, register filters).
 * Built on the Radix dialog primitive (focus trap, Escape, scrim) with its own styling,
 * so it never depends on the shared ui/dialog look. Drag the handle down to dismiss.
 * While open, <html data-m3-sheet-open> hides the navigation bar and FAB (the sheet covers them).
 */
export function MobileSheet({
  open,
  onOpenChange,
  title,
  children,
  footer,
  full = false,
  headerExtra,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Full-height sheet (More menu) instead of content height. */
  full?: boolean;
  /** Rendered under the title, above the scrolling body (e.g. a search field). */
  headerExtra?: ReactNode;
  className?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; dy: number; id: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    openSheets += 1;
    document.documentElement.setAttribute("data-m3-sheet-open", "");
    return () => {
      openSheets = Math.max(0, openSheets - 1);
      if (openSheets === 0) document.documentElement.removeAttribute("data-m3-sheet-open");
    };
  }, [open]);

  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { startY: e.clientY, dy: 0, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !panel.current) return;
    d.dy = Math.max(0, e.clientY - d.startY);
    panel.current.style.transition = "none";
    panel.current.style.transform = `translateY(${d.dy}px)`;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId || !panel.current) return;
    panel.current.style.transition = "";
    panel.current.style.transform = "";
    if (d.dy > 96) onOpenChange(false);
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay data-m3-scrim className="fixed inset-0 z-50 bg-black/40" />
        <DialogPrimitive.Content
          ref={panel}
          data-m3-sheet
          data-full={full ? "true" : "false"}
          aria-describedby={undefined}
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 mx-auto flex w-full max-w-[640px] flex-col bg-card text-foreground outline-none",
            className,
          )}
        >
          <div
            className="flex shrink-0 cursor-grab touch-none flex-col items-center pt-3 pb-1"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <span aria-hidden className="h-1 w-8 rounded-full bg-muted-foreground/40" />
          </div>
          <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-1">
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate font-display text-[22px] font-medium leading-tight tracking-[-0.01em]">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Close"
              data-no-pill
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-5 w-5" />
            </DialogPrimitive.Close>
          </div>
          {headerExtra && <div className="shrink-0 px-4 pb-3">{headerExtra}</div>}
          <div
            data-m3-sheet-body
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4"
          >
            {children}
          </div>
          {footer && (
            <div data-m3-sheet-footer className="shrink-0 px-4 pt-2">
              {footer}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
