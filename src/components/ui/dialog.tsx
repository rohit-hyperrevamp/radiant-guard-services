"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { confirmAction } from "@/components/ConfirmProvider";

const DialogPortalContainerContext = React.createContext<HTMLElement | null>(null);

export function useDialogPortalContainer() {
  return React.useContext(DialogPortalContainerContext);
}

// ---- Dirty-guard plumbing -----------------------------------------------
type DirtyCtx = {
  dirtyRef: React.MutableRefObject<boolean>;
  reset: () => void;
  disabled: boolean;
  markDirty: () => void;
  markPristine: () => void;
  /** Would closing now lose typed work? Set by the open DialogContent. */
  losesWork: () => boolean;
};
const DialogDirtyContext = React.createContext<DirtyCtx | null>(null);

export const DialogDirtyGuardOff = ({ children }: { children: React.ReactNode }) => {
  const dirtyRef = React.useRef(false);
  return (
    <DialogDirtyContext.Provider
      value={{
        dirtyRef,
        reset: () => {},
        disabled: true,
        markDirty: () => {},
        markPristine: () => {},
        losesWork: () => false,
      }}
    >
      {children}
    </DialogDirtyContext.Provider>
  );
};

const askDiscard = () =>
  confirmAction({
    title: "Discard unsaved changes?",
    description: "Any information you've entered will be lost.",
    confirmText: "Discard",
    cancelText: "Keep editing",
    destructive: true,
  });

const SAVE_RX = /^(save|update|create|add|submit|confirm|apply|generate|send|sign|assign|book|issue|record|finish|done)\b/i;
const LEAVE_RX = /^(cancel|close)$/i;
/** Boxes that only narrow a list are not work that can be lost. */
const FILTER_FIELD = 'input[type="search"], [role="searchbox"], input[placeholder^="Search" i], input[placeholder^="Filter" i], [data-no-dirty] *';
/** Forms with their own "Close without saving?" prompt: never ask twice. */
const OWN_GUARD = "[data-own-close-guard], .candidate-wizard-page";
const buttonText = (b: Element | null) => (b?.textContent ?? "").replace(/\s+/g, " ").trim();
/** A bare <button> is type "submit" by default; it only submits inside a form. */
const submits = (b: HTMLButtonElement) => b.type === "submit" && !!b.form;
const successCount = () => toast.getHistory().filter((t) => "type" in t && t.type === "success").length;

type DialogRootProps = React.ComponentProps<typeof DialogPrimitive.Root>;

const Dialog = ({ onOpenChange, open, defaultOpen, children, ...props }: DialogRootProps) => {
  const dirtyRef = React.useRef(false);
  const ctxRef = React.useRef<DirtyCtx>({
    dirtyRef,
    reset: () => {
      dirtyRef.current = false;
    },
    disabled: false,
    markDirty: () => {
      dirtyRef.current = true;
    },
    markPristine: () => {
      dirtyRef.current = false;
    },
    losesWork: () => dirtyRef.current,
  });

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (next) {
        dirtyRef.current = false;
        onOpenChange?.(true);
        return;
      }
      if (ctxRef.current.disabled || !ctxRef.current.losesWork()) {
        onOpenChange?.(false);
        return;
      }
      void askDiscard().then((ok) => {
        if (ok) {
          dirtyRef.current = false;
          onOpenChange?.(false);
        }
      });
    },
    [onOpenChange],
  );

  return (
    <DialogDirtyContext.Provider value={ctxRef.current}>
      <DialogPrimitive.Root
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={handleOpenChange}
        {...props}
      >
        {children}
      </DialogPrimitive.Root>
    </DialogDirtyContext.Provider>
  );
};

