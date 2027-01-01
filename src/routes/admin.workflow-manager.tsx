import { FormField } from "@/components/FormField";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Edit2, Plus, Trash2, Workflow as WorkflowIcon } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  fetchWorkflows,
  fetchWorkflowSteps,
  updateWorkflow,
  countStepApprovers,
  upsertWorkflowStep,
  deleteWorkflowStep,
  reorderWorkflowSteps,
  type WorkflowDefinition,
  type WorkflowStep,
} from "@/lib/workflows";
import { confirmAction } from "@/components/ConfirmProvider";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/workflow-manager")({
  component: WorkflowManagerPage,
});

const MODULE = "Workflow Manager";

type StepDraft = {
  id?: string;
  name: string;
  key: string;
  description: string;
  approver_role_key: string;
  approver_candidate_ids?: string[];
  approver_department_id?: string | null;
  approver_role_keys?: string[];
  approver_designation_ids?: string[];
  action_label: string;
  is_active: boolean;
};

const emptyDraft: StepDraft = {
  name: "",
  key: "",
  description: "",
  approver_role_key: "",
  action_label: "Approve",
  is_active: true,
};

function WorkflowManagerPage() {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<StepDraft | null>(null);

  const { data: workflows = [], isLoading } = useQuery({
    queryKey: ["admin", "workflow-definitions"],
    queryFn: fetchWorkflows,
  });

  const { data: roles = [] } = useQuery({
    queryKey: ["admin", "roles", "workflow-manager"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("roles" as never)
        // `roles` has no enabled flag live — every saved role is selectable.
        .select("key,name")
        .order("name");
      if (error) throw error;
      return (data as unknown as Array<{ key: string; name: string }>) ?? [];
    },
  });

  const { data: people = [] } = useQuery({
    queryKey: ["admin", "workflow-people"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from("candidates" as never)
        .select("id,full_name,employee_code,department_id")
        .in("status", ["active", "approved"]).not("role_key", "in", "(guard,security_guard)")
        .order("full_name").limit(5000);
      return ((data ?? []) as unknown) as Array<{ id: string; full_name: string; employee_code: string | null; department_id: string | null }>;
    },
  });
  const { data: departments = [] } = useQuery({
    queryKey: ["admin", "workflow-departments"],
    queryFn: async () => {
      const { data } = await supabase.from("departments" as never).select("id,name").order("name");
      return ((data ?? []) as unknown) as Array<{ id: string; name: string }>;
    },
  });
  const [personSearch, setPersonSearch] = useState("");
  const { data: designations = [] } = useQuery({
    queryKey: ["admin", "workflow-designations"],
    queryFn: async () => {
      const { data } = await supabase.from("designations" as never).select("id,name").eq("enabled" as never, true as never).order("name");
      return ((data ?? []) as unknown) as Array<{ id: string; name: string }>;
    },
  });
  const [desigSearch, setDesigSearch] = useState("");
  const stepRoles = (s: { approver_role_key: string; approver_role_keys?: string[] }) =>
    Array.from(new Set([s.approver_role_key, ...(s.approver_role_keys ?? [])].filter(Boolean)));
  const approverLabel = (s: WorkflowStep) => {
    const names = (s.approver_candidate_ids ?? []).map((id) => people.find((p) => p.id === id)?.full_name ?? "Person");
    const dept = s.approver_department_id ? departments.find((d) => d.id === s.approver_department_id)?.name : null;
    const desigs = (s.approver_designation_ids ?? []).map((id) => designations.find((d) => d.id === id)?.name ?? "Designation");
    if (names.length || dept || desigs.length)
      return [...desigs.map((d) => `${d} (designation)`), dept ? `${dept} department` : null, ...names].filter(Boolean).join(", ");
    return stepRoles(s).map(roleLabel).join(", ");
  };

  const active: WorkflowDefinition | null = useMemo(() => {
    if (workflows.length === 0) return null;
    return workflows.find((w) => w.id === selectedId) ?? workflows[0];
  }, [workflows, selectedId]);

  const { data: steps = [] } = useQuery({
    queryKey: ["admin", "workflow-steps", active?.id],
    queryFn: () => fetchWorkflowSteps(active!.id),
    enabled: !!active?.id,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin", "workflow-definitions"] });
    qc.invalidateQueries({ queryKey: ["admin", "workflow-steps"] });
  };

  const toggleWorkflow = useMutation({
    mutationFn: async ({ wf, value }: { wf: WorkflowDefinition; value: boolean }) => {
      await updateWorkflow(wf.id, { is_active: value });
      void logActivity({
        module: MODULE,
        action: value ? "enable" : "disable",
        entityType: "workflow_definitions",
        entityId: wf.id,
        entityLabel: wf.name,
      });
    },
    onSuccess: () => {
      invalidate();
      toast.success("Workflow updated");
    },
    onError: (e) => toast.error(errorText(e, "Update failed")),
  });

  const saveStep = useMutation({
    mutationFn: async (d: StepDraft) => {
      if (!active) throw new Error("No workflow selected");
      if (!d.name.trim()) throw new Error("Step name is required");
      const roleKeys = stepRoles(d);
      if (!roleKeys.length && !(d.approver_candidate_ids?.length) && !d.approver_department_id && !(d.approver_designation_ids?.length))
        throw new Error("Choose who approves: a role, designation, department or person");
      const nextOrder = steps.length === 0 ? 1 : Math.max(...steps.map((s) => s.step_order)) + 1;
      await upsertWorkflowStep({
        id: d.id,
        workflow_id: active.id,
        name: d.name.trim(),
        key: (d.key || d.name).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_"),
        description: d.description.trim(),
        approver_role_key: roleKeys[0] ?? "",
        approver_role_keys: roleKeys,
        action_label: d.action_label.trim() || "Approve",
        is_active: d.is_active,
        ...(d.approver_candidate_ids !== undefined ? { approver_candidate_ids: d.approver_candidate_ids } : {}),
        ...(d.approver_department_id !== undefined ? { approver_department_id: d.approver_department_id } : {}),
        ...(d.approver_designation_ids !== undefined ? { approver_designation_ids: d.approver_designation_ids } : {}),
        ...(d.id ? {} : { step_order: nextOrder }),
      } as Partial<WorkflowStep> & { workflow_id: string });
      void logActivity({
        module: MODULE,
        action: d.id ? "update" : "create",
        entityType: "workflow_steps",
        entityId: d.id,
        entityLabel: d.name,
        details: d as unknown as Record<string, unknown>,
      });
    },
    onSuccess: () => {
      invalidate();
      setDraft(null);
      toast.success("Step saved");
    },
    onError: (e) => toast.error(errorText(e, "Save failed")),
  });

  /** An active step must have someone who can approve it — ask before saving one that nobody can. */
  const trySave = async (d: StepDraft) => {
    if (d.is_active) {
      const n = await countStepApprovers({
        roles: stepRoles(d),
        designations: d.approver_designation_ids ?? [],
        department: d.approver_department_id ?? null,
        people: d.approver_candidate_ids ?? [],
      }).catch(() => null);
      if (n === 0) {
        const ok = await confirmAction({
          title: "Nobody active can approve this step",
          description:
            "The people, role or designation you chose have no active employee. Requests will stop here until you add someone.",
          confirmText: "Save anyway",
          cancelText: "Choose someone",
        });
        if (!ok) return;
      }
    }
    saveStep.mutate(d);
  };

  const removeStep = useMutation({
    mutationFn: async (step: WorkflowStep) => {
      await deleteWorkflowStep(step.id);
      const rest = steps.filter((s) => s.id !== step.id).map((s) => s.id);
      // A later step with requests waiting keeps its number; a gap between numbers does no harm.
      if (rest.length > 0) await reorderWorkflowSteps(rest).catch(() => undefined);
      void logActivity({
        module: MODULE,
        action: "delete",
        entityType: "workflow_steps",
        entityId: step.id,
        entityLabel: step.name,
      });
    },
    onSuccess: () => {
      invalidate();
      toast.success("Step removed");
    },
    onError: (e) => toast.error(errorText(e, "Delete failed")),
  });

  const move = useMutation({
    mutationFn: async ({ index, dir }: { index: number; dir: -1 | 1 }) => {
      const ids = steps.map((s) => s.id);
      const target = index + dir;
      if (target < 0 || target >= ids.length) return;
      [ids[index], ids[target]] = [ids[target], ids[index]];
      await reorderWorkflowSteps(ids);
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(errorText(e, "Reorder failed")),
  });

  const roleLabel = (key: string) => roles.find((r) => r.key === key)?.name ?? key ?? "—";

  type Step = (typeof steps)[number];
  const toggleStep = (s: Step, v: boolean) =>
    void trySave({
      id: s.id,
      name: s.name,
      key: s.key,
      description: s.description,
      approver_role_key: s.approver_role_key,
      approver_role_keys: s.approver_role_keys ?? [],
      approver_candidate_ids: s.approver_candidate_ids ?? [],
      approver_department_id: s.approver_department_id ?? null,
      approver_designation_ids: s.approver_designation_ids ?? [],
      action_label: s.action_label,
      is_active: v,
    });
  const editStep = (s: Step) =>
    setDraft({
      id: s.id,
      name: s.name,
      key: s.key,
      description: s.description,
      approver_role_key: s.approver_role_key,
      approver_candidate_ids: s.approver_candidate_ids ?? [],
      approver_department_id: s.approver_department_id ?? null,
      approver_role_keys: s.approver_role_keys ?? [],
      approver_designation_ids: s.approver_designation_ids ?? [],
      action_label: s.action_label,
      is_active: s.is_active,
    });
  const deleteStep = async (s: Step) => {
    const ok = await confirmAction({
      title: `Remove “${s.name}”?`,
      description: "This step will no longer be part of the approval chain.",
      confirmText: "Remove",
      destructive: true,
    });
    if (ok) removeStep.mutate(s);
  };

  return (
    <div>
      <PageHeader
        title="Workflows"
        description="Configure approval workflows and the role that owns each step."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Workflows" }]}
      />

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading workflows…</p>
      ) : workflows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No workflows configured yet.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
          <div className="space-y-2">
            {workflows.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setSelectedId(w.id)}
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  active?.id === w.id
                    ? "border-primary bg-primary/5"
                    : "border-border bg-card hover:bg-secondary/40"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
                    <WorkflowIcon className="h-4 w-4 text-muted-foreground" />
                    {w.name}
                  </span>
                  <Badge variant={w.is_active ? "default" : "secondary"}>
                    {w.is_active ? "Active" : "Off"}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{w.description || w.key}</p>
              </button>
            ))}
          </div>

          {active && (
            <div className="overflow-hidden rounded-2xl border border-border bg-card">
              <div className="flex flex-col gap-3 border-b border-border bg-accent/10 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-foreground">{active.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {steps.length} step{steps.length === 1 ? "" : "s"} · entity: {active.entity_type || "—"}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <Label className="text-xs text-muted-foreground">Enabled</Label>
                    <Switch
                      checked={active.is_active}
                      aria-label={`${active.name} enabled`}
                      onCheckedChange={(v) => toggleWorkflow.mutate({ wf: active, value: v })}
                    />
                  </div>
                  <Button size="sm" className="h-9 rounded-lg" onClick={() => setDraft({ ...emptyDraft })}>
                    <Plus className="mr-1.5 h-4 w-4" />
                    Add step
                  </Button>
                </div>
              </div>

              <ol className="divide-y divide-border sm:hidden" aria-label="Approval steps">
                {steps.map((s, idx) => (
                  <li key={s.id} className="flex flex-col gap-2.5 px-4 py-3.5">
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-secondary text-[12px] font-semibold tabular-nums text-muted-foreground">{s.step_order}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-semibold text-foreground">{s.name}</p>
                        <p className="truncate text-[13px] text-muted-foreground">{approverLabel(s)}</p>
                        {s.description && <p className="mt-0.5 line-clamp-2 text-[12px] text-muted-foreground">{s.description}</p>}
                      </div>
                      <Switch checked={s.is_active} aria-label={`${s.name} active`} onCheckedChange={(v) => toggleStep(s, v)} />
                    </div>
                    <div className="flex items-center gap-2 pl-10">
                      <span className="mr-auto truncate rounded-full bg-secondary px-2.5 py-1 text-[12px] font-medium text-foreground/80">{s.action_label || "Approve"}</span>
                      <Button size="icon" variant="ghost" className="h-9 w-9 rounded-full bg-secondary" disabled={idx === 0} onClick={() => move.mutate({ index: idx, dir: -1 })} aria-label={`Move ${s.name} up`}><ArrowUp className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" className="h-9 w-9 rounded-full bg-secondary" disabled={idx === steps.length - 1} onClick={() => move.mutate({ index: idx, dir: 1 })} aria-label={`Move ${s.name} down`}><ArrowDown className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" className="h-9 w-9 rounded-full bg-secondary" onClick={() => editStep(s)} aria-label={`Edit ${s.name}`}><Edit2 className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" className="h-9 w-9 rounded-full bg-secondary text-destructive" onClick={() => void deleteStep(s)} aria-label={`Delete ${s.name}`}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  </li>
                ))}
                {steps.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">No steps yet — add the first approval step.</li>}
              </ol>
              <div className="hidden overflow-x-auto sm:block">
                <table className="ios-table w-full text-sm">
                  <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3">#</th>
                      <th className="px-5 py-3">Step</th>
                      <th className="px-5 py-3">Who approves</th>
                      <th className="px-5 py-3">Button text</th>
                      <th className="px-5 py-3">Active</th>
                      <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {steps.map((s, idx) => (
                      <tr key={s.id} className="hover:bg-secondary/30">
                        <td className="px-5 py-3 font-mono text-muted-foreground">{s.step_order}</td>
                        <td className="px-5 py-3">
                          <p className="font-medium text-foreground">{s.name}</p>
                          {s.description && (
                            <p className="text-xs text-muted-foreground">{s.description}</p>
                          )}
                        </td>
                        <td className="px-5 py-3 text-foreground/90">{approverLabel(s)}</td>
                        <td className="px-5 py-3 text-foreground/90">{s.action_label || "Approve"}</td>
                        <td className="px-5 py-3">
                          <Switch
                            checked={s.is_active}
                            aria-label={`${s.name} active`}
                            onCheckedChange={(v) =>
                              void trySave({
                                id: s.id,
                                name: s.name,
                                key: s.key,
                                description: s.description,
                                approver_role_key: s.approver_role_key,
                                approver_role_keys: s.approver_role_keys ?? [],
                                approver_candidate_ids: s.approver_candidate_ids ?? [],
                                approver_department_id: s.approver_department_id ?? null,
                                approver_designation_ids: s.approver_designation_ids ?? [],
                                action_label: s.action_label,
                                is_active: v,
                              })
                            }
                          />
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0"
                              disabled={idx === 0}
                              onClick={() => move.mutate({ index: idx, dir: -1 })}
                              aria-label={`Move ${s.name} up`}
                            >
                              <ArrowUp className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0"
                              disabled={idx === steps.length - 1}
                              onClick={() => move.mutate({ index: idx, dir: 1 })}
                              aria-label={`Move ${s.name} down`}
                            >
                              <ArrowDown className="h-4 w-4" />
                            </Button>
                            <RecordViewButton record={s} name={s.name} title="Workflow step details" />
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0"
                              onClick={() =>
                                setDraft({
                                  id: s.id,
                                  name: s.name,
                                  key: s.key,
                                  description: s.description,
                                  approver_role_key: s.approver_role_key,
                                  approver_candidate_ids: s.approver_candidate_ids ?? [],
                                  approver_department_id: s.approver_department_id ?? null,
                                  approver_role_keys: s.approver_role_keys ?? [],
                                  approver_designation_ids: s.approver_designation_ids ?? [],
                                  action_label: s.action_label,
                                  is_active: s.is_active,
                                })
                              }
                              aria-label={`Edit ${s.name}`}
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                              onClick={async () => {
                                const ok = await confirmAction({
                                  title: `Remove “${s.name}”?`,
                                  description: "This step will no longer be part of the approval chain.",
                                  confirmText: "Remove",
                                  destructive: true,
                                });
                                if (ok) removeStep.mutate(s);
                              }}
                              aria-label={`Delete ${s.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {steps.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-5 py-8 text-center text-sm text-muted-foreground">
                          No steps yet — add the first approval step.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit step" : "Add step"}</DialogTitle>
            <DialogDescription>
              Steps run in order. Pick roles — or, more precisely, designations, a department or named people (then only they approve).
              Designation + department means that position in that department (e.g. Head · HR = the HR Head), so whoever holds it later approves automatically.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <FormField label="Step name">
                <Input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Operations Manager review"
                />
              </FormField>
              <FormField label="Approver roles" hint="Everyone with any of these roles can approve.">
                <div className="flex flex-wrap gap-1.5">
                  {roles.map((r) => {
                    const on = stepRoles(draft).includes(r.key);
                    return (
                      <button key={r.key} type="button"
                        onClick={() => {
                          const next = on ? stepRoles(draft).filter((k) => k !== r.key) : [...stepRoles(draft), r.key];
                          setDraft({ ...draft, approver_role_key: next[0] ?? "", approver_role_keys: next });
                        }}
                        className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${on ? "border-accent bg-accent text-accent-foreground" : "border-border hover:border-accent/60"}`}>
                        {r.name}
                      </button>
                    );
                  })}
                </div>
              </FormField>
              <FormField label="Or only these designations" optional hint="Follows the position, not the person.">
                <div className="mb-2 flex flex-wrap gap-1">
                  {(draft.approver_designation_ids ?? []).map((id) => (
                    <Badge key={id} variant="secondary" className="cursor-pointer" onClick={() =>
                      setDraft({ ...draft, approver_designation_ids: (draft.approver_designation_ids ?? []).filter((x) => x !== id) })}>
                      {designations.find((d) => d.id === id)?.name ?? "Designation"} ✕
                    </Badge>
                  ))}
                </div>
                <Input placeholder="Search a designation, e.g. HR Head…" value={desigSearch} onChange={(e) => setDesigSearch(e.target.value)} />
                {desigSearch.trim().length >= 2 && (
                  <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-border">
                    {designations.filter((d) => d.name.toLowerCase().includes(desigSearch.toLowerCase()))
                      .filter((d) => !(draft.approver_designation_ids ?? []).includes(d.id)).slice(0, 20).map((d) => (
                      <button key={d.id} type="button" className="block w-full px-3 py-1.5 text-left text-sm hover:bg-secondary"
                        onClick={() => { setDraft({ ...draft, approver_designation_ids: [...(draft.approver_designation_ids ?? []), d.id] }); setDesigSearch(""); }}>
                        {d.name}
                      </button>
                    ))}
                  </div>
                )}
              </FormField>
              <FormField label="Department" optional hint="With designations: only that position in this department.">
                <Select
                  value={draft.approver_department_id ?? "none"}
                  onValueChange={(v) => setDraft({ ...draft, approver_department_id: v === "none" ? null : v })}
                >
                  <SelectTrigger><SelectValue placeholder="Any" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">— No department —</SelectItem>
                    {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Or only these people" optional>
                <div className="mb-2 flex flex-wrap gap-1">
                  {(draft.approver_candidate_ids ?? []).map((id) => (
                    <Badge key={id} variant="secondary" className="cursor-pointer" onClick={() =>
                      setDraft({ ...draft, approver_candidate_ids: (draft.approver_candidate_ids ?? []).filter((x) => x !== id) })}>
                      {people.find((p) => p.id === id)?.full_name ?? "Person"} ✕
                    </Badge>
                  ))}
                </div>
                <Input placeholder="Search a person to add…" value={personSearch} onChange={(e) => setPersonSearch(e.target.value)} />
                {personSearch.trim().length >= 2 && (
                  <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-border">
                    {people.filter((p) => `${p.full_name} ${p.employee_code ?? ""}`.toLowerCase().includes(personSearch.toLowerCase()))
                      .filter((p) => !(draft.approver_candidate_ids ?? []).includes(p.id)).slice(0, 20).map((p) => (
                      <button key={p.id} type="button" className="block w-full px-3 py-1.5 text-left text-sm hover:bg-secondary"
                        onClick={() => { setDraft({ ...draft, approver_candidate_ids: [...(draft.approver_candidate_ids ?? []), p.id] }); setPersonSearch(""); }}>
                        {p.full_name} {p.employee_code ? <span className="text-xs text-muted-foreground">({p.employee_code})</span> : null}
                      </button>
                    ))}
                  </div>
                )}
              </FormField>
              <FormField label="Action label">
                <Input
                  value={draft.action_label}
                  onChange={(e) => setDraft({ ...draft, action_label: e.target.value })}
                  placeholder="Approve"
                />
              </FormField>
              <FormField label="Description">
                <Textarea
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  rows={3}
                />
              </FormField>
              <div className="flex items-center gap-2">
                <Switch
                  checked={draft.is_active}
                  aria-label="Active"
                  onCheckedChange={(v) => setDraft({ ...draft, is_active: v })}
                />
                <Label className="text-xs">Active</Label>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button disabled={saveStep.isPending} onClick={() => draft && void trySave(draft)}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
