import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TaskPeoplePicker, TaskRecipients } from "@/components/TaskRecipients";
import { PRIORITIES, priorityLabel } from "@/components/PriorityBadge";

const PRIORITY_DOT: Record<string, string> = { low: "bg-priority-low", medium: "bg-priority-medium", high: "bg-priority-high", critical: "bg-priority-critical" };
import { LabelPicker } from "@/components/tasks/TaskLabels";
import { TaskFilePicker, removeTaskFiles, uploadTaskFiles } from "@/components/tasks/TaskFiles";
import type { PendingDocument } from "@/lib/named-documents";
import { quickDue } from "@/lib/task-ui";
import { cn } from "@/lib/utils";

const db = supabase as unknown as {
  rpc: (
    f: string,
    a?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function TaskCreateDialog({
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
  const [watchers, setWatchers] = useState<string[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [files, setFiles] = useState<PendingDocument[]>([]);
  const [priority, setPriority] = useState("medium");
  const initial = quickDue("today");
  const [dueDate, setDueDate] = useState(initial.date);
  const [dueTime, setDueTime] = useState(initial.time);
  const [saving, setSaving] = useState(false);
  const due = dueDate ? new Date(`${dueDate}T${dueTime || "18:00"}`) : null;
  const pastDue = !!due && due.getTime() <= Date.now();

  const save = async () => {
    if (!title.trim()) return toast.error("Add a task title");
    if (!employeeIds.length) return toast.error("Choose who should do this task");
    if (pastDue) return toast.error("The due time has already passed — choose a later time");
    if (files.some((d) => !d.title.trim())) return toast.error("Enter a name for every file");
    if (!me)
      return toast.error(
        "Your employee profile isn't linked to this login, so tasks can't be assigned from it",
      );
    setSaving(true);
    const { data, error } = await db.rpc("create_task_group", {
      _title: title.trim(),
      _description: desc.trim(),
      _departments: departmentIds,
      _employees: employeeIds,
      _due_at: due ? due.toISOString() : null,
      _priority: priority,
      _labels: labels,
      _watchers: watchers,
    });
    if (error) {
      setSaving(false);
      return toast.error(error.message);
    }
    const groupId = typeof data === "string" ? data : null;
    if (groupId && files.length) {
      let paths: string[] = [];
      try {
        paths = await uploadTaskFiles(groupId, files);
        const { error: attachError } = await db.rpc("task_group_attach", {
          _group: groupId,
          _paths: paths,
        });
        if (attachError) throw new Error(attachError.message);
      } catch (e) {
        await removeTaskFiles(paths);
        toast.error(
          `Task assigned, but the files were not attached: ${(e as Error).message}. Open the task and add them as a comment.`,
        );
      }
    }
    setSaving(false);
    toast.success(
      employeeIds.length === 1 ? "Task assigned" : `Task assigned to ${employeeIds.length} people`,
    );
    onCreated();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>
            Everyone you choose gets a notification and their own copy to complete.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <Field label="What needs to be done?">
            <Input
              placeholder="e.g. Send October attendance of Andheri site"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field label="Details" hint="optional">
            <Textarea
              placeholder="Steps, links, who to contact…"
              rows={3}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </Field>
          <TaskRecipients
            departments={departments}
            departmentIds={departmentIds}
            onDepartmentsChange={setDepartmentIds}
            employeeIds={employeeIds}
            onEmployeesChange={setEmployeeIds}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Complete by">
              <div className="grid grid-cols-[minmax(0,1fr)_8.75rem] gap-2">
                <Input
                  type="date"
                  aria-label="Due date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
                <Input
                  type="time"
                  aria-label="Due time"
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    ["today", "Today 6 pm"],
                    ["tomorrow", "Tomorrow"],
                    ["3days", "In 3 days"],
                    ["week", "Next week"],
                  ] as const
                ).map(([k, l]) => (
                  <button
                    key={k}
                    type="button"
                    data-no-confirm="true"
                    onClick={() => {
                      const q = quickDue(k);
                      setDueDate(q.date);
                      setDueTime(q.time);
                    }}
                    className={cn(
                      "h-8 min-w-0 truncate rounded-full px-1.5 text-[11.5px] ring-1 ring-border transition-colors hover:bg-muted",
                      dueDate === quickDue(k).date &&
                        dueTime === "18:00" &&
                        "bg-primary/10 text-primary ring-primary/30",
                    )}
                  >
                    {l}
                  </button>
                ))}
                <button
                  type="button"
                  data-no-confirm="true"
                  onClick={() => setDueDate("")}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[11px] ring-1 ring-border hover:bg-muted",
                    !dueDate && "bg-primary/10 text-primary ring-primary/30",
                  )}
                >
                  No due date
                </button>
              </div>
              {pastDue && (
                <p className="text-[11px] text-destructive">This time has already passed.</p>
              )}
            </Field>
            <Field label="Priority">
              <div className="grid grid-cols-4 gap-1 rounded-full bg-secondary p-1" role="radiogroup" aria-label="Priority">
                {PRIORITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={priority === p}
                    data-no-confirm="true"
                    data-no-pill
                    onClick={() => setPriority(p)}
                    className={cn(
                      "flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-200",
                      priority === p
                        ? "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.12)]"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", PRIORITY_DOT[p] ?? "bg-priority-medium")} />
                    <span className="truncate">{priorityLabel(p)}</span>
                  </button>
                ))}
              </div>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Labels" hint="optional">
              <LabelPicker
                value={labels}
                onChange={setLabels}
                canCreate
                me={me}
                disabled={saving}
              />
            </Field>
            <TaskPeoplePicker
              label="Keep informed (optional)"
              placeholder="Nobody else"
              value={watchers}
              onChange={setWatchers}
              exclude={employeeIds}
            />
          </div>
          <Field label="Files for the team" hint="optional">
            <TaskFilePicker value={files} onChange={setFiles} disabled={saving} />
          </Field>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={saving || !title.trim() || !employeeIds.length || pastDue}
          >
            {saving
              ? "Assigning…"
              : employeeIds.length > 1
                ? `Assign to ${employeeIds.length} people`
                : "Assign task"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