const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
      className={cn(
        "modal-scrim fixed inset-0 z-[100] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

/** Phone bottom-sheet grab bar: drag down to close (goes through the normal close button,
    so the unsaved-changes guard still applies). Hidden from 640px up via CSS. */
function SheetHandle({ content }: { content: HTMLElement | null }) {
  const drag = React.useRef<{ y: number; dy: number } | null>(null);
  const reset = () => {
    if (!content) return;
    content.style.transition = "translate 200ms cubic-bezier(0.22, 1, 0.36, 1)";
    content.style.translate = "";
    window.setTimeout(() => { if (content) content.style.transition = ""; }, 220);
  };
  return (
    <div
      data-dialog-handle
      aria-hidden="true"
      className="absolute left-1/2 top-0 z-20 flex h-6 w-24 -translate-x-1/2 touch-none items-center justify-center sm:hidden"
      onPointerDown={(e) => {
        if (!content || content.scrollTop > 0) return;
        drag.current = { y: e.clientY, dy: 0 };
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !content) return;
        d.dy = Math.max(0, e.clientY - d.y);
        content.style.translate = `0 ${d.dy}px`;
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d || !content) return;
        if (d.dy > 96) {
          content.querySelector<HTMLButtonElement>("[data-dialog-close]")?.click();
          // If the unsaved-changes guard keeps the dialog open, snap back.
          window.setTimeout(() => { if (content.isConnected) reset(); }, 60);
        } else reset();
      }}
      onPointerCancel={() => { drag.current = null; reset(); }}
    >
      <span className="h-1 w-10 rounded-full bg-muted-foreground/35" />
    </div>
  );
}

/** A page that lifts its dialog (e.g. `z-[160]`) gets its scrim lifted to the same layer, so the
    scrim still covers and blurs any dialog underneath. Same z-index → later portal paints on top. */
function matchingOverlayZ(className?: string, overlayClassName?: string) {
  if (!className || /(?:^|\s)z-/.test(overlayClassName ?? "")) return undefined;
  const m = className.match(/(?:^|\s)(z-\[\d+\])(?=\s|$)/);
  return m?.[1];
}

type DialogContentProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  overlayClassName?: string;
  responsive?: boolean;
  size?: "standard" | "document";
};

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(({ className, overlayClassName, responsive, size = "standard", children, ...props }, ref) => {
  const [contentElement, setContentElement] = React.useState<HTMLElement | null>(null);
  const dirtyCtx = React.useContext(DialogDirtyContext);

  const handleRef = React.useCallback(
    (node: React.ElementRef<typeof DialogPrimitive.Content> | null) => {
      setContentElement(node);
      if (typeof ref === "function") {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  // Unsaved-changes guard, the same for every way out (X, Cancel, Esc, click outside, swipe down).
  // Pressing Save does not count as saved: only a success message after it does, so a refused save keeps the work.
  React.useEffect(() => {
    if (!contentElement || !dirtyCtx || dirtyCtx.disabled) return;
    let savePressedAt: number | null = null;
    let leaving = false;
    dirtyCtx.reset();
    requestAnimationFrame(() => contentElement.scrollTo?.({ top: 0, left: 0 }));

    const touch = () => {
      dirtyCtx.dirtyRef.current = true;
      savePressedAt = null;
    };
    const clean = () => {
      dirtyCtx.reset();
      savePressedAt = null;
    };
    dirtyCtx.markDirty = touch;
    dirtyCtx.markPristine = clean;
    dirtyCtx.losesWork = () => {
      if (!dirtyCtx.dirtyRef.current) return false;
      if (savePressedAt !== null && successCount() > savePressedAt) return false;
      if (contentElement.querySelector(OWN_GUARD)) return false;
      // A view with filters has nothing to lose; a form has something to save.
      return [...contentElement.querySelectorAll("button")].some((b) => submits(b) || SAVE_RX.test(buttonText(b)));
    };

    const onEdit = (e: Event) => {
      if (!e.isTrusted) return;
      const t = e.target as HTMLElement | null;
      if (t?.matches?.(FILTER_FIELD)) return;
      touch();
    };
    const onClick = (e: Event) => {
      if (leaving) return;
      const btn = (e.target as HTMLElement | null)?.closest?.("button") as HTMLButtonElement | null;
      if (!btn) return;
      const text = buttonText(btn);
      // Only the form's own Cancel leaves the form; a small box inside it handles its own Cancel.
      if (LEAVE_RX.test(text) && !btn.hasAttribute("data-dialog-close") && btn.closest("[data-slot='dialog-footer']") && dirtyCtx.losesWork()) {
        e.preventDefault();
        e.stopPropagation();
        void askDiscard().then((ok) => {
          if (!ok) return;
          clean();
          leaving = true;
          btn.click();
          leaving = false;
        });
        return;
      }
      if (submits(btn) || SAVE_RX.test(text)) savePressedAt = successCount();
    };
    const onSubmit = () => {
      savePressedAt ??= successCount();
    };

    contentElement.addEventListener("input", onEdit, true);
    contentElement.addEventListener("change", onEdit, true);
    contentElement.addEventListener("click", onClick, true);
    contentElement.addEventListener("submit", onSubmit, true);
    return () => {
      dirtyCtx.markDirty = () => { dirtyCtx.dirtyRef.current = true; };
      dirtyCtx.markPristine = () => { dirtyCtx.reset(); };
      dirtyCtx.losesWork = () => dirtyCtx.dirtyRef.current;
      contentElement.removeEventListener("input", onEdit, true);
      contentElement.removeEventListener("change", onEdit, true);
      contentElement.removeEventListener("click", onClick, true);
      contentElement.removeEventListener("submit", onSubmit, true);
    };
  }, [contentElement, dirtyCtx]);

  return (
    <DialogPortal>
      <DialogOverlay className={cn(matchingOverlayZ(className, overlayClassName), overlayClassName)} />
      <DialogPortalContainerContext.Provider value={contentElement}>
        <DialogPrimitive.Content
          data-slot="dialog-content"
          data-dialog-size={size}
          ref={handleRef}
          className={cn(
            "dialog-content-centered fixed inset-x-0 bottom-0 z-[100] grid grid-cols-[minmax(0,1fr)] h-auto max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain gap-4 rounded-t-[var(--r-outer)] border-x-0 border-b-0 border-t border-border/60 bg-popover text-popover-foreground px-5 pt-7 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl data-[state=open]:animate-slide-in-from-bottom data-[state=closed]:animate-slide-out-to-bottom sm:left-[50%] sm:top-[50%] sm:bottom-auto sm:h-auto sm:w-[calc(100vw-2rem)] sm:max-w-lg sm:max-h-[calc(100dvh-3rem)] sm:gap-5 sm:rounded-[var(--r-outer)] sm:border sm:p-6 sm:shadow-[0_24px_60px_-15px_rgba(15,23,42,0.25)] sm:data-[state=open]:animate-dialog-in sm:data-[state=closed]:animate-dialog-out",
            responsive && "dialog-responsive",
            className,
          )}
          {...props}
          onInteractOutside={(e) => {
            // Clicking the shared "Save these changes?" prompt must not close the form behind it,
            // otherwise the confirmed action re-clicks a button that no longer exists.
            const t = e.target as HTMLElement | null;
            // The export progress card (Retry / Close) floats above every dialog.
            if (t?.closest?.("[role='alertdialog'], [data-export-progress], [data-top-alert]")) e.preventDefault();
            props.onInteractOutside?.(e);
          }}
        >
          <SheetHandle content={contentElement} />
          {children}
          <DialogPrimitive.Close data-dialog-close className="absolute right-3.5 top-3.5 z-10 grid h-9 w-9 place-items-center rounded-full border border-border/70 bg-card text-foreground shadow-sm ring-offset-background transition hover:bg-accent hover:text-accent-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none sm:right-3 sm:top-3 sm:h-8 sm:w-8">
            <X className="h-4 w-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPortalContainerContext.Provider>
    </DialogPortal>
  );
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div data-slot="dialog-header" className={cn("flex flex-col space-y-1.5 pr-10 text-left sm:pr-8", className)} {...props} />
);
DialogHeader.displayName = "DialogHeader";

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="dialog-footer"
    className={cn("sticky -bottom-5 z-10 -mx-5 -mb-5 mt-auto flex flex-row items-center gap-2 border-t border-border/60 bg-popover/95 px-5 pt-3 pb-4 backdrop-blur-xl [&>*]:min-w-0 [&>*]:flex-1 sm:static sm:mx-0 sm:mb-0 sm:flex-row sm:justify-end sm:border-0 sm:bg-transparent sm:px-0 sm:pt-1 sm:pb-0 sm:backdrop-blur-none sm:[&>*]:flex-none", className)}
    {...props}
  />
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    data-slot="dialog-title"
    ref={ref}
    className={cn("text-[17px] font-semibold leading-snug tracking-[-0.01em] text-foreground sm:text-lg", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    data-slot="dialog-description"
    ref={ref}
    className={cn("hidden text-sm text-muted-foreground sm:block", className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export function useDialogDirty() {
  const ctx = React.useContext(DialogDirtyContext);
  return React.useMemo(
    () => ({
      markPristine: () => ctx?.markPristine(),
      markDirty: () => ctx?.markDirty(),
    }),
    [ctx],
  );
}

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
