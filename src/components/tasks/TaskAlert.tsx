import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ListTodo, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { RingScreen } from "@/components/RingScreen";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { Button } from "@/components/ui/button";
import { readImpersonation } from "@/lib/impersonation";
import { supabase } from "@/integrations/supabase/client";
import { useDutyLanguage } from "@/lib/duty-language";
import { errorText } from "@/lib/form-copy";
import { formatDate } from "@/lib/format";
import { MY_PENDING_QK } from "@/lib/my-pending";
import { useMyWorkday } from "@/lib/my-workday";
import { onRing, useSnooze } from "@/lib/phone-ring";

type NewTask = { id: string; title: string; description: string; due_at: string | null };
const KEY = ["my-new-tasks"] as const;

/** Phones: a task somebody gave me in the last day opens full screen and rings until I confirm I have seen it. */
export function TaskAlert() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { t } = useDutyLanguage();
  const me = useMyWorkday().data?.candidate_id;
  const later = useSnooze();
  const q = useQuery({
    queryKey: [...KEY, me], enabled: !!me, refetchInterval: 60_000, refetchOnWindowFocus: true, retry: false,
    queryFn: async (): Promise<NewTask[]> => {
      const { data, error } = await supabase.from("tasks" as never).select("id,title,description,due_at")
        .eq("assignee_id" as never, me as never).neq("created_by" as never, me as never).eq("status" as never, "open" as never).is("acknowledged_at" as never, null)
        .gte("updated_at", new Date(Date.now() - 86_400_000).toISOString()).order("created_at").limit(5);
      if (error) throw error;
      return (data ?? []) as unknown as NewTask[];
    },
  });
  const clear = later.clear;
  useEffect(() => onRing((k) => { if (k === "task") { clear(); void qc.invalidateQueries({ queryKey: KEY }); } }), [qc, clear]);
  const task = (q.data ?? []).find((x) => !later.snoozed(x.id));
  const seen = useMutation({
    networkMode: "always", // offline: say so, never spin
    mutationFn: async (x: NewTask) => {
      const { error } = await supabase.rpc("task_action" as never, { _task_id: x.id, _action: "acknowledge" } as never);
      if (error) throw error;
    },
    onSuccess: (_v, x) => {
      qc.setQueryData<NewTask[]>([...KEY, me], (l) => (l ?? []).filter((y) => y.id !== x.id));
      void qc.invalidateQueries({ queryKey: MY_PENDING_QK });
      void navigate({ to: "/admin/tasks", search: { task: x.id } as never });
    },
    onError: (e) => toast.error(errorText(e, "Could not save. Try again.")),
  });
  if (!task || readImpersonation()) return null;
  return (
    <RingScreen id={task.id} title={t("newTaskTitle")} note={t("newTaskNote")} icon={ListTodo}
      actions={
        <>
          <Button size="lg" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={seen.isPending} onClick={() => seen.mutate(task)}>
            {seen.isPending && <Loader2 className="h-5 w-5 animate-spin" />}{t("taskSeen")}
          </Button>
          <Button variant="ghost" className="h-11 rounded-full" onClick={() => later.snooze(task.id)}>{t("notNow")}</Button>
          <DutyLanguageSwitch className="mx-auto" />
        </>
      }>
      <p className="break-words text-lg font-semibold">{task.title}</p>
      {task.description && <p className="mt-1 line-clamp-6 whitespace-pre-line break-words text-sm text-muted-foreground">{task.description}</p>}
      {task.due_at && <p className="mt-2 flex items-center gap-1.5 text-sm font-medium"><CalendarClock className="h-4 w-4" aria-hidden />{formatDate(task.due_at, true)}</p>}
    </RingScreen>
  );
}
