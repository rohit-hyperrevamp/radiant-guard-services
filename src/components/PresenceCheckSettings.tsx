import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchSelect } from "@/components/SearchSelect";
import { confirmAction } from "@/components/ConfirmProvider";
import { useUnits } from "@/lib/admin-data";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { errorMessage } from "@/lib/form-copy";
import {
  DEFAULT_PRESENCE_SETTINGS,
  MAX_CHECKS_PER_DUTY,
  minutesUntilMissed,
  presenceSettingsError,
  type PresenceCheckSettings,
} from "@/lib/presence-check-schedule";
import {
  canEditPresenceChecks,
  deleteSitePresenceSettings,
  fetchPresenceSettings,
  savePresenceSettings,
  type PresenceSettingsRow,
} from "@/lib/presence-checks";

const KEY = ["presence-check-settings"] as const;

const pick = (r: PresenceSettingsRow | PresenceCheckSettings): PresenceCheckSettings => ({
  enabled: r.enabled,
  checks_per_shift: r.checks_per_shift,
  min_gap_minutes: r.min_gap_minutes,
  response_window_minutes: r.response_window_minutes,
  reminder_interval_minutes: r.reminder_interval_minutes,
  max_reminders: r.max_reminders,
});

const summary = (s: PresenceCheckSettings) =>
  !s.enabled || s.checks_per_shift === 0
    ? "Off"
    : `${s.checks_per_shift} check${s.checks_per_shift === 1 ? "" : "s"} a duty · missed after ${minutesUntilMissed(s)} min`;

/**
 * Radar > Attendance Rules: random presence checks. One default for every site plus
 * optional per-site rules. Saved through presence_check_save_settings (Access Control
 * field_sense Day Patrol Edit); the server picks the times and rings the guards.
 */
