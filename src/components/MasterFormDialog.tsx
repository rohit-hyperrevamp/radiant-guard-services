import { useState, type ReactNode } from "react";
import { Edit2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField, FormToggle, useFormErrors } from "@/components/FormField";
import { FormFooter } from "@/components/FormFooter";
import { RecordViewButton } from "@/components/RecordViewButton";

/** What every small master has; pages add their own keys (hours, billable …). */
export type MasterValues = { name: string; enabled: boolean; code?: string; description?: string };

type TextField<V> = {
  label?: string;
  placeholder?: string;
  hint?: ReactNode | ((values: V) => ReactNode);
  optional?: boolean;
  className?: string;
};

export type MasterFormSlot<V> = {
  values: V;
  set: (patch: Partial<V>) => void;
  errors: Partial<Record<keyof V & string, string>>;
};

/**
 * The one add / edit form of the small Control Center masters: name, code, the page's own
 * fields (`extra`), description and the on/off switch.
 */
export function MasterFormDialog<V extends MasterValues>({
  open,
  onOpenChange,
  noun,
  editing: editingNow,
  initial,
  description,
  name,
  code,
  details,
  enabled,
  extra,
  validate,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "designation" → "Add designation" / "Edit designation". */
  noun: string;
  editing: boolean;
  /** Read each time the form opens. */
  initial: V;
  description: string;
  name: TextField<V>;
  /** `follow` fills the code from the name while adding; `locked` = why it can't change. */
  code?: TextField<V> & { follow?: (name: string) => string; clean?: (code: string) => string; locked?: string };
  /** Description box. */
  details?: { placeholder?: string };
  enabled?: { label?: string; hint?: string };
  extra?: (form: MasterFormSlot<V>) => ReactNode;
  validate?: (values: V) => Partial<Record<keyof V & string, string | false>>;
  /** Saves; returns the reason when it could not. */
  onSubmit: (values: V) => Promise<string | null>;
}) {
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  const [editing, setEditing] = useState(editingNow); // kept while the pop-up fades out
  const { errors, check, clear } = useFormErrors<keyof V & string>();

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setEditing(editingNow);
      setValues(initial);
      setFailed(null);
      clear();
    }
  }

  const set = (patch: Partial<V>) => {
    setValues((now) => ({ ...now, ...patch }));
    setFailed(null);
    clear(...(Object.keys(patch) as (keyof V & string)[]));
  };
  // Generic V: these keys are guaranteed by MasterValues.
  const patch = (p: Partial<MasterValues>) => set(p as Partial<V>);
  const hintOf = (field: TextField<V>) => (typeof field.hint === "function" ? field.hint(values) : field.hint);
  const nameLabel = name.label ?? "Name";
  const codeLabel = code?.label ?? "Code";
  const lower = (label: string) => (/^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1));

  const submit = async () => {
    const own = validate?.(values) ?? {};
    const required = {
      name: !name.optional && !values.name.trim() && `Enter the ${lower(nameLabel)}`,
      code: !!code && !code.optional && !values.code?.trim() && `Enter the ${lower(codeLabel)}`,
    };
    if (!check({ ...own, ...required } as Partial<Record<keyof V & string, string | false>>)) return;
    setSaving(true);
    setFailed(null);
    const reason = await onSubmit(values);
    setSaving(false);
    if (reason) setFailed(reason);
    else onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit" : "Add"} {noun}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <FormField label={nameLabel} required={!name.optional} optional={name.optional} hint={hintOf(name)} error={errors.name}>
            <Input
              value={values.name}
              placeholder={name.placeholder}
              className={name.className}
              onChange={(e) => patch({ name: e.target.value, ...(code?.follow && !editing ? { code: code.follow(e.target.value) } : {}) })}
            />
          </FormField>
          {code && (
            <FormField label={codeLabel} required={!code.optional} optional={code.optional} hint={code.locked || hintOf(code)} error={errors.code}>
              <Input
                value={values.code ?? ""}
                placeholder={code.placeholder}
                className={code.className}
                disabled={!!code.locked}
                autoCapitalize={code.clean ? "none" : undefined}
                onChange={(e) => patch({ code: code.clean ? code.clean(e.target.value) : e.target.value })}
              />
            </FormField>
          )}
          {extra?.({ values, set, errors })}
          {details && (
            <FormField label="Description" optional>
              <Textarea rows={3} value={values.description ?? ""} placeholder={details.placeholder} onChange={(e) => patch({ description: e.target.value })} />
            </FormField>
          )}
          <FormToggle
            label={enabled?.label ?? "Enabled"}
            hint={enabled?.hint ?? "Show in dropdowns"}
            checked={values.enabled}
            onChange={(on) => patch({ enabled: on })}
          />
        </div>
        <FormFooter
          onCancel={() => onOpenChange(false)}
          onSubmit={() => void submit()}
          submitLabel={editing ? "Save changes" : `Add ${noun}`}
          saving={saving}
          error={failed}
        />
      </DialogContent>
    </Dialog>
  );
}

/** View / Edit / Delete icons of a master row; each says which row it is for. */
export function MasterRowActions({
  name,
  record,
  viewTitle,
  onEdit,
  onDelete,
}: {
  name: string;
  record: object;
  viewTitle: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="inline-flex gap-1">
      <RecordViewButton record={record} name={name} title={viewTitle} onEdit={onEdit} />
      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground" onClick={onEdit} aria-label={`Edit ${name}`} title="Edit">
        <Edit2 className="h-4 w-4" />
      </Button>
      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive" onClick={onDelete} aria-label={`Delete ${name}`} title="Delete">
        <Trash2 className="h-4 w-4" />
      </Button>
    </div>
  );
}
