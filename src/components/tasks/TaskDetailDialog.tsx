import { splitAppLinks } from "@/lib/text-links";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import {
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileText,
  Hourglass,
  MessageSquare,
  Paperclip,
  Send,
  Undo2,
  UserPlus,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RegisterTabs } from "@/components/RegisterCard";
import { PriorityBadge } from "@/components/PriorityBadge";
import { EmptyHint } from "@/components/legal/EmptyHint";
import { TaskPeoplePicker } from "@/components/TaskRecipients";
import { LabelChips, LabelPicker, type TaskLabel } from "@/components/tasks/TaskLabels";
import {
  TaskFileList,
  TaskFilePicker,
  removeTaskFiles,
  uploadTaskFiles,
} from "@/components/tasks/TaskFiles";
import type { PendingDocument } from "@/lib/named-documents";
import { STATUS_TONE_CLS, taskDueState, taskStatusInfo } from "@/lib/task-ui";
import { taskDeadline, taskSubmitted } from "@/lib/task-workflow";
import { cn } from "@/lib/utils";

export type Task = {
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
  attachment_paths: string[] | null;
  label_ids: string[] | null;
  watcher_ids: string[] | null;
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

const db = supabase as unknown as {
  from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc: (
    f: string,
    a?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

const fmt = (d?: string | null) => (d ? format(new Date(d), "dd MMM yyyy, h:mm a") : "—");
const toLocalInput = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm");

const EV: Record<string, { label: string; dot: string }> = {
  created: { label: "created the task", dot: "bg-primary" },
  acknowledge: { label: "acknowledged", dot: "bg-primary/60" },
  request_extension: { label: "asked for more time", dot: "bg-amber-500" },
  approve_extension: { label: "approved the new date", dot: "bg-emerald-500" },
  reject_extension: { label: "did not approve more time", dot: "bg-destructive" },
  reschedule: { label: "changed the due date", dot: "bg-amber-500" },
  reassign: { label: "reassigned the task", dot: "bg-violet-500" },
  complete: { label: "submitted the work for review", dot: "bg-violet-500" },
  accept: { label: "accepted the work", dot: "bg-emerald-500" },
  reopen: { label: "returned the work with feedback", dot: "bg-orange-500" },
  cancel: { label: "cancelled the task", dot: "bg-muted-foreground" },
  comment: { label: "commented", dot: "bg-muted-foreground/50" },
  attach: { label: "attached files", dot: "bg-muted-foreground/50" },
  labels: { label: "changed labels", dot: "bg-muted-foreground/50" },
  watchers: { label: "changed who is kept informed", dot: "bg-muted-foreground/50" },
};

type Mode =
  | null
  | "extend"
  | "complete"
  | "decide"
  | "reopen"
  | "reschedule"
  | "reassign"
  | "cancel";

export function TaskDetailDialog({
  task: t,
  me,
  manager,
  canAssign,
  name,
  deptName,
  labels,
  onClose,
  onChanged,
}: {
  task: Task;
  me: string | null;
  /** Creator (unless Access Control withholds tasks::manage) or a task manager. */
  manager: boolean;
  canAssign: boolean;
  name: (id?: string | null) => string;
  deptName?: string;
  labels: Map<string, TaskLabel>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const isAssignee = t.assignee_id === me;
  const isOpen = t.status !== "completed" && t.status !== "cancelled";
  const status = taskStatusInfo(t);
  const due = taskDueState(t);
  const [section, setSection] = useState<"details" | "activity" | "files">("details");
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState("");
  const [until, setUntil] = useState(
    toLocalInput(
      // Suggest a day after the present due time, never a time before it.
      t.extension_until ? new Date(t.extension_until) : taskDeadline(24, t.due_at && new Date(t.due_at) > new Date() ? new Date(t.due_at) : new Date()),
    ),
  );
  const [files, setFiles] = useState<PendingDocument[]>([]);
  const [assignee, setAssignee] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [commentFiles, setCommentFiles] = useState<PendingDocument[]>([]);
  const [busy, setBusy] = useState(false);

  const evQ = useQuery({
    queryKey: ["task-events", t.id],
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await db
        .from("task_events")
        .select("*")
        .eq("task_id", t.id)
        .order("created_at")
        .limit(500);
      if (error) throw error;
      return (data ?? []) as Ev[];
    },
  });
  const events = useMemo(() => evQ.data ?? [], [evQ.data]);
  const commentPaths = useMemo(
    () =>
      events
        .filter((e) => e.kind === "comment" && Array.isArray(e.data.paths))
        .flatMap((e) => e.data.paths as string[]),
    [events],
  );
  const fileCaption = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of events) {
      if (!Array.isArray(e.data.paths)) continue;
      const who = typeof e.data.actor_name === "string" ? e.data.actor_name : name(e.actor_id);
      for (const p of e.data.paths as string[])
        m.set(p, `${who} · ${format(new Date(e.created_at), "dd MMM, h:mm a")}`);
    }
    return m;
  }, [events, name]);
  const brief = t.attachment_paths ?? [];
  const fileCount = brief.length + t.proof_paths.length + commentPaths.length;

  const reset = () => {
    setNote("");
    setMode(null);
    setFiles([]);
    setAssignee([]);
  };
  // The list as last ticked: a second quick tick builds on the first, not on the task from before it.
  const [ticked, setTicked] = useState<{ labels?: string[]; watchers?: string[] }>({});
  useEffect(() => setTicked({}), [t.id, t.label_ids, t.watcher_ids]);
  const act = async (
    action: string,
    extra: {
      until?: string;
      paths?: string[];
      assignee?: string;
      labels?: string[];
      watchers?: string[];
      note?: string;
    } = {},
  ) => {
    setBusy(true);
    const { error } = await db.rpc("task_action", {
      _task_id: t.id,
      _action: action,
      _note: (extra.note ?? note).trim() || null,
      _until: extra.until ? new Date(extra.until).toISOString() : null,
      _paths: extra.paths ?? null,
      _assignee: extra.assignee ?? null,
      _labels: extra.labels ?? null,
      _watchers: extra.watchers ?? null,
    });
    setBusy(false);
    if (error) {
      setTicked({});
      toast.error(error.message);
      return false;
    }
    onChanged();
    void evQ.refetch();
    return true;
  };
  const withFiles = async (docs: PendingDocument[], run: (paths: string[]) => Promise<boolean>) => {
    setBusy(true);
    let paths: string[] = [];
    try {
      paths = await uploadTaskFiles(t.id, docs);
    } catch (e) {
      setBusy(false);
      toast.error((e as Error).message);
      return false;
    }
    const ok = await run(paths);
    if (!ok) await removeTaskFiles(paths);
    return ok;
  };

  const submitWork = async () => {
    if (!note.trim()) return toast.error("Write what was done");
    if (await withFiles(files, (paths) => act("complete", { paths }))) {
      toast.success("Work submitted for review");
      reset();
    }
  };
  const postComment = async () => {
    if (!comment.trim() && !commentFiles.length) return;
    if (
      await withFiles(commentFiles, (paths) =>
        act("comment", { note: comment, paths: paths.length ? paths : undefined }),
      )
    ) {
      setComment("");
      setCommentFiles([]);
      toast.success("Comment added — everyone on the task is notified");
    }
  };
  const run = async (action: string, extra: Parameters<typeof act>[1], ok: string) => {
    if (await act(action, extra)) {
      toast.success(ok);
      reset();
    }
  };

  const people: [string, ReactNode][] = [
    ["Assigned by", name(t.created_by)],
    ["Assigned to", name(t.assignee_id)],
    ["Created", fmt(t.created_at)],
    ["Complete by", t.due_at ? fmt(t.due_at) : "No due date"],
    ...(deptName ? ([["Department", deptName]] as [string, ReactNode][]) : []),
    ...(t.completed_at ? ([["Submitted", fmt(t.completed_at)]] as [string, ReactNode][]) : []),
  ];

  const panel = (title: string, icon: ReactNode, body: ReactNode) => (
    <div className="space-y-2.5 rounded-2xl border border-border bg-muted/30 p-3">
      <div className="flex items-center gap-1.5 text-sm font-medium">
        {icon}
        {title}
      </div>
      {body}
    </div>
  );
  const dateInput = (quick = true) => (
    <div className="space-y-1.5">
      <Input
        type="datetime-local"
        aria-label="New date and time"
        value={until}
        onChange={(e) => setUntil(e.target.value)}
      />
      {quick && (
        <div className="flex flex-wrap gap-1.5">
          {[
            ["+2 hours", 2],
            ["+1 day", 24],
            ["+3 days", 72],
            ["+1 week", 168],
          ].map(([l, h]) => (
            <button
              key={l}
              type="button"
              data-no-confirm="true"
              className="rounded-full px-2.5 py-1 text-[11px] ring-1 ring-border hover:bg-muted"
              onClick={() =>
                setUntil(
                  toLocalInput(
                    taskDeadline(
                      h as number,
                      t.due_at && new Date(t.due_at) > new Date() ? new Date(t.due_at) : new Date(),
                    ),
                  ),
                )
              }
            >
              {l}
            </button>
          ))}
        </div>
      )}
    </div>
  );
  const reasonBox = (placeholder: string, required = true) => (
    <Textarea
      rows={2}
      placeholder={required ? `${placeholder} (required)` : placeholder}
      value={note}
      onChange={(e) => setNote(e.target.value)}
    />
  );
  const futureOk = !!until && new Date(until).getTime() > Date.now();

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="space-y-2 text-left">
          <div className="flex flex-wrap items-center gap-1.5 pr-6">
            <span
              className={cn(
                "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4",
                STATUS_TONE_CLS[status.tone],
              )}
            >
              {status.label}
            </span>
            <PriorityBadge p={t.priority} />
            {(due.kind === "overdue" || due.kind === "soon" || due.kind === "today") && (
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
                  due.kind === "overdue"
                    ? "bg-destructive/12 text-destructive"
                    : "bg-amber-500/15 text-amber-800 dark:text-amber-300",
                )}
              >
                <Clock className="h-3 w-3" /> {due.text}
              </span>
            )}
            <LabelChips ids={t.label_ids} labels={labels} max={6} />
          </div>
          <DialogTitle className="pr-6 text-lg leading-snug">{t.title}</DialogTitle>
        </DialogHeader>

        <RegisterTabs
          label="Task sections"
          value={section}
          onChange={(v) => setSection(v as typeof section)}
          items={[
            { value: "details", label: "Details" },
            { value: "activity", label: "Activity", count: events.length },
            { value: "files", label: "Files", count: fileCount },
          ]}
        />

        <div className="space-y-4 text-sm">
          {section === "details" && (
            <>
              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-2xl bg-muted/40 p-3 text-xs sm:grid-cols-2">
                {people.map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="truncate font-medium text-foreground">{v}</dd>
                  </div>
                ))}
              </dl>
              {t.description ? (
                <p className="whitespace-pre-wrap break-words">
                  {splitAppLinks(t.description).map((part, i) =>
                    part.to ? (
                      <a key={i} href={part.to} className="font-medium text-primary underline-offset-2 hover:underline">
                        Open page
                      </a>
                    ) : (
                      part.text
                    ),
                  )}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">No extra details were written.</p>
              )}
              {t.status === "extension_requested" && (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-medium">
                    <Hourglass className="h-3.5 w-3.5" /> More time asked
                  </div>
                  <div className="mt-1">
                    <span className="line-through opacity-70">{fmt(t.due_at)}</span> →{" "}
                    <b>{fmt(t.extension_until)}</b>
                  </div>
                  {t.extension_reason && (
                    <div className="mt-1 whitespace-pre-wrap">“{t.extension_reason}”</div>
                  )}
                </div>
              )}
              {t.feedback && t.review_status === "returned" && (
                <div className="space-y-1 rounded-2xl bg-orange-500/10 p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-medium">
                    <Undo2 className="h-3.5 w-3.5" /> Returned with feedback
                  </div>
                  <p className="whitespace-pre-wrap break-words">{t.feedback}</p>
                </div>
              )}
              {t.completion_note && t.status === "completed" && (
                <div className="space-y-1 rounded-2xl bg-emerald-500/10 p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Work note
                  </div>
                  <p className="whitespace-pre-wrap break-words">{t.completion_note}</p>
                  {t.proof_paths.length > 0 && (
                    <button
                      type="button"
                      data-no-confirm="true"
                      className="text-primary underline-offset-2 hover:underline"
                      onClick={() => setSection("files")}
                    >
                      {t.proof_paths.length} file{t.proof_paths.length === 1 ? "" : "s"} submitted
                    </button>
                  )}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">Labels</div>
                  {manager ? (
                    <LabelPicker
                      value={ticked.labels ?? t.label_ids ?? []}
                      me={me}
                      canCreate={canAssign}
                      disabled={busy}
                      onChange={(ids) => { setTicked((x) => ({ ...x, labels: ids })); void act("labels", { labels: ids, note: "" }); }}
                    />
                  ) : (t.label_ids ?? []).some((id) => labels.has(id)) ? (
                    <LabelChips ids={t.label_ids} labels={labels} max={10} />
                  ) : (
                    <span className="text-xs text-muted-foreground">None</span>
                  )}
                </div>
                <div className="space-y-1.5">
                  {manager ? (
                    <TaskPeoplePicker
                      label="Keep informed"
                      placeholder="Nobody else"
                      value={ticked.watchers ?? t.watcher_ids ?? []}
                      exclude={[t.assignee_id]}
                      onChange={(ids) => { setTicked((x) => ({ ...x, watchers: ids })); void act("watchers", { watchers: ids, note: "" }); }}
                    />
                  ) : (
                    <>
                      <div className="text-xs font-medium text-muted-foreground">Kept informed</div>
                      <div className="text-xs">
                        {(t.watcher_ids ?? []).length
                          ? (t.watcher_ids ?? []).map((id) => name(id)).join(", ")
                          : "Nobody else"}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </>
          )}

          {section === "activity" && (
            <div className="space-y-4">
              <div className="space-y-2 rounded-2xl border border-border p-3">
                <Textarea
                  rows={2}
                  placeholder="Write an update or question… everyone on the task is notified"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <TaskFilePicker
                      value={commentFiles}
                      onChange={setCommentFiles}
                      disabled={busy}
                      compact
                    />
                  </div>
                  <Button
                    size="sm"
                    className="gap-1"
                    data-no-confirm="true"
                    disabled={busy || (!comment.trim() && !commentFiles.length)}
                    onClick={postComment}
                  >
                    <Send className="h-3.5 w-3.5" /> Post comment
                  </Button>
                </div>
              </div>
              {events.length === 0 && !evQ.isLoading ? (
                <EmptyHint
                  icon={MessageSquare}
                  title="No activity yet"
                  text="Updates, comments and every change to the task appear here."
                />
              ) : (
                <ol className="relative space-y-3 border-l border-border pl-4">
                  {[...events].reverse().map((e) => {
                    const ev = EV[e.kind] ?? { label: e.kind, dot: "bg-muted-foreground/50" };
                    const actor =
                      typeof e.data.actor_name === "string" ? e.data.actor_name : name(e.actor_id);
                    const from = typeof e.data.from === "string" ? e.data.from : null;
                    const untilD = typeof e.data.until === "string" ? e.data.until : null;
                    const paths = Array.isArray(e.data.paths) ? (e.data.paths as string[]) : [];
                    const labelNames = Array.isArray(e.data.labels)
                      ? (e.data.labels as string[])
                      : null;
                    const watcherNames = Array.isArray(e.data.watchers)
                      ? (e.data.watchers as string[])
                      : null;
                    return (
                      <li key={e.id} className="relative text-xs">
                        <span
                          className={cn(
                            "absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ring-2 ring-background",
                            ev.dot,
                          )}
                        />
                        <div>
                          <b>{actor}</b> {ev.label}
                        </div>
                        {e.kind === "reassign" && (
                          <div className="text-muted-foreground">
                            {String(e.data.from_name ?? "—")} →{" "}
                            <b className="text-foreground">{String(e.data.to_name ?? "—")}</b>
                          </div>
                        )}
                        {untilD && (
                          <div className="text-muted-foreground">
                            {from && (
                              <>
                                <span className="line-through opacity-70">{fmt(from)}</span> →{" "}
                              </>
                            )}
                            <b className="text-foreground">{fmt(untilD)}</b>
                          </div>
                        )}
                        {labelNames && (
                          <div className="text-muted-foreground">
                            {labelNames.length ? labelNames.join(", ") : "No labels"}
                          </div>
                        )}
                        {watcherNames && (
                          <div className="text-muted-foreground">
                            {watcherNames.length ? watcherNames.join(", ") : "Nobody"}
                          </div>
                        )}
                        {e.note && e.kind !== "created" && (
                          <div className="mt-0.5 whitespace-pre-wrap break-words rounded-xl bg-muted/50 px-2.5 py-1.5 text-foreground">
                            {e.note}
                          </div>
                        )}
                        {paths.length > 0 && (
                          <div className="mt-1">
                            <TaskFileList paths={paths} />
                          </div>
                        )}
                        <div
                          className="mt-0.5 text-[10px] text-muted-foreground"
                          title={fmt(e.created_at)}
                        >
                          {formatDistanceToNow(new Date(e.created_at), { addSuffix: true })} ·{" "}
                          {fmt(e.created_at)}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          )}

          {section === "files" && (
            <div className="space-y-4">
              {fileCount === 0 && (
                <EmptyHint
                  icon={FileText}
                  title="No files yet"
                  text="Files added when the task was created, with comments, or with the submitted work appear here."
                />
              )}
              {brief.length > 0 && (
                <section className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    From the person who assigned it
                  </h3>
                  <TaskFileList paths={brief} />
                </section>
              )}
              {t.proof_paths.length > 0 && (
                <section className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    Submitted with the work
                  </h3>
                  <TaskFileList paths={t.proof_paths} caption={(p) => fileCaption.get(p)} />
                </section>
              )}
              {commentPaths.length > 0 && (
                <section className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">Shared in comments</h3>
                  <TaskFileList paths={commentPaths} caption={(p) => fileCaption.get(p)} />
                </section>
              )}
            </div>
          )}

          {mode === "extend" &&
            panel(
              "Ask for more time",
              <Hourglass className="h-4 w-4 text-amber-600" />,
              <>
                {dateInput()}
                {reasonBox("Why do you need more time?")}
                <Button
                  size="sm"
                  data-no-confirm="true"
                  disabled={busy || !note.trim() || !futureOk}
                  onClick={() => run("request_extension", { until }, "Request sent")}
                >
                  Send request
                </Button>
              </>,
            )}
          {mode === "complete" &&
            panel(
              "Submit your work",
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />,
              <>
                {reasonBox("What was done? If it could not be done, write why")}
                <TaskFilePicker value={files} onChange={setFiles} disabled={busy} />
                <Button
                  size="sm"
                  className="gap-1"
                  disabled={busy || !note.trim()}
                  onClick={submitWork}
                >
                  <CheckCircle2 className="h-4 w-4" /> {busy ? "Saving…" : "Submit work"}
                </Button>
              </>,
            )}
          {mode === "decide" &&
            panel(
              "Time request",
              <Hourglass className="h-4 w-4 text-amber-600" />,
              <>
                <div className="text-xs text-muted-foreground">
                  Approve the asked date or change it below. To decline, write the reason.
                </div>
                {dateInput(false)}
                {reasonBox("Note — required if you decline", false)}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy || !futureOk}
                    onClick={() => run("approve_extension", { until }, "New date approved")}
                  >
                    Approve new date
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    data-no-confirm="true"
                    disabled={busy || !note.trim()}
                    onClick={() => run("reject_extension", {}, "Request declined")}
                  >
                    Decline
                  </Button>
                </div>
              </>,
            )}
          {mode === "reschedule" &&
            panel(
              "Change due date",
              <CalendarClock className="h-4 w-4 text-primary" />,
              <>
                {dateInput()}
                {reasonBox("Reason for the new date")}
                <Button
                  size="sm"
                  disabled={busy || !note.trim() || !futureOk}
                  onClick={() => run("reschedule", { until }, "Due date changed")}
                >
                  Save new date
                </Button>
              </>,
            )}
          {mode === "reassign" &&
            panel(
              "Reassign",
              <ArrowRightLeft className="h-4 w-4 text-violet-600" />,
              <>
                <TaskPeoplePicker
                  single
                  label="New person"
                  placeholder="Choose who takes over…"
                  value={assignee}
                  onChange={setAssignee}
                  exclude={[t.assignee_id]}
                />
                {reasonBox("Reason for reassigning")}
                <div className="text-[11px] text-muted-foreground">
                  {name(t.assignee_id)} and the new person are both notified. History and files stay
                  with the task.
                </div>
                <Button
                  size="sm"
                  disabled={busy || !note.trim() || !assignee.length}
                  onClick={() => run("reassign", { assignee: assignee[0] }, "Task reassigned")}
                >
                  Reassign task
                </Button>
              </>,
            )}
          {mode === "reopen" &&
            panel(
              "Return with feedback",
              <Undo2 className="h-4 w-4 text-orange-600" />,
              <>
                {reasonBox("What needs to change?")}
                {dateInput()}
                <Button
                  size="sm"
                  data-no-confirm="true"
                  disabled={busy || !note.trim() || !futureOk}
                  onClick={() => run("reopen", { until }, "Returned to the assignee")}
                >
                  Send feedback & reopen
                </Button>
              </>,
            )}
          {mode === "cancel" &&
            panel(
              "Cancel task",
              <XCircle className="h-4 w-4 text-destructive" />,
              <>
                {reasonBox("Why is this task cancelled?")}
                <Button
                  size="sm"
                  variant="destructive"
                  data-no-confirm="true"
                  disabled={busy || !note.trim()}
                  onClick={() => run("cancel", {}, "Task cancelled")}
                >
                  Cancel this task
                </Button>
              </>,
            )}
        </div>

        <DialogFooter className="flex-wrap gap-2 max-sm:!grid-flow-row max-sm:!grid-cols-1 sm:justify-end">
          {mode && (
            <Button variant="ghost" onClick={reset} disabled={busy}>
              Close form
            </Button>
          )}
          {!mode && isAssignee && t.status === "open" && (
            <Button
              variant="outline"
              data-no-confirm="true"
              disabled={busy}
              onClick={() => run("acknowledge", {}, "Acknowledged — the assigner is notified")}
            >
              Acknowledge
            </Button>
          )}
          {!mode && isAssignee && isOpen && t.status !== "extension_requested" && (
            <Button variant="outline" onClick={() => setMode("extend")}>
              <Hourglass className="mr-1 h-4 w-4" />
              Ask for more time
            </Button>
          )}
          {!mode && isAssignee && isOpen && (
            <Button onClick={() => setMode("complete")} data-no-confirm="true">
              <CheckCircle2 className="mr-1 h-4 w-4" />
              Submit work
            </Button>
          )}
          {!mode && manager && t.status === "extension_requested" && (
            <Button onClick={() => setMode("decide")} data-no-confirm="true">
              Review time request
            </Button>
          )}
          {!mode && manager && taskSubmitted(t) && (
            <Button disabled={busy} onClick={() => run("accept", {}, "Work accepted")}>
              Approve work
            </Button>
          )}
          {!mode && manager && t.status === "completed" && (
            <Button variant="outline" onClick={() => setMode("reopen")}>
              <Undo2 className="mr-1 h-4 w-4" />
              Return with feedback
            </Button>
          )}
          {!mode && manager && isOpen && t.status !== "extension_requested" && (
            <Button variant="outline" onClick={() => setMode("reschedule")}>
              <CalendarClock className="mr-1 h-4 w-4" />
              Change due date
            </Button>
          )}
          {!mode && manager && isOpen && (
            <Button variant="outline" onClick={() => setMode("reassign")}>
              <UserPlus className="mr-1 h-4 w-4" />
              Reassign
            </Button>
          )}
          {!mode && manager && isOpen && (
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => setMode("cancel")}
            >
              Cancel task
            </Button>
          )}
          {!mode && !isAssignee && !manager && (
            <Button variant="outline" data-no-confirm="true" onClick={() => setSection("activity")}>
              <Paperclip className="mr-1 h-4 w-4" />
              Comment
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