export function PresenceCheckSettingsSection() {
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const canEditQ = useQuery({
    queryKey: ["presence-check-can-edit"],
    enabled: session,
    queryFn: canEditPresenceChecks,
  });
  const canEdit = canEditQ.data === true;
  const settingsQ = useQuery({ queryKey: KEY, enabled: session, queryFn: fetchPresenceSettings });
  const { units } = useUnits();
  const unitName = useMemo(() => new Map(units.map((u) => [u.id, u.name])), [units]);
  const rows = settingsQ.data ?? [];
  const defaultRow = rows.find((r) => r.unit_id == null);
  const siteRows = rows
    .filter((r) => r.unit_id != null)
    .sort((a, b) => (unitName.get(a.unit_id!) ?? "").localeCompare(unitName.get(b.unit_id!) ?? ""));

  const save = useMutation({
    mutationFn: async ({ unitId, s }: { unitId: string | null; s: PresenceCheckSettings }) => {
      const err = presenceSettingsError(s);
      if (err) throw new Error(err);
      await savePresenceSettings(unitId, s);
    },
    onSuccess: (_d, v) => {
      toast.success(v.unitId ? "Site rule saved" : "Presence check settings saved");
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (unitId: string) => deleteSitePresenceSettings(unitId),
    onSuccess: () => {
      toast.success("Site now follows the default");
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });

  const [siteId, setSiteId] = useState("");
  const [siteDraft, setSiteDraft] = useState<PresenceCheckSettings>(DEFAULT_PRESENCE_SETTINGS);
  const siteOptions = useMemo(
    () =>
      units
        .filter((u) => u.status === "active")
        .map((u) => ({ value: u.id, label: u.name, hint: u.code })),
    [units],
  );

  return (
    <section className="rounded-2xl border border-border/60 bg-card">
      <div className="border-b border-border/60 px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">Presence checks</h2>
        <p className="text-xs text-muted-foreground">
          The phone of a guard on duty rings at random times, different for every guard and every
          day. The guard sends a full photo in uniform and the place is checked. It rings again
          until answered, then counts as missed and the guard's field officer is told. A guard who
          stays after the duty hours is checked too, at the same pace. No check after End duty.
        </p>
      </div>
      <div className="border-b border-border/60 px-4 py-4">
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Default for every site
        </h3>
        {settingsQ.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <SettingsForm
            key={defaultRow?.updated_at ?? "default"}
            initial={defaultRow ? pick(defaultRow) : DEFAULT_PRESENCE_SETTINGS}
            disabled={!canEdit}
            busy={save.isPending}
            onSave={(s) => save.mutate({ unitId: null, s })}
          />
        )}
      </div>
      <div className="px-4 py-4">
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Site rules
        </h3>
        <p className="mb-3 text-xs text-muted-foreground">
          A site rule replaces the default for that site.
        </p>
        {canEdit && (
          <div className="mb-4 space-y-3 rounded-xl border border-border/60 p-3">
            <div className="max-w-md">
              <SearchSelect
                value={siteId}
                onChange={(v) => {
                  setSiteId(v);
                  const existing = siteRows.find((r) => r.unit_id === v);
                  setSiteDraft(
                    existing
                      ? pick(existing)
                      : defaultRow
                        ? pick(defaultRow)
                        : DEFAULT_PRESENCE_SETTINGS,
                  );
                }}
                options={siteOptions}
                placeholder="Choose a site"
                ariaLabel="Site for a presence check rule"
              />
            </div>
            {siteId && (
              <SettingsForm
                key={`${siteId}:${JSON.stringify(siteDraft)}`}
                initial={siteDraft}
                disabled={!canEdit}
                busy={save.isPending}
                saveText="Save site rule"
                onSave={(s) =>
                  save.mutate({ unitId: siteId, s }, { onSuccess: () => setSiteId("") })
                }
              />
            )}
          </div>
        )}
        {siteRows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No site rules. Every site follows the default.
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {siteRows.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-foreground">
                    {unitName.get(r.unit_id!) ?? "Site"}
                  </div>
                  <div className="text-xs text-muted-foreground">{summary(pick(r))}</div>
                </div>
                {canEdit && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit rule for ${unitName.get(r.unit_id!) ?? "site"}`}
                      onClick={() => {
                        setSiteId(r.unit_id!);
                        setSiteDraft(pick(r));
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove rule for ${unitName.get(r.unit_id!) ?? "site"}`}
                      disabled={remove.isPending}
                      onClick={async () => {
                        const ok = await confirmAction({
                          title: "Remove this site rule?",
                          description: `${unitName.get(r.unit_id!) ?? "This site"} will follow the default presence check settings.`,
                          confirmText: "Remove rule",
                          cancelText: "Keep rule",
                          destructive: true,
                        });
                        if (ok) remove.mutate(r.unit_id!);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function SettingsForm({
  initial,
  disabled,
  busy,
  onSave,
  saveText = "Save",
}: {
  initial: PresenceCheckSettings;
  disabled: boolean;
  busy: boolean;
  onSave: (s: PresenceCheckSettings) => void;
  saveText?: string;
}) {
  const [s, setS] = useState<PresenceCheckSettings>(initial);
  const set = <K extends keyof PresenceCheckSettings>(k: K, v: PresenceCheckSettings[K]) =>
    setS((p) => ({ ...p, [k]: v }));
  const num = (
    k:
      | "min_gap_minutes"
      | "response_window_minutes"
      | "reminder_interval_minutes"
      | "max_reminders",
    label: string,
    min: number,
    max: number,
  ) => (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        type="number"
        min={min}
        max={max}
        value={s[k]}
        disabled={disabled}
        className="h-9 w-28"
        onChange={(e) => set(k, Math.round(Number(e.target.value)))}
      />
    </label>
  );
  const err = presenceSettingsError(s);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex items-center gap-2 text-sm">
          <Switch
            checked={s.enabled}
            disabled={disabled}
            onCheckedChange={(v) => set("enabled", v)}
            aria-label="Presence checks on"
          />
          {s.enabled ? "On" : "Off"}
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Checks in a duty
          <Select
            value={String(s.checks_per_shift)}
            disabled={disabled}
            onValueChange={(v) => set("checks_per_shift", Number(v))}
          >
            <SelectTrigger className="h-9 w-28" aria-label="Checks in a duty">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: MAX_CHECKS_PER_DUTY + 1 }, (_, n) => n).map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        {num("min_gap_minutes", "Not within (min) of start / end duty", 0, 360)}
        {num("response_window_minutes", "Time to answer (min)", 5, 120)}
        {num("reminder_interval_minutes", "Ring again every (min)", 5, 120)}
        {num("max_reminders", "Reminders", 0, 5)}
      </div>
      <p className={err ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
        {err ??
          `First ring, then ${s.max_reminders} reminder${s.max_reminders === 1 ? "" : "s"} every ${s.reminder_interval_minutes} min; missed ${minutesUntilMissed(s)} min after the first ring.`}
      </p>
      {!disabled && (
        <Button size="sm" disabled={busy || !!err} onClick={() => onSave(s)}>
          {saveText}
        </Button>
      )}
    </div>
  );
}
