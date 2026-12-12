import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { format, formatDistanceToNow, isPast } from "date-fns";
import { CheckCircle2, Clock, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { SearchSelect } from "@/components/SearchSelect";
import { TaskRecipients } from '@/components/TaskRecipients';
import { useTaskSummary } from '@/components/TasksSummaryTile';
import { taskFinished, taskSubmitted, taskDeadline } from '@/lib/task-workflow';
import { matchesSearch } from '@/lib/search-match';
import { useHasSupabaseSession } from '@/lib/supabase-ready';
import { confirmAction } from "@/components/ConfirmProvider";
import { PriorityBadge, PRIORITIES, priorityLabel } from "@/components/PriorityBadge";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { logActivity } from "@/lib/activity-log";
import { NamedDocumentsPicker, SavedDocumentRow } from "@/components/NamedDocuments";
import { useFileViewer } from "@/components/FileViewer";
import {
  documentNames,
  documentPath,
  downloadDocument,
  type PendingDocument,
} from "@/lib/named-documents";
import { prepareUpload, withUploadRetry } from "@/lib/robust-upload";
import { cn } from "@/lib/utils";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/tasks")({
  validateSearch: (s: Record<string, unknown>) => ({
    task: typeof s.task === "string" ? s.task : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Tasks | Radiant Guard Services" },
      {
        name: "description",
        content: "Assign, track and complete tasks with due dates, proof and extension requests.",
      },
      { property: "og:title", content: "Tasks | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Assign, track and complete tasks with due dates, proof and extension requests.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TasksPage,
});

type Task = {
  id: string;
  assignment_group_id: string | null;
  review_status: string;
  feedback: string | null;
  title: string;
  description: string;
  created_by: string;
  assignee_id: string;
  department_id: string | null;
  due_at: string | null;
  status: string;
  acknowledged_at: string | null;
  extension_until: string | null;
  extension_reason: string | null;
  completion_note: string | null;
  proof_paths: string[];
  priority: string;
  completed_at: string | null;
  created_at: string;
};
type Ev = {
  id: string;
  task_id: string;
  actor_id: string | null;
  kind: string;
  note: string | null;
  data: Record<string, unknown>;
  created_at: string;
};
type Person = {
  id: string;
  full_name: string | null;
  employee_code: string | null;
  department_id: string | null;
  designation_id?: string | null;
};

const db = supabase as unknown as {
  from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc: (
    f: string,
    a?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

const STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: "New", cls: "bg-accent/15 text-accent" },
  acknowledged: { label: "Acknowledged", cls: "bg-primary/10 text-primary" },
  extension_requested: { label: "More time asked", cls: "bg-accent/20 text-accent-foreground" },
  completed: { label: "Completed", cls: "bg-primary/15 text-primary" },
  cancelled: { label: "Cancelled", cls: "bg-muted text-muted-foreground" },
};
const fmt = (d?: string | null) => (d ? format(new Date(d), "dd MMM yyyy, h:mm a") : "—");
const toLocalInput = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm");

function TasksPage() {
  const { candidateId: roleCandidateId } = useCurrentUserRole();
  const ready = useHasSupabaseSession();
  const summaryQ = useTaskSummary();
  const [groupId, setGroupId] = useState<string | null>(null);
  const meQ = useQuery({
    queryKey: ["task-me"],
    enabled: ready,
    staleTime: 10 * 60_000,
    queryFn: async () => (await db.rpc("current_user_candidate_id")).data as string | null,
  });
  const candidateId = meQ.data ?? roleCandidateId;
  const search = Route.useSearch();
  const qc = useQueryClient();
  const [tab, setTab] = useSessionState<"mine" | "assigned" | "all" | "recent">("admin.tasks:tab", "mine");
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | undefined>(search.task);

  const permsQ = useQuery({
    queryKey: ["task-perms"],
    enabled: ready,
    queryFn: async () => {
      const [a, o, m, d, e] = await Promise.all([
        db.rpc("current_user_can_assign_tasks"),
        db.rpc("current_user_is_task_overseer"),
        db.rpc("current_user_can_manage_tasks"),
        db.rpc("current_user_can_delete_tasks"),
        db.rpc("current_user_can_manage_own_tasks"),
      ]);
      return { canAssign: !!a.data, overseer: !!o.data, manage: !!m.data, canDelete: !!d.data, creatorManage: e.data !== false };
    },
  });
  const tasksQ = useQuery({
    queryKey: ["tasks"],
    enabled: ready,
    refetchInterval: 30_000,
    queryFn: async () => {
      const out: Task[] = [];
      for (let page = 0; ; page++) {
        const { data, error } = await db.from('tasks').select('*').order('created_at', { ascending: false }).order('id').range(page * 500, page * 500 + 499);
        if (error) throw error;
        const batch = (data ?? []) as Task[]; out.push(...batch); if (batch.length < 500) break;
      }
      return out;
    },
  });
  const personIds = useMemo(
    () =>
      Array.from(new Set((tasksQ.data ?? []).flatMap((t) => [t.created_by, t.assignee_id]))).sort(),
    [tasksQ.data],
  );
  const peopleQ = useQuery({
    queryKey: ["task-people", personIds.join(",")],
    enabled: personIds.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const out: Person[] = [];
      for (let i = 0; i < personIds.length; i += 150) {
        const { data, error } = await supabase
          .from("candidates")
          .select("id,full_name,employee_code,department_id,designation_id")
          .in("id", personIds.slice(i, i + 150));
        if (error) throw error;
        out.push(...((data ?? []) as unknown as Person[]));
      }
      return out;
    },
  });
  const desigQ = useQuery({
    queryKey: ["task-designations"],
    staleTime: 30 * 60_000,
    queryFn: async () =>
      new Map(
        (
          ((await supabase.from("designations").select("id,name").limit(1000)).data ?? []) as {
            id: string;
            name: string;
          }[]
        ).map((d) => [d.id, d.name]),
      ),
  });
  const deptQ = useQuery({
    queryKey: ["task-departments"],
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from("departments").select("id,name").order("name");
      return (data ?? []) as { id: string; name: string }[];
    },
  });

  const people = useMemo(() => new Map((peopleQ.data ?? []).map((p) => [p.id, p])), [peopleQ.data]);
  const depts = useMemo(() => new Map((deptQ.data ?? []).map((d) => [d.id, d.name])), [deptQ.data]);
  const name = (id?: string | null) => (id ? (people.get(id)?.full_name ?? "Someone") : "—");
  const role = (id?: string | null) => {
    const p = id ? people.get(id) : undefined;
    return p?.designation_id ? (desigQ.data?.get(p.designation_id) ?? "") : "";
  };
  const nameRole = (id?: string | null) => {
    const r = role(id);
    return r ? `${name(id)} (${r})` : name(id);
  };

  const all = tasksQ.data ?? [];
  const done = taskFinished;
  const lists = {
    mine: all.filter((t) => t.assignee_id === candidateId),
    assigned: all.filter((t) => t.created_by === candidateId),
    all: all.filter((t) => !done(t)),
    recent: all.filter((t) => done(t)),
  };
  const tabs = [
    { k: "mine" as const, l: "My tasks" },
    { k: "assigned" as const, l: "Assigned by me" },
    ...(permsQ.data?.overseer ? [{ k: "all" as const, l: "All open" }] : []),
    { k: "recent" as const, l: "Recent tasks" },
  ];
  const [q, setQ] = useSessionState("admin.tasks:q", "");
  const [prio, setPrio] = useState("all");
  const [st, setSt] = useState("all");
  const tabRows = lists[tab];
  const current = all.find((t) => t.id === openId);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['tasks'] });
    void qc.invalidateQueries({ queryKey: ['task-events'] });
    void qc.invalidateQueries({ queryKey: ['task-proofs'] });
    void qc.invalidateQueries({ queryKey: ['tasks-summary-tile'] });
  };
  const groupKey = (t: Task) => t.assignment_group_id || t.id;
  const groupsByKey = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of tasksQ.data ?? []) {
      const k = t.assignment_group_id || t.id;
      const list = m.get(k);
      if (list) list.push(t);
      else m.set(k, [t]);
    }
    return m;
  }, [tasksQ.data]);
  const statusMatch = (t: Task, s: string) =>
    s === "all" || (s === "pending" ? !done(t) : s === "review" ? taskSubmitted(t) : s === "completed" ? t.status === "completed" && !taskSubmitted(t) : t.status === s);
  // Same filtering as the list, for one status value (used for the list and the status tab counts).
  const displayFor = (s: string) => {
    const filteredRows = tabRows.filter((t) =>
      (prio === "all" || (t.priority ?? "medium") === prio) &&
      statusMatch(t, s) &&
      matchesSearch(q, [t.title, t.description, name(t.created_by), name(t.assignee_id), t.department_id ? depts.get(t.department_id) : '']),
    );
    const listedGroups = new Set<string>();
    const grouped = tab === 'mine' ? filteredRows : filteredRows.filter(t => { const key = groupKey(t); if (listedGroups.has(key)) return false; listedGroups.add(key); return true; });
    return grouped.filter(t => tab === 'mine' || s !== 'completed' || (groupsByKey.get(groupKey(t)) ?? []).every(taskFinished));
  };
  const displayRows = displayFor(st);
  const statusOptions = [
    { value: "all", label: "All" },
    { value: "pending", label: "Pending" },
    { value: "review", label: "For review" },
    ...Object.entries(STATUS).map(([v, x]) => ({ value: v, label: x.label })),
  ];
  const statusTabs = statusOptions
    .map((o) => ({ ...o, count: o.value === st ? displayRows.length : displayFor(o.value).length }))
    .filter((o) => o.value === "all" || o.value === st || o.count > 0);
  const groupMembers = groupId ? all.filter(t => (t.assignment_group_id || t.id) === groupId) : [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tasks"
        description="Assign work with a due time, follow it until it is done, and keep the proof in one place."
        actions={
          <Button onClick={() => setCreating(true)} className="gap-1">
            <Plus className="h-4 w-4" /> New Task
          </Button>
        }
        kpis={
          <>
            {[
              {label: 'Assigned to me', value: summaryQ.data?.mine.total, tab: 'mine', status: 'all'},
              {label: 'My pending work', value: summaryQ.data?.mine.open, tab: 'mine', status: 'pending'},
              {label: 'Awaiting my review', value: summaryQ.data?.created.review, tab: 'assigned', status: 'review'},
              {label: 'Created by me', value: summaryQ.data?.created.total, tab: 'assigned', status: 'all', sub: summaryQ.data ? `${summaryQ.data.created.completed} completed` : undefined},
            ].map(c => (
              <PageStat
                key={c.label}
                label={c.label}
                value={summaryQ.error ? '—' : c.value ?? '…'}
                sub={c.sub}
                active={tab === c.tab && st === c.status}
                onClick={() => {setTab(c.tab as 'mine' | 'assigned');setSt(c.status);}}
              />
            ))}
          </>
        }
      />
      <RegisterCard
        title="Tasks"
        subtitle={tasksQ.isLoading ? "Loading tasks…" : `${displayRows.length.toLocaleString("en-IN")} shown · ${tabs.find((x) => x.k === tab)?.l ?? ""}`}
        tabs={
          <RegisterTabs
            label="Task view"
            value={tab}
            onChange={(v) => setTab(v as typeof tab)}
            items={tabs.map((t) => ({
              value: t.k,
              label: t.l,
              count: t.k === 'mine' ? lists[t.k].length : new Set(lists[t.k].map(x => x.assignment_group_id || x.id)).size,
            }))}
          />
        }
        filters={
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <div className="min-w-0 flex-1">
              {statusTabs.length > 1 && <RegisterTabs label="Task status" value={st} onChange={setSt} items={statusTabs} />}
            </div>
            <SearchSelect
              className="w-full rounded-full lg:w-44"
              value={prio}
              onChange={setPrio}
              options={[
                { value: "all", label: "All priorities" },
                ...PRIORITIES.map((p) => ({ value: p, label: priorityLabel(p) })),
              ]}
            />
          </div>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search task name, person, department…" />}
        count={tasksQ.isLoading ? "" : `${displayRows.length.toLocaleString("en-IN")} task${displayRows.length === 1 ? "" : "s"}`}
      >
      <div className="divide-y divide-border">
        {tasksQ.isLoading && <div className="p-4 text-sm text-muted-foreground">Loading…</div>}
        {!tasksQ.isLoading && displayRows.length === 0 && (
          <div className="p-6 text-center text-sm text-muted-foreground">No tasks here.</div>
        )}
        {tasksQ.error && <p className="p-4 text-sm text-destructive">Could not load tasks: {tasksQ.error.message}</p>}
        {displayRows.map((t) => {
          const members = tab === 'mine' ? [t] : (groupsByKey.get(groupKey(t)) ?? [t]);
          const overdue = t.due_at && !done(t) && isPast(new Date(t.due_at));
          return (
            <button
              key={t.id}
              type="button"
              data-panel="true"
              onClick={() => members.length > 1 ? setGroupId(t.assignment_group_id || t.id) : setOpenId(t.id)}
              className="flex w-full flex-col gap-2 px-4 py-3 text-left transition-colors hover:bg-secondary/60 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5"
            >
              <div className="min-w-0 flex-1">
                <RegisterNameCell
                  name={t.title}
                  avatarText={members.length > 1 ? name(t.created_by) : name(t.assignee_id)}
                  secondary={`${nameRole(t.created_by)} → ${members.length > 1 ? `${members.length} employees` : nameRole(t.assignee_id)}${t.department_id ? ` · ${depts.get(t.department_id) ?? ""}` : ""}`}
                />
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 pl-12 sm:flex-col sm:items-end sm:pl-0">
                <div className="flex items-center gap-1.5">
                  <PriorityBadge p={t.priority} />
                  <span
                    className={cn(
                      "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
                      STATUS[t.status]?.cls,
                    )}
                  >
                    {members.length > 1 ? `${members.filter(taskFinished).length}/${members.length} finished · ${members.filter(taskSubmitted).length} for review` : taskSubmitted(t) ? 'Submitted for review' : STATUS[t.status]?.label ?? t.status}
                  </span>
                </div>
                <span
                  className={cn(
                    "flex items-center gap-1 text-[11px]",
                    overdue ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  <Clock className="h-3 w-3" /> {t.due_at ? fmt(t.due_at) : "No due date"}
                  {overdue ? " · overdue" : ""}
                </span>
              </div>
            </button>
          );
        })}
      </div>
      </RegisterCard>

      {creating && (
        <CreateTaskDialog
          departments={deptQ.data ?? []}
          me={candidateId}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            setTab("assigned");
            refresh();
          }}
        />
      )}
      {groupMembers.length > 0 && <Dialog open onOpenChange={open => { if (!open) setGroupId(null); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>{groupMembers[0]?.title}</DialogTitle></DialogHeader><div className="text-sm text-muted-foreground">{groupMembers.length} recipients · {groupMembers.filter(taskFinished).length} finished · {groupMembers.filter(taskSubmitted).length} awaiting review</div><div className="divide-y divide-border">{groupMembers.map(member => <Button key={member.id} data-panel="true" variant="ghost" className="flex h-auto w-full justify-between gap-3 p-3 text-left" onClick={() => {setGroupId(null); setOpenId(member.id);}}><span className="min-w-0 whitespace-normal">{nameRole(member.assignee_id)}</span><Badge variant="outline">{taskSubmitted(member) ? 'Submitted for review' : STATUS[member.status]?.label}</Badge></Button>)}</div></DialogContent></Dialog>}
      {current && (
        <TaskDialog
          task={current}
          me={candidateId}
          overseer={!!permsQ.data?.manage}
          creatorManage={!!permsQ.data?.creatorManage}
          canDelete={
            !!permsQ.data?.canDelete &&
            (current?.created_by === candidateId || !!permsQ.data?.overseer)
          }
          name={nameRole}
          deptName={current.department_id ? depts.get(current.department_id) : undefined}
          onClose={() => setOpenId(undefined)}
          onChanged={refresh}
        />
      )}
    </div>
  );
}

function CreateTaskDialog({
  departments,
  me,
  onClose,
  onCreated,
}: {
  departments: { id: string; name: string }[];
  me: string | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [priority, setPriority] = useState("medium");
  const today = new Date();
  const [dueDate, setDueDate] = useState(toLocalInput(today).slice(0, 10));
  const [dueTime, setDueTime] = useState("18:00");
  const due = dueDate ? `${dueDate}T${dueTime || "18:00"}` : "";
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!title.trim()) return toast.error("Add a task title");
    if (!employeeIds.length) return toast.error("Choose who should do this task");
    if (!me)
      return toast.error(
        "Your employee profile isn't linked to this login, so tasks can't be assigned from it",
      );
    setSaving(true);
    const { data, error } = await db.rpc('create_task_group', {
      _title: title.trim(), _description: desc.trim(), _departments: departmentIds,
      _employees: employeeIds, _due_at: due ? new Date(due).toISOString() : null, _priority: priority,
    });
    setSaving(false);
    if (error) return toast.error(error.message);
    void logActivity({
      module: "Tasks",
      action: "create",
      entityType: "task",
      entityId: typeof data === "string" ? data : undefined,
      entityLabel: title.trim(),
      details: { employees: employeeIds, departments: departmentIds, due },
    });
    toast.success(`Task assigned to ${employeeIds.length} employees`);
    onCreated();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] sm:max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
        </DialogHeader>
        <div className="space-y-5">
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">Task title</span>
            <Input
              placeholder="Task title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">Description</span>
            <Textarea
              placeholder="Describe what needs to be done"
              rows={4}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </label>
          <TaskRecipients departments={departments} departmentIds={departmentIds} onDepartmentsChange={setDepartmentIds} employeeIds={employeeIds} onEmployeesChange={setEmployeeIds} />
          <div>
            <div className="mb-1 text-xs text-muted-foreground">Priority</div>
            <div className="flex flex-wrap gap-1.5">
              {PRIORITIES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  className={cn(
                    "rounded-full",
                    priority === p
                      ? "ring-2 ring-primary ring-offset-1"
                      : "opacity-60 hover:opacity-100",
                  )}
                >
                  <PriorityBadge p={p} />
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 text-xs text-muted-foreground">Complete by date</div>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div>
              <div className="mb-1 text-xs text-muted-foreground">Complete by time</div>
              <Input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Assigning…" : "Assign task"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const EV_LABEL: Record<string, string> = {
  created: "Created the task",
  acknowledge: "Acknowledged",
  request_extension: "Asked for more time",
  approve_extension: "Approved new date",
  reject_extension: "Did not approve more time",
  complete: "Submitted work for review",
  accept: "Accepted the work",
  reopen: "Reopened",
  cancel: "Cancelled",
  comment: "Commented",
};

function TaskDialog({
  task: t,
  me,
  overseer,
  creatorManage,
  canDelete,
  name,
  deptName,
  onClose,
  onChanged,
}: {
  task: Task;
  me: string | null;
  overseer: boolean;
  creatorManage: boolean;
  canDelete: boolean;
  name: (id?: string | null) => string;
  deptName?: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const isAssignee = t.assignee_id === me;
  const isManager = (t.created_by === me && creatorManage) || overseer;
  const open = t.status !== "completed" && t.status !== "cancelled";
  const [mode, setMode] = useState<null | "extend" | "complete" | "decide" | "reopen">(null);
  const [note, setNote] = useState("");
  const [until, setUntil] = useState(
    toLocalInput(t.extension_until ? new Date(t.extension_until) : new Date(Date.now() + 86400000)),
  );
  const [files, setFiles] = useState<PendingDocument[]>([]);
  const viewFile = useFileViewer();
  const [busy, setBusy] = useState(false);

  const evQ = useQuery({
    queryKey: ["task-events", t.id, t.status, t.due_at],
    queryFn: async () => {
      const { data } = await db
        .from("task_events")
        .select("*")
        .eq("task_id", t.id)
        .order("created_at");
      return (data ?? []) as Ev[];
    },
  });
  const proofsQ = useQuery({
    queryKey: ["task-proofs", t.id, t.proof_paths.join(",")],
    enabled: t.proof_paths.length > 0,
    queryFn: async () =>
      Promise.all(
        t.proof_paths.map(async (p) => {
          const { data } = await supabase.storage.from("task-proofs").createSignedUrl(p, 3600);
          return { path: p, url: data?.signedUrl ?? "" };
        }),
      ),
  });

  const act = async (action: string, extra: { until?: string; paths?: string[] } = {}) => {
    setBusy(true);
    const { error } = await db.rpc("task_action", {
      _task_id: t.id,
      _action: action,
      _note: note.trim() || null,
      _until: extra.until ? new Date(extra.until).toISOString() : null,
      _paths: extra.paths ?? null,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return false;
    }
    void logActivity({
      module: "Tasks",
      action: "update",
      entityType: "task",
      entityId: t.id,
      entityLabel: t.title,
      details: { action, note: note.trim() },
    });
    setNote("");
    setMode(null);
    setFiles([]);
    onChanged();
    return true;
  };

  const complete = async () => {
    if (!note.trim()) return toast.error("Please write a note about the work");
    if (files.some((doc) => !doc.title.trim()))
      return toast.error("Enter a name for every document");
    setBusy(true);
    const paths: string[] = [];
    try {
      for (const doc of files) {
        const { blob, contentType } = await prepareUpload(doc.file);
        const path = documentPath(t.id, doc.title, doc.file.name);
        await withUploadRetry(async () => {
          const { error } = await supabase.storage
            .from("task-proofs")
            .upload(path, blob, { contentType });
          if (error) throw error;
        });
        paths.push(path);
      }
      if (await act("complete", { paths })) toast.success("Work submitted for review");
      else if (paths.length) await supabase.storage.from("task-proofs").remove(paths);
    } catch (error) {
      if (paths.length) await supabase.storage.from("task-proofs").remove(paths);
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] sm:max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6">{t.title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-2">
            <PriorityBadge p={t.priority} />
            <span
              className={cn(
                "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
                STATUS[t.status]?.cls,
              )}
            >
              {taskSubmitted(t) ? 'Submitted for review' : STATUS[t.status]?.label}
            </span>
            {deptName && <Badge variant="outline">{deptName}</Badge>}
          </div>
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/40 p-3 text-xs">
            <div>
              <div className="text-muted-foreground">Assigned by</div>
              {name(t.created_by)}
            </div>
            <div>
              <div className="text-muted-foreground">Assigned to</div>
              {name(t.assignee_id)}
            </div>
            <div>
              <div className="text-muted-foreground">Created</div>
              {fmt(t.created_at)}
            </div>
            <div>
              <div className="text-muted-foreground">Complete by</div>
              {fmt(t.due_at)}
            </div>
          </div>
          {t.description && <p className="whitespace-pre-wrap">{t.description}</p>}
          {t.status === "extension_requested" && (
            <div className="rounded-lg border border-accent/40 bg-accent/10 p-3 text-xs">
              <b>More time asked</b>
              <div>
                Current date: {fmt(t.due_at)} → Requested: <b>{fmt(t.extension_until)}</b>
              </div>
              <div className="mt-1">{t.extension_reason}</div>
            </div>
          )}
          {t.feedback && <div className="space-y-1 rounded-lg bg-accent/10 p-3 text-sm"><b>Reviewer feedback</b><p className="whitespace-pre-wrap break-words">{t.feedback}</p><div className="text-xs text-muted-foreground">New deadline: {fmt(t.due_at)}</div></div>}
          {t.completion_note && (
            <div className="rounded-lg bg-primary/10 p-3 text-xs">
              <b>Completion note:</b> {t.completion_note}
            </div>
          )}
          {(proofsQ.data ?? []).length > 0 && (
            <section>
              <h3 className="text-sm font-medium">Documents</h3>
              {(proofsQ.data ?? []).map((p) => {
                const doc = documentNames(p.path);
                return (
                  <SavedDocumentRow
                    key={p.path}
                    title={doc.title}
                    filename={doc.filename}
                    onView={() =>
                      p.url
                        ? viewFile({ url: p.url, name: `${doc.title} · ${doc.filename}` })
                        : toast.error("Could not open document")
                    }
                    onDownload={() => {
                      if (!p.url) return toast.error("Could not download document");
                      void downloadDocument(p.url, doc.filename).catch((error) =>
                        toast.error(error.message),
                      );
                    }}
                  />
                );
              })}
            </section>
          )}

          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">Timeline</div>
            <ol className="space-y-2 border-l border-border pl-3">
              {(evQ.data ?? []).map((e) => (
                <li key={e.id} className="text-xs">
                  <div>
                    <b>{typeof e.data['actor_name'] === 'string' ? e.data['actor_name'] : name(e.actor_id)}</b> · {EV_LABEL[e.kind] ?? e.kind}
                    {typeof e.data?.from === "string" && typeof e.data?.until === "string" ? (
                      <>
                        {" "}
                        ·{" "}
                        <span className="line-through opacity-70">
                          {fmt(e.data.from as string)}
                        </span>{" "}
                        → <b>{fmt(e.data.until as string)}</b>
                      </>
                    ) : (
                      typeof e.data?.until === "string" && <> · {fmt(e.data.until as string)}</>
                    )}
                  </div>
                  {e.note && e.kind !== "created" && (
                    <div className="text-muted-foreground">{e.note}</div>
                  )}
                  {Array.isArray(e.data["paths"]) && <div className="text-muted-foreground">{e.data["paths"].length} submission documents retained above</div>}
                  <div className="text-[10px] text-muted-foreground">
                    {fmt(e.created_at)} · {formatDistanceToNow(new Date(e.created_at), { addSuffix: true })}
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {mode === "extend" && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">New date and time</div>
              <Input
                type="datetime-local"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
              <Textarea
                rows={3}
                placeholder="Why do you need more time?"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button
                disabled={busy || !note.trim()}
                onClick={async () =>
                  (await act("request_extension", { until })) && toast.success("Request sent")
                }
              >
                Send request
              </Button>
            </div>
          )}
          {mode === "complete" && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <Textarea
                rows={3}
                placeholder="What was done? If it couldn't be completed, write the reason."
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <NamedDocumentsPicker value={files} onChange={setFiles} disabled={busy} />
              <Button disabled={busy || !note.trim()} onClick={complete} className="gap-1">
                <CheckCircle2 className="h-4 w-4" /> {busy ? "Saving…" : "Submit work"}
              </Button>
            </div>
          )}
          {(mode === "decide" || mode === "reopen") && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">
                {mode === "decide" ? "New due date (you can change it)" : "New due date"}
              </div>
              <Input
                type="datetime-local"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
              <Textarea
                rows={2}
                placeholder={mode === "reopen" ? "Feedback: what needs to change?" : "Note (optional)"}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              {mode === 'reopen' && <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => setUntil(toLocalInput(taskDeadline(1)))}>In 1 hour</Button><Button variant="outline" size="sm" onClick={() => setUntil(toLocalInput(taskDeadline(2)))}>In 2 hours</Button></div>}
              {mode === "decide" ? (
                <div className="flex gap-2">
                  <Button
                    disabled={busy}
                    onClick={async () =>
                      (await act("approve_extension", { until })) && toast.success("New date set")
                    }
                  >
                    {t.status === "extension_requested" ? "Approve new date" : "Save new date"}
                  </Button>
                  {t.status === "extension_requested" && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => act("reject_extension")}
                    >
                      Don't approve
                    </Button>
                  )}
                </div>
              ) : (
                <Button disabled={busy || !note.trim() || !until} onClick={() => act("reopen", { until })}>
                  Send feedback & reopen
                </Button>
              )}
            </div>
          )}
        </div>
        <DialogFooter className="flex-wrap gap-2">
          {isAssignee && t.status === "open" && (
            <Button
              disabled={busy}
              onClick={() => act("acknowledge").then((ok) => ok && toast.success("Acknowledged"))}
            >
              Acknowledge
            </Button>
          )}
          {isAssignee && open && (
            <Button variant="outline" onClick={() => setMode("extend")}>
              Ask for more time
            </Button>
          )}
          {isAssignee && open && <Button onClick={() => setMode("complete")}>Submit work</Button>}
          {isManager && t.status === "extension_requested" && (
            <Button onClick={() => setMode("decide")}>Review time request</Button>
          )}
          {isManager && taskSubmitted(t) && <Button disabled={busy} onClick={() => act('accept').then(ok => ok && toast.success('Work accepted'))}>Accept work</Button>}
          {isManager && !open && t.status === "completed" && (
            <Button variant="outline" onClick={() => setMode("reopen")}>
              Return with feedback
            </Button>
          )}
          {isManager && open && t.status !== "extension_requested" && (
            <Button variant="outline" onClick={() => setMode("decide")}>
              Change due date
            </Button>
          )}
          {isManager && open && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                if (
                  await confirmAction({
                    title: "Cancel this task?",
                    confirmText: "Yes, cancel task",
                    cancelText: "Keep it",
                  })
                )
                  void act("cancel");
              }}
            >
              Cancel task
            </Button>
          )}

        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
