import * as React from "react";

/**
 * Wiring between FormField (label, hint, error) and the control inside it.
 * Input, Textarea, SelectTrigger, SearchSelect and the date box read it, so a
 * label always names, focuses and opens its own control without hand-typed ids.
 */
export type FieldControlContextValue = {
  /** Id given to the control when it has none of its own. */
  id: string;
  describedBy?: string;
  invalid: boolean;
  /** The one control that owns the label (the first in the field). */
  owner: string | null;
  claim: (key: string, id: string) => void;
  release: (key: string) => void;
};

export const FieldControlContext = React.createContext<FieldControlContextValue | null>(null);

type ControlProps = {
  id?: string;
  "aria-invalid"?: React.AriaAttributes["aria-invalid"];
  "aria-describedby"?: string;
};

/**
 * Id and aria attributes for a control, to spread after its own props; whatever the control
 * was given itself wins. `skip` = a control that is not what the label names (a hidden box).
 */
export function useFieldControl(own: ControlProps, skip = false): ControlProps {
  const context = React.useContext(FieldControlContext);
  const field = skip ? null : context;
  const key = React.useId();
  const id = own.id ?? field?.id;
  const claim = field?.claim;
  const release = field?.release;
  const free = field?.owner == null;

  // A field can swap its control (list → text box): the next one takes the label over.
  React.useLayoutEffect(() => {
    if (claim && id && free) claim(key, id);
  }, [claim, id, free, key]);
  React.useLayoutEffect(() => (release ? () => release(key) : undefined), [release, key]);

  if (!field || (field.owner !== null && field.owner !== key)) return {};
  return {
    id,
    "aria-invalid": own["aria-invalid"] ?? (field.invalid || undefined),
    "aria-describedby": [own["aria-describedby"], field.describedBy].filter(Boolean).join(" ") || undefined,
  };
}
