import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { ClipboardList, Clock, Paperclip, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { pollMs } from "@/lib/device-perf";
import { PageHeader, PageStat } from "@/components/PageHeader";
import {
  RegisterCard,
  RegisterNameCell,
  RegisterSearch,
  RegisterTabs,
} from "@/components/RegisterCard";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/SearchSelect";
import { useTaskSummary } from "@/components/TasksSummaryTile";
import { PriorityBadge, PRIORITIES, priorityLabel } from "@/components/PriorityBadge";
import { EmptyHint } from "@/components/legal/EmptyHint";
import { TaskCreateDialog } from "@/components/tasks/TaskCreateDialog";
import { TaskDetailDialog, type Task } from "@/components/tasks/TaskDetailDialog";
import { LabelChips, useTaskLabels } from "@/components/tasks/TaskLabels";
import { taskFinished, taskSubmitted } from "@/lib/task-workflow";
import { STATUS_TONE_CLS, taskDueState, taskStatusInfo } from "@/lib/task-ui";
import { matchesSearch } from "@/lib/search-match";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { cn } from "@/lib/utils";
import { useSessionState } from "@/lib/use-session-state";

export const Route = createFileRoute("/admin/tasks")({
  validateSearch: (s: Record<string, unknown>) => ({
    task: typeof s.task === "string" ? s.task : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Tasks | Radiant Guard Services" },
      {
        name: "description",
        content: "Assign, track and complete tasks with due dates, files, labels and review.",
      },
      { property: "og:title", content: "Tasks | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Assign, track and complete tasks with due dates, files, labels and review.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TasksPage,
});

type Person = {
  id: string;
  full_name: string | null;
  employee_code: string | null;
  designation: string | null;
};
type Tab = "mine" | "assigned" | "watching" | "all" | "recent";

const db = supabase as unknown as {
  from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc: (
    f: string,
    a?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "open", label: "New" },
  { value: "acknowledged", label: "In progress" },
  { value: "returned", label: "Returned" },
  { value: "extension_requested", label: "More time asked" },
  { value: "review", label: "Waiting for review" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

function TasksPage() {
  const { candidateId: roleCandidateId } = useCurrentUserRole();
  const ready = useHasSupabaseSession();
  const summaryQ = useTaskSummary();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const meQ = useQuery({
    queryKey: ["task-me"],
    enabled: ready,
    staleTime: 10 * 60_000,
    queryFn: async () => (await db.rpc("current_user_candidate_id")).data as string | null,
  });
  const me = meQ.data ?? roleCandidateId ?? null;
  const [tab, setTab] = useSessionState<Tab>("admin.tasks:tab", "mine");
  const [q, setQ] = useSessionState("admin.tasks:q", "");
  const [st, setSt] = useSessionState("admin.tasks:status", "all");
  const [prio, setPrio] = useSessionState("admin.tasks:priority", "all");
  const [label, setLabel] = useSessionState("admin.tasks:label", "all");
  const [dueF, setDueF] = useSessionState("admin.tasks:due", "all");
  const deferredQ = useDeferredValue(q);
  const [creating, setCreating] = useState(false);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | undefined>(search.task);
  // A notification link (?task=…) opens the task even when the page is already open.
  useEffect(() => {
    if (search.task) setOpenId(search.task);
  }, [search.task]);
  const closeTask = () => {
    setOpenId(undefined);
    if (search.task) void navigate({ search: { task: undefined }, replace: true });
  };

  const permsQ = useQuery({
    queryKey: ["task-perms"],
    enabled: ready,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [a, o, m, e] = await Promise.all([
        db.rpc("current_user_can_assign_tasks"),
        db.rpc("current_user_is_task_overseer"),
        db.rpc("current_user_can_manage_tasks"),
        db.rpc("current_user_can_manage_own_tasks"),
      ]);
      const failed = [a, o, m, e].find((r) => r.error);
      if (failed) throw failed.error; // asked again, never kept as "no" for five minutes
      return {
        canAssign: !!a.data,
        overseer: !!o.data,
        manage: !!m.data,
        creatorManage: e.data !== false,
      };
    },
  });
  const perms = permsQ.data;
  const tasksQ = useQuery({
    queryKey: ["tasks"],
    enabled: ready,
    refetchInterval: () => pollMs(30_000),
    queryFn: async () => {
      const out: Task[] = [];
      for (let page = 0; page < 20; page++) {
        const { data, error } = await db
          .from("tasks")
          .select("*")
          .order("created_at", { ascending: false })
          .order("id")
          .range(page * 500, page * 500 + 499);
        if (error) throw error;
        const batch = (data ?? []) as Task[];
        out.push(...batch);
        if (batch.length < 500) break;
      }
      return out;
    },
  });
  const all = useMemo(() => tasksQ.data ?? [], [tasksQ.data]);
  const personIds = useMemo(
    () =>
      Array.from(
        new Set(all.flatMap((t) => [t.created_by, t.assignee_id, ...(t.watcher_ids ?? [])])),
      ).sort(),
    [all],
  );
  // Names come from task_people (only people on tasks I can see), so guards also see who assigned the work.
  const peopleQ = useQuery({
    queryKey: ["task-people", personIds.join(",")],
    enabled: personIds.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const out: Person[] = [];
      for (let i = 0; i < personIds.length; i += 500) {
        const { data, error } = await db.rpc("task_people", { _ids: personIds.slice(i, i + 500) });
        if (error) throw new Error(error.message);
        out.push(...((data ?? []) as Person[]));
      }
      return out;
    },
  });
  const deptQ = useQuery({
    queryKey: ["task-departments"],
    enabled: ready,
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from("departments").select("id,name").order("name");
      return (data ?? []) as { id: string; name: string }[];
    },
  });
  const labelsQ = useTaskLabels();
  const labels = useMemo(() => new Map((labelsQ.data ?? []).map((l) => [l.id, l])), [labelsQ.data]);
  const people = useMemo(() => new Map((peopleQ.data ?? []).map((p) => [p.id, p])), [peopleQ.data]);
  const depts = useMemo(() => new Map((deptQ.data ?? []).map((d) => [d.id, d.name])), [deptQ.data]);
  const name = useMemo(
    () => (id?: string | null) => (id ? (people.get(id)?.full_name ?? "Someone") : "—"),
    [people],
  );
  const nameRole = useMemo(
    () => (id?: string | null) => {
      const p = id ? people.get(id) : undefined;
      return p?.designation ? `${name(id)} (${p.designation})` : name(id);
    },
    [people, name],
  );

  const groupKey = (t: Task) => t.assignment_group_id || t.id;
  const groupsByKey = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of all) {
      const k = groupKey(t);
      const list = m.get(k);
      if (list) list.push(t);
      else m.set(k, [t]);
    }
    return m;
  }, [all]);

  const lists: Record<Tab, Task[]> = useMemo(
    () => ({
      mine: all.filter((t) => t.assignee_id === me),
      assigned: all.filter((t) => t.created_by === me),
      watching: all.filter((t) => !!me && (t.watcher_ids ?? []).includes(me)),
      all: all.filter((t) => !taskFinished(t)),
      recent: all.filter((t) => taskFinished(t)),
    }),
    [all, me],
  );
  const tabs = [
    { k: "mine" as const, l: "My tasks" },
    { k: "assigned" as const, l: "Assigned by me" },
    ...(lists.watching.length || tab === "watching"
      ? [{ k: "watching" as const, l: "Kept informed" }]
      : []),
    ...(perms?.overseer ? [{ k: "all" as const, l: "Everyone's open" }] : []),
    { k: "recent" as const, l: "Finished" },
  ];
  // A saved "Everyone's open" tab must not outlive the view_all switch.
  useEffect(() => {
    if (perms && tab === "all" && !perms.overseer) setTab("mine");
  }, [perms, tab, setTab]);
  const grouped = tab !== "mine";
  const tabRows = lists[tab] ?? [];

  const statusMatch = (t: Task, s: string) => {
    if (s === "all") return true;
    if (s === "pending") return !taskFinished(t);
    return taskStatusInfo(t).key === s;
  };
  const dueMatch = (t: Task) => {
    if (dueF === "all") return true;
    const d = taskDueState(t);
    if (dueF === "overdue") return d.kind === "overdue";
    if (dueF === "today") return d.kind === "today" || d.kind === "soon" || d.kind === "overdue";
    if (dueF === "week")
      return (
        d.kind !== "none" &&
        d.kind !== "done" &&
        !!t.due_at &&
        new Date(t.due_at).getTime() < Date.now() + 7 * 86_400_000
      );
    if (dueF === "none") return !t.due_at;
    return true;
  };
  const baseRows = useMemo(
    () =>
      tabRows.filter(
        (t) =>
          (prio === "all" || (t.priority ?? "medium") === prio) &&
          (label === "all" || (t.label_ids ?? []).includes(label)) &&
          dueMatch(t) &&
          matchesSearch(deferredQ, [
            t.title,
            t.description,
            name(t.created_by),
            name(t.assignee_id),
            people.get(t.assignee_id)?.employee_code ?? "",
            t.department_id ? depts.get(t.department_id) : "",
            ...(t.label_ids ?? []).map((id) => labels.get(id)?.name ?? ""),
          ]),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tabRows, prio, label, dueF, deferredQ, name, people, depts, labels],
  );
  const display = (s: string) => {
    const rows = baseRows.filter((t) => statusMatch(t, s));
    if (!grouped) return rows;
    const seen = new Set<string>();
    return rows.filter((t) => {
      const k = groupKey(t);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const sortRows = (rows: Task[]) =>
    [...rows].sort((a, b) => {
      if (tab === "recent")
        return (b.completed_at ?? b.created_at).localeCompare(a.completed_at ?? a.created_at);
      const fa = taskFinished(a) ? 1 : 0;
      const fb = taskFinished(b) ? 1 : 0;
      if (fa !== fb) return fa - fb;
      const da = a.due_at ? new Date(a.due_at).getTime() : Infinity;
      const dbb = b.due_at ? new Date(b.due_at).getTime() : Infinity;
      return da - dbb || b.created_at.localeCompare(a.created_at);
    });
  const displayRows = sortRows(display(st));
  const statusTabs = STATUS_FILTERS.map((o) => ({ ...o, count: display(o.value).length })).filter(
    (o) => o.value === "all" || o.value === st || o.count > 0,
  );
  const current = all.find((t) => t.id === openId);
  // A notice may open a task newer than the list on screen: read the list again once before saying it is gone.
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (openId && tasksQ.isSuccess && !tasksQ.isFetching && !all.some((t) => t.id === openId)) {
      if (askedFor.current !== openId) {
        askedFor.current = openId;
        void tasksQ.refetch();
        return;
      }
      toast.error("This task is no longer available to you (it may have been reassigned).");
      closeTask();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, tasksQ.isSuccess, tasksQ.isFetching, all]);
  const groupMembers = groupId ? (groupsByKey.get(groupId) ?? []) : [];

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["tasks"] });
    void qc.invalidateQueries({ queryKey: ["tasks-summary-tile"] });
    void qc.invalidateQueries({ queryKey: ["my-pending-items"] });
  };
  const filtersActive = prio !== "all" || label !== "all" || dueF !== "all" || st !== "all" || !!q;
  const clearFilters = () => {
    setPrio("all");
    setLabel("all");
    setDueF("all");
    setSt("all");
    setQ("");
  };
  const sum = summaryQ.data;
  const stat = (v: number | undefined) => (summaryQ.error ? "—" : (v ?? "…"));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tasks"
        description="Assign work with a due time, follow it until it is done, and keep every file and decision in one place."
        crumbs={[{ label: "Tasks" }]}
        primaryAction={
          perms?.canAssign
            ? { label: "New task", icon: Plus, onClick: () => setCreating(true) }
            : undefined
        }
        kpis={
          <>
            <PageStat
              label="My open work"
              value={stat(sum?.mine.open)}
              sub={sum ? `${sum.mine.total} assigned to me` : undefined}
              active={tab === "mine" && st === "pending" && dueF === "all"}
              onClick={() => {
                setTab("mine");
                setSt("pending");
                setDueF("all");
              }}
            />
            <PageStat
              label="My overdue"
              value={stat(sum?.mine.overdue)}
              tone="destructive"
              icon={Clock}
              active={tab === "mine" && dueF === "overdue"}
              onClick={() => {
                setTab("mine");
                setSt("all");
                setDueF("overdue");
              }}
            />
            <PageStat
              label="Waiting for my review"
              value={stat(sum?.created.review)}
              tone="accent"
              active={tab === "assigned" && st === "review"}
              onClick={() => {
                setTab("assigned");
                setSt("review");
                setDueF("all");
              }}
            />
            <PageStat
              label="Created by me"
              value={stat(sum?.created.total)}
              sub={
                sum ? `${sum.created.completed} done · ${sum.created.overdue} overdue` : undefined
              }
              active={tab === "assigned" && st === "all" && dueF === "all"}
              onClick={() => {
                setTab("assigned");
                setSt("all");
                setDueF("all");
              }}
            />
          </>
        }
      />
      <RegisterCard
        title="Tasks"
        subtitle={
          tasksQ.isLoading
            ? "Loading tasks…"
            : `${displayRows.length.toLocaleString("en-IN")} shown · ${tabs.find((x) => x.k === tab)?.l ?? ""}`
        }
        tabs={
          <RegisterTabs
            label="Task view"
            value={tab}
            onChange={(v) => setTab(v as Tab)}
            items={tabs.map((t) => ({
              value: t.k,
              label: t.l,
              count: t.k === "mine" ? lists.mine.length : new Set(lists[t.k].map(groupKey)).size,
            }))}
          />
        }
        filters={
          <div className="flex flex-col gap-2">
            {statusTabs.length > 1 && (
              <RegisterTabs label="Task status" value={st} onChange={setSt} items={statusTabs} />
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:flex lg:items-center">
              <SearchSelect
                className="w-full rounded-full lg:w-44"
                ariaLabel="Priority"
                value={prio}
                onChange={setPrio}
                options={[
                  { value: "all", label: "All priorities" },
                  ...PRIORITIES.map((p) => ({ value: p, label: priorityLabel(p) })),
                ]}
              />
              <SearchSelect
                className="w-full rounded-full lg:w-48"
                ariaLabel="Label"
                value={label}
                onChange={setLabel}
                options={[
                  { value: "all", label: "All labels" },
                  ...(labelsQ.data ?? [])
                    .filter((l) => !l.archived)
                    .map((l) => ({ value: l.id, label: l.name })),
                ]}
              />
              <SearchSelect
                className="w-full rounded-full lg:w-44"
                ariaLabel="Due"
                value={dueF}
                onChange={setDueF}
                options={[
                  { value: "all", label: "Any due date" },
                  { value: "overdue", label: "Overdue" },
                  { value: "today", label: "Due today" },
                  { value: "week", label: "Due in 7 days" },
                  { value: "none", label: "No due date" },
                ]}
              />
              {filtersActive && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-self-start"
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
              )}
            </div>
          </div>
        }
        search={
          <RegisterSearch
            value={q}
            onChange={setQ}
            placeholder="Search task, person, ID, department, label…"
          />
        }
        count={
          tasksQ.isLoading
            ? ""
            : `${displayRows.length.toLocaleString("en-IN")} task${displayRows.length === 1 ? "" : "s"}`
        }
      >
        <div className="divide-y divide-border">
          {tasksQ.isLoading && <div className="p-4 text-sm text-muted-foreground">Loading…</div>}
          {tasksQ.error && (
            <p className="p-4 text-sm text-destructive">
              Could not load tasks: {(tasksQ.error as Error).message}
            </p>
          )}
          {!tasksQ.isLoading && !tasksQ.error && displayRows.length === 0 && (
            <EmptyHint
              icon={ClipboardList}
              title={
                filtersActive
                  ? "No tasks match these filters"
                  : tab === "mine"
                    ? "Nothing assigned to you"
                    : tab === "assigned"
                      ? "You have not assigned any tasks"
                      : "No tasks here"
              }
              text={
                filtersActive
                  ? "Try another status, label or due filter."
                  : tab === "assigned" && perms?.canAssign
                    ? "Give someone a task with a due time; you will be notified when they reply or submit."
                    : undefined
              }
              action={
                filtersActive ? (
                  <Button size="sm" variant="outline" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : tab === "assigned" && perms?.canAssign ? (
                  <Button size="sm" className="gap-1" onClick={() => setCreating(true)}>
                    <Plus className="h-4 w-4" />
                    New task
                  </Button>
                ) : undefined
              }
            />
          )}
          {displayRows.map((t) => {
            const members = grouped ? (groupsByKey.get(groupKey(t)) ?? [t]) : [t];
            const multi = members.length > 1;
            const info = taskStatusInfo(t);
            const due = taskDueState(t);
            const files = (t.attachment_paths ?? []).length + t.proof_paths.length;
            const finished = members.filter(taskFinished).length;
            return (
              <button
                key={t.id}
                type="button"
                data-panel="true"
                onClick={() => (multi ? setGroupId(groupKey(t)) : setOpenId(t.id))}
                className={cn(
                  "flex w-full flex-col gap-2 px-4 py-3 text-left transition-colors hover:bg-secondary/60 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5",
                  due.kind === "overdue" && "border-l-2 border-l-destructive",
                )}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <RegisterNameCell
                    name={t.title}
                    avatarText={multi ? name(t.created_by) : name(t.assignee_id)}
                    secondary={`${name(t.created_by)} → ${multi ? `${members.length} people` : nameRole(t.assignee_id)}${t.department_id && !multi ? ` · ${depts.get(t.department_id) ?? ""}` : ""}`}
                  />
                  {((t.label_ids ?? []).length > 0 ||
                    files > 0 ||
                    (t.watcher_ids ?? []).length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-12">
                      <LabelChips ids={t.label_ids} labels={labels} />
                      {files > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
                          <Paperclip className="h-3 w-3" />
                          {files}
                        </span>
                      )}
                      {(t.watcher_ids ?? []).length > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground"
                          title="People kept informed"
                        >
                          <Users className="h-3 w-3" />
                          {(t.watcher_ids ?? []).length}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 pl-12 sm:flex-col sm:items-end sm:pl-0">
                  <div className="flex items-center gap-1.5">
                    <PriorityBadge p={t.priority} />
                    <span
                      className={cn(
                        "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
                        multi ? "bg-muted text-foreground" : STATUS_TONE_CLS[info.tone],
                      )}
                    >
                      {multi
                        ? `${finished}/${members.length} done${members.some(taskSubmitted) ? ` · ${members.filter(taskSubmitted).length} to review` : ""}`
                        : info.label}
                    </span>
                  </div>
                  <span
                    className={cn(
                      "flex items-center gap-1 text-[11px]",
                      due.kind === "overdue"
                        ? "font-medium text-destructive"
                        : due.kind === "soon" || due.kind === "today"
                          ? "text-amber-700 dark:text-amber-300"
                          : "text-muted-foreground",
                    )}
                  >
                    <Clock className="h-3 w-3" />
                    {t.due_at ? format(new Date(t.due_at), "dd MMM, h:mm a") : "No due date"}
                    {due.text && due.kind !== "none" && due.kind !== "later"
                      ? ` · ${due.text}`
                      : ""}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </RegisterCard>

      {creating && (
        <TaskCreateDialog
          departments={deptQ.data ?? []}
          me={me}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            setTab("assigned");
            setSt("all");
            refresh();
          }}
        />
      )}
      {groupMembers.length > 0 && (
        <Dialog open onOpenChange={(o) => !o && setGroupId(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle className="pr-6">{groupMembers[0]?.title}</DialogTitle>
            </DialogHeader>
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-muted px-2.5 py-1">
                {groupMembers.length} people
              </span>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-700 dark:text-emerald-300">
                {groupMembers.filter(taskFinished).length} done
              </span>
              <span className="rounded-full bg-violet-500/15 px-2.5 py-1 text-violet-700 dark:text-violet-300">
                {groupMembers.filter(taskSubmitted).length} waiting for review
              </span>
              <span className="rounded-full bg-destructive/12 px-2.5 py-1 text-destructive">
                {groupMembers.filter((m) => taskDueState(m).kind === "overdue").length} overdue
              </span>
            </div>
            <div className="divide-y divide-border rounded-2xl border border-border">
              {groupMembers.map((m) => {
                const info = taskStatusInfo(m);
                const due = taskDueState(m);
                return (
                  <button
                    key={m.id}
                    type="button"
                    data-panel="true"
                    className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-secondary/60"
                    onClick={() => {
                      setGroupId(null);
                      setOpenId(m.id);
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {nameRole(m.assignee_id)}
                      </span>
                      {due.kind === "overdue" && (
                        <span className="text-[11px] text-destructive">{due.text}</span>
                      )}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                        STATUS_TONE_CLS[info.tone],
                      )}
                    >
                      {info.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </DialogContent>
        </Dialog>
      )}
      {current && (
        <TaskDetailDialog
          key={current.id}
          task={current}
          me={me}
          manager={(current.created_by === me && !!perms?.creatorManage) || !!perms?.manage}
          canAssign={!!perms?.canAssign}
          name={nameRole}
          deptName={current.department_id ? depts.get(current.department_id) : undefined}
          labels={labels}
          onClose={closeTask}
          onChanged={refresh}
        />
      )}
    </div>
  );
}
