import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";

/**
 * Bottom row of every form: what is missing or went wrong on the left, Cancel, then the
 * one main button. Wording: "Add <thing>" for new, "Save changes" for edit, a verb for actions.
 */
export function FormFooter({
  onCancel,
  onSubmit,
  submitLabel,
  saving,
  disabledReason,
  error,
  destructive,
  start,
  confirms = true,
}: {
  onCancel: () => void;
  /** Leave out inside a <form>: the main button then submits it. */
  onSubmit?: () => void;
  submitLabel: string;
  saving?: boolean;
  /** Why the main button is off, in words. Empty = it is on. */
  disabledReason?: string | null | false;
  error?: React.ReactNode;
  destructive?: boolean;
  /** Extra buttons on the left, e.g. "Delete". */
  start?: React.ReactNode;
  /** false = skip the shared "Save changes?" question: the action asks its own, or the form still has errors to show. */
  confirms?: boolean;
}) {
  const reasonId = React.useId();
  const status = error || (!saving && disabledReason) || null;
  return (
    <DialogFooter className="max-sm:flex-wrap">
      {start && <div className="flex items-center gap-2 max-sm:basis-full! sm:mr-auto">{start}</div>}
      {status && (
        <p
          id={reasonId}
          role={error ? "alert" : undefined}
          className={`text-xs leading-relaxed max-sm:basis-full! sm:flex-1! ${error ? "font-medium text-destructive" : "text-muted-foreground"}`}
        >
          {status}
        </p>
      )}
      <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
      <Button
        type={onSubmit ? "button" : "submit"}
        variant={destructive ? "destructive" : "default"}
        data-no-confirm={confirms ? undefined : "true"}
        disabled={saving || !!disabledReason}
        aria-describedby={status ? reasonId : undefined}
        onClick={onSubmit}
      >
        {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
        {saving ? "Saving…" : submitLabel}
      </Button>
    </DialogFooter>
  );
}
