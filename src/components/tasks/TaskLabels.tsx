import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Tag } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { LABEL_COLOURS, labelClasses, type LabelColour } from "@/lib/task-ui";
import { matchesSearch } from "@/lib/search-match";
import { cn } from "@/lib/utils";

export type TaskLabel = { id: string; name: string; colour: string; archived: boolean };

const db = supabase as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The shared label set (small table, cached for the session). */
export function useTaskLabels() {
  const ready = useHasSupabaseSession();
  return useQuery({
    queryKey: ["task-labels"],
    enabled: ready,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await db
        .from("task_labels")
        .select("id,name,colour,archived")
        .order("name")
        .limit(500);
      if (error) throw error;
      return (data ?? []) as TaskLabel[];
    },
  });
}

export function LabelChip({
  label,
  className,
}: {
  label: Pick<TaskLabel, "name" | "colour">;
  className?: string;
}) {
  const c = labelClasses(label.colour);
  return (
    <span
      className={cn(
        "inline-flex max-w-[12rem] shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ring-1 ring-inset",
        c.chip,
        className,
      )}
    >
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", c.dot)} />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

/** Chips for a task's label ids (unknown / archived ids are skipped quietly). */
export function LabelChips({
  ids,
  labels,
  max = 3,
}: {
  ids: string[] | null | undefined;
  labels: Map<string, TaskLabel>;
  max?: number;
}) {
  const list = (ids ?? []).map((id) => labels.get(id)).filter((l): l is TaskLabel => !!l);
  if (!list.length) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {list.slice(0, max).map((l) => (
        <LabelChip key={l.id} label={l} />
      ))}
      {list.length > max && (
        <span className="text-[11px] text-muted-foreground">+{list.length - max}</span>
      )}
    </span>
  );
}

/** Choose labels; people who may create tasks can also add a new label (name + colour). */
export function LabelPicker({
  value,
  onChange,
  canCreate,
  disabled,
  me,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  canCreate: boolean;
  disabled?: boolean;
  me: string | null;
}) {
  const q = useTaskLabels();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [colour, setColour] = useState<LabelColour>("blue");
  const [saving, setSaving] = useState(false);
  const all = (q.data ?? []).filter((l) => !l.archived || value.includes(l.id));
  const shown = all.filter((l) => matchesSearch(search, [l.name]));
  const selected = new Set(value);
  const exact = all.some((l) => l.name.trim().toLowerCase() === search.trim().toLowerCase());
  const create = async () => {
    const name = search.trim();
    if (!name || !me) return;
    setSaving(true);
    const { data, error } = await db
      .from("task_labels")
      .insert({ name, colour, created_by: me })
      .select("id,name,colour,archived")
      .single();
    setSaving(false);
    if (error)
      return toast.error(
        error.message.includes("task_labels_name_uq")
          ? "A label with this name already exists"
          : error.message,
      );
    qc.setQueryData<TaskLabel[]>(["task-labels"], (old) =>
      [...(old ?? []), data as TaskLabel].sort((a, b) => a.name.localeCompare(b.name)),
    );
    onChange([...value, (data as TaskLabel).id]);
    setSearch("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((id) => {
        const l = (q.data ?? []).find((x) => x.id === id);
        return l ? <LabelChip key={id} label={l} /> : null;
      })}
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1 rounded-full px-2.5 text-xs"
            disabled={disabled}
          >
            <Tag className="h-3.5 w-3.5" /> {value.length ? "Change labels" : "Add labels"}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] space-y-2 p-3">
          <Input
            placeholder={canCreate ? "Search or type a new label…" : "Search labels…"}
            value={search}
            maxLength={40}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search labels"
          />
          <div className="max-h-56 space-y-0.5 overflow-y-auto">
            {shown.map((l) => (
              <button
                key={l.id}
                type="button"
                data-no-confirm="true"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                onClick={() =>
                  onChange(selected.has(l.id) ? value.filter((x) => x !== l.id) : [...value, l.id])
                }
              >
                <Check
                  className={cn(
                    "h-4 w-4 shrink-0",
                    selected.has(l.id) ? "opacity-100" : "opacity-0",
                  )}
                />
                <LabelChip label={l} />
              </button>
            ))}
            {!q.isLoading && shown.length === 0 && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">No labels yet.</p>
            )}
          </div>
          {canCreate && search.trim() && !exact && (
            <div className="space-y-2 border-t border-border pt-2">
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Label colour">
                {LABEL_COLOURS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={colour === c}
                    aria-label={c}
                    data-no-confirm="true"
                    onClick={() => setColour(c)}
                    className={cn(
                      "h-6 w-6 rounded-full ring-offset-2 ring-offset-background",
                      labelClasses(c).dot,
                      colour === c && "ring-2 ring-foreground/60",
                    )}
                  />
                ))}
              </div>
              <Button
                type="button"
                size="sm"
                className="w-full gap-1"
                disabled={saving}
                data-no-confirm="true"
                onClick={create}
              >
                <Plus className="h-3.5 w-3.5" /> New label “{search.trim()}”
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
