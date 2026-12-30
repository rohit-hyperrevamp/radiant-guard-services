import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmDiscardChanges } from "@/components/ConfirmProvider";
import { cn } from "@/lib/utils";

export type GuidedFormStep = {
  key: string;
  label: string;
  caption: string;
};

type GuidedFormProps = {
  title: string;
  steps: GuidedFormStep[];
  stepKey: string;
  onStepChange: (key: string) => void;
  isStepComplete: (key: string) => boolean;
  onCancel: () => void;
  /** Called when the user chooses "Discard changes" — clear any saved draft here. */
  onDiscard?: () => void;
  onSaveDraft?: () => void;
  onSubmit: () => void;
  saving?: boolean;
  savingDraft?: boolean;
  submitLabel?: string;
  /** The submit handler asks its own confirmation — skip the global "Save changes?" prompt. */
  submitConfirms?: boolean;
  /** Override the automatic edit detection used by the close prompt. */
  isDirty?: boolean;
  /** Word used in the close prompt, e.g. "client". */
  entityLabel?: string;
  /**
   * Receives the guarded close handler so the surrounding dialog can route
   * Esc, outside clicks and the header X through the same unsaved-work prompt.
   */
  closeGuardRef?: MutableRefObject<(() => void) | null>;
  children: ReactNode;
};

/**
 * Wire a dialog's own close paths (Esc, outside click, header X) to the
 * GuidedForm unsaved-work prompt:
 *   const closeGuard = useGuidedFormCloseGuard(() => onOpenChange(false));
 *   <Dialog open={open} onOpenChange={closeGuard.onOpenChange}>
 *     <GuidedForm closeGuardRef={closeGuard.ref} ... />
 */
export function useGuidedFormCloseGuard(close: () => void) {
  const ref = useRef<(() => void) | null>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  return useMemo(
    () => ({
      ref,
      onOpenChange: (open: boolean) => {
        if (open) return;
        if (ref.current) ref.current();
        else closeRef.current();
      },
    }),
    [],
  );
}

