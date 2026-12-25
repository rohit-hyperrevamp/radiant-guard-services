import * as React from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FieldControlContext, type FieldControlContextValue } from "@/components/ui/field-context";
import { cn } from "@/lib/utils";

const FOCUSABLE =
  'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex="0"]';

/**
 * One form field, the same everywhere: label (red * when required), the control,
 * a quiet hint and the error under it. The control inside is named by the label
 * and a click on the label focuses or opens it.
 */
export function FormField({
  label,
  required,
  optional,
  hint,
  error,
  htmlFor,
  className,
  children,
}: {
  label: React.ReactNode;
  required?: boolean;
  /** Adds "(optional)" after the label. */
  optional?: boolean;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const autoId = React.useId();
  const id = htmlFor ?? `${autoId}control`;
  const labelId = `${autoId}label`;
  const hintId = `${autoId}hint`;
  const errorId = `${autoId}error`;
  const boxRef = React.useRef<HTMLDivElement>(null);
  const [owner, setOwner] = React.useState<{ key: string; id: string } | null>(null);

  const claim = React.useCallback((key: string, controlId: string) => setOwner((now) => now ?? { key, id: controlId }), []);
  const release = React.useCallback((key: string) => setOwner((now) => (now?.key === key ? null : now)), []);

  const describedBy = [error ? errorId : "", hint ? hintId : ""].filter(Boolean).join(" ") || undefined;
  const invalid = !!error;
  const context = React.useMemo<FieldControlContextValue>(
    () => ({ id, describedBy, invalid, owner: owner?.key ?? null, claim, release }),
    [id, describedBy, invalid, owner?.key, claim, release],
  );

  // Pickers with their own markup never claim the label: name the group and focus their first button instead.
  const named = !!htmlFor || !!owner;
  return (
    <div
      ref={boxRef}
      className={cn("modern-form-field content-start", className)}
      data-field-error={error ? "" : undefined}
      role={named ? undefined : "group"}
      aria-labelledby={named ? undefined : labelId}
      aria-describedby={named ? undefined : describedBy}
    >
      <Label
        id={labelId}
        htmlFor={htmlFor ?? owner?.id}
        className="font-medium text-foreground"
        onClick={named ? undefined : () => controlOf(boxRef.current)?.focus()}
      >
        <span>
          {label}
          {required && (
            <>
              <span aria-hidden="true" className="ml-0.5 text-destructive">*</span>
              <span className="sr-only"> required</span>
            </>
          )}
          {optional && !required && <span className="font-normal text-muted-foreground"> (optional)</span>}
        </span>
      </Label>
      <FieldControlContext.Provider value={context}>{children}</FieldControlContext.Provider>
      {hint && <p id={hintId} className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      {error && <p id={errorId} className="text-xs font-medium text-destructive">{error}</p>}
    </div>
  );
}

/** On/off row of a form: the words on the left switch it too. */
export function FormToggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
  className,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = React.useId();
  return (
    <div className={cn("flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2", className)}>
      <div className="min-w-0">
        <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
        {hint && <p id={`${id}hint`} className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} aria-describedby={hint ? `${id}hint` : undefined} />
    </div>
  );
}

function controlOf(field: HTMLElement | null): HTMLElement | null {
  const id = field?.querySelector("label")?.htmlFor;
  const own = id ? document.getElementById(id) : null;
  return own ?? field?.querySelector<HTMLElement>(FOCUSABLE) ?? null;
}

/** Bring the first field with an error into view and put the cursor in it. */
export function showFirstError() {
  // After the errors are painted; the form is the top-most open pop-up, or the page.
  requestAnimationFrame(() => {
    const root = [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document;
    const field = root.querySelector<HTMLElement>("[data-field-error]");
    if (!field) return;
    field.scrollIntoView({ block: "center", behavior: "smooth" });
    controlOf(field)?.focus({ preventScroll: true });
  });
}

type Errors<K extends string> = Partial<Record<K, string | false | null | undefined>>;

/**
 * Errors shown under their own fields, all at once:
 *   const form = useFormErrors<"name" | "date">();
 *   if (!form.check({ name: !name.trim() && "Enter the name" })) return;
 *   <FormField label="Name" required error={form.errors.name}>
 * Clear one as soon as the person edits that field.
 */
export function useFormErrors<K extends string>() {
  const [errors, setErrors] = React.useState<Partial<Record<K, string>>>({});
  const check = React.useCallback((found: Errors<K>) => {
    const next = Object.fromEntries(Object.entries(found).filter(([, message]) => message)) as Partial<Record<K, string>>;
    setErrors(next);
    if (Object.keys(next).length === 0) return true;
    showFirstError();
    return false;
  }, []);
  const clear = React.useCallback((...keys: K[]) => {
    setErrors((now) => {
      if (keys.length === 0) return {};
      if (!keys.some((key) => now[key])) return now;
      const next = { ...now };
      for (const key of keys) delete next[key];
      return next;
    });
  }, []);
  return { errors, check, clear };
}