export function GuidedForm({
  title,
  steps,
  stepKey,
  onStepChange,
  isStepComplete,
  onCancel,
  onDiscard,
  onSaveDraft,
  onSubmit,
  saving = false,
  savingDraft = false,
  submitLabel = "Save",
  submitConfirms = false,
  isDirty,
  entityLabel,
  closeGuardRef,
  children,
}: GuidedFormProps) {
  const stepIndex = Math.max(0, steps.findIndex((step) => step.key === stepKey));
  const currentStep = steps[stepIndex] ?? steps[0];
  const completed = steps.filter((step) => isStepComplete(step.key)).length;
  const completion = steps.length ? Math.round((completed / steps.length) * 100) : 0;
  const isLast = stepIndex === steps.length - 1;
  // Each step opens at its top, never at the previous step's scroll position.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [stepKey]);

  // Any typing or selection inside the form body counts as unsaved work.
  const touchedRef = useRef(false);
  // Panels that save themselves (wrapped in <SelfSavingArea>, e.g. the rate
  // revision timeline and every pop-up it opens) are not unsaved edits of this
  // form. The area tags the event after this capture handler runs, so decide
  // once the event has finished.
  const markTouched = (event: React.SyntheticEvent<HTMLDivElement>) => {
    const native = event.nativeEvent as Event & { radiantSelfSaving?: boolean };
    queueMicrotask(() => {
      if (!native.radiantSelfSaving) touchedRef.current = true;
    });
  };
  const markTouchedFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest?.('input, textarea, select, button, [role="combobox"], [role="checkbox"], [role="switch"], [contenteditable="true"]')) return;
    markTouched(event);
  };
  const requestCancel = async () => {
    const dirty = isDirty ?? touchedRef.current;
    if (!dirty) {
      onCancel();
      return;
    }
    const choice = await confirmDiscardChanges({
      what: entityLabel ?? title.toLowerCase(),
      canSaveDraft: !!onSaveDraft,
    });
    if (choice === "stay") return;
    if (choice === "draft") {
      onSaveDraft?.();
      return;
    }
    touchedRef.current = false;
    onDiscard?.();
    onCancel();
  };

  // Expose the same prompt to the dialog's Esc / outside-click / header X.
  if (closeGuardRef) closeGuardRef.current = () => void requestCancel();

  return (
    <div data-own-close-guard={closeGuardRef ? "" : undefined} className="guided-form flex h-full min-h-0 flex-col lg:grid lg:grid-cols-[17.5rem_minmax(0,1fr)]">
      <aside className="guided-steps hidden min-h-0 flex-col justify-between border-r border-border/60 px-5 py-6 lg:flex">
        <div className="flex min-h-0 flex-1 flex-col">
          <p className="text-xs font-semibold text-muted-foreground">Setup</p>
          <h2 className="mt-1 break-words text-xl font-semibold leading-tight text-foreground">{title}</h2>
          {/* Plain buttons (no global button press/size styles): every step always shows its caption,
              so nothing grows, shifts or gets clipped when a step is picked (owner 15-Dec). */}
          <nav aria-label={`${title} steps`} className="relative mt-4 min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            <span aria-hidden className="absolute bottom-5 left-[19px] top-5 w-px bg-border" />
            <ol className="relative space-y-0.5">
              {steps.map((step, index) => {
                const active = index === stepIndex;
                const done = isStepComplete(step.key);
                return (
                  <li key={step.key}>
                    <button
                      type="button"
                      onClick={() => onStepChange(step.key)}
                      aria-current={active ? "step" : undefined}
                      className={cn(
                        "group flex w-full min-w-0 items-start gap-3 rounded-xl px-1 py-1.5 text-left outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-accent/40",
                        active ? "bg-accent/10" : "hover:bg-secondary/60",
                      )}
                    >
                      <span className={cn(
                        "relative z-[1] mt-0.5 grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full border text-[11px] font-semibold transition-colors duration-200",
                        active ? "border-accent bg-accent text-accent-foreground shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_18%,transparent)]"
                          : done ? "border-accent/40 bg-card text-accent" : "border-border bg-card text-muted-foreground",
                      )}>
                        {done && !active ? <Check className="h-3.5 w-3.5" /> : String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="min-w-0 flex-1 pr-1">
                        <span className={cn("block break-words text-[13px] font-semibold leading-5",
                          active ? "text-accent" : done ? "text-foreground" : "text-muted-foreground group-hover:text-foreground")}>{step.label}</span>
                        <span className="block break-words text-[11px] leading-4 text-muted-foreground">{step.caption}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        </div>
        <div className="mt-4 shrink-0 rounded-xl border border-accent/20 bg-card px-4 py-3 shadow-sm">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-muted-foreground">Completion</span>
            <span className="font-semibold tabular-nums">{completion}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary">
            <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${completion}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{completed} of {steps.length} sections</p>
        </div>
      </aside>

      <div className="flex h-full min-h-0 flex-1 flex-col bg-card">
        <div className="mobile-glass-bar border-b border-border/60 bg-card/85 px-3 pb-2 pt-[max(0.625rem,var(--safe-top))] lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-medium text-accent">{title} · {stepIndex + 1}/{steps.length}</p>
              <p className="truncate text-[15px] font-medium">{currentStep?.label}</p>
            </div>
            <span className="rounded-full bg-secondary px-2 py-1 text-[11px] font-medium tabular-nums">{completion}%</span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-secondary">
            <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${completion}%` }} />
          </div>
          <div className="-mx-1 mt-2 flex snap-x gap-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {steps.map((step, index) => (
              <Button
                key={step.key}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onStepChange(step.key)}
                className={cn(
                  "h-8 shrink-0 snap-start rounded-full px-2.5 text-[11px] font-medium",
                  index === stepIndex && "border-accent bg-accent text-accent-foreground hover:bg-accent/90 hover:text-accent-foreground",
                  index !== stepIndex && isStepComplete(step.key) && "border-accent/30 bg-accent/10 text-accent",
                )}
              >
                {isStepComplete(step.key) && <Check className="mr-1 h-3 w-3" />}
                {step.label}
              </Button>
            ))}
          </div>
        </div>

        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 pb-24 sm:px-7 sm:pb-7 lg:px-10 lg:py-8">
          <div className="mx-auto max-w-4xl">
            <div className="mb-6 hidden lg:block">
              <p className="text-xs font-medium text-accent">Step {stepIndex + 1} of {steps.length}</p>
              <h3 className="mt-1 text-2xl font-semibold">{currentStep?.label}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{currentStep?.caption}</p>
            </div>
            <div onInputCapture={markTouched} onChangeCapture={markTouched} onPointerDownCapture={markTouchedFromPointer}>
              {children}
            </div>
          </div>
        </div>

        <div className="mobile-glass-bar grid shrink-0 grid-cols-[auto_auto_minmax(0,1fr)] gap-1.5 border-t border-border/60 bg-card/90 px-2 py-2 pb-[max(0.75rem,var(--safe-bottom))] min-[360px]:gap-2 min-[360px]:px-3 sm:flex sm:justify-end sm:px-6 sm:py-3 [&_[data-slot=button]]:h-10 [&_[data-slot=button]]:px-2 min-[360px]:[&_[data-slot=button]]:px-3.5">
          {stepIndex === 0 ? (
            <Button type="button" variant="ghost" onClick={() => void requestCancel()}>Cancel</Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => onStepChange(steps[stepIndex - 1]?.key ?? stepKey)}>
              <ChevronLeft className="mr-1 h-4 w-4" /> Back
            </Button>
          )}
          {onSaveDraft ? (
            <Button type="button" variant="ghost" onClick={onSaveDraft} disabled={savingDraft || saving} aria-label="Save draft" data-no-tip>
              <Save className="mr-1 h-4 w-4" /> {savingDraft ? "Saving…" : "Draft"}
            </Button>
          ) : null}
          {isLast ? (
            <Button type="button" data-no-confirm={submitConfirms ? "true" : undefined} onClick={onSubmit} disabled={saving || savingDraft}>{saving ? "Saving…" : submitLabel}</Button>
          ) : (
            <Button type="button" onClick={() => onStepChange(steps[stepIndex + 1]?.key ?? stepKey)}>
              Next <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function useGuidedFormDraft<T>({
  open,
  storageKey,
  value,
  onRestore,
  isMeaningful,
}: {
  open: boolean;
  storageKey: string | null;
  value: T;
  onRestore: (value: T) => void;
  isMeaningful: (value: T) => boolean;
}) {
  const [hasDraft, setHasDraft] = useState(false);

  useEffect(() => {
    if (!open || !storageKey) return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { savedAt?: number; value?: T };
      if (!parsed.value || (parsed.savedAt && Date.now() - parsed.savedAt > 86_400_000)) {
        window.localStorage.removeItem(storageKey);
        return;
      }
      if (isMeaningful(parsed.value)) setHasDraft(true);
    } catch {
      setHasDraft(false);
    }
  }, [open, storageKey, isMeaningful]);

  useEffect(() => {
    if (!open || !storageKey || !isMeaningful(value)) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify({ savedAt: Date.now(), value }));
        setHasDraft(true);
      } catch {
        // Browser storage may be unavailable.
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [open, storageKey, value, isMeaningful]);

  return useMemo(() => ({
    hasDraft,
    restore() {
      if (!storageKey) return;
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) return;
        const parsed = JSON.parse(raw) as { value?: T };
        if (parsed.value) onRestore(parsed.value);
        setHasDraft(false);
      } catch {
        setHasDraft(false);
      }
    },
    save() {
      if (!storageKey) return;
      try {
        window.localStorage.setItem(storageKey, JSON.stringify({ savedAt: Date.now(), value }));
        setHasDraft(true);
      } catch {
        // Browser storage may be unavailable.
      }
    },
    clear() {
      if (storageKey) window.localStorage.removeItem(storageKey);
      setHasDraft(false);
    },
  }), [hasDraft, storageKey, value, onRestore]);
}

/** Wrap a panel that saves on its own (and the pop-ups it opens) so a surrounding GuidedForm does not count its clicks and typing as unsaved edits. */
export function SelfSavingArea({ children }: { children: ReactNode }) {
  const tag = (event: React.SyntheticEvent) => {
    (event.nativeEvent as Event & { radiantSelfSaving?: boolean }).radiantSelfSaving = true;
  };
  return (
    <div style={{ display: "contents" }} onInputCapture={tag} onChangeCapture={tag} onPointerDownCapture={tag}>
      {children}
    </div>
  );
}
