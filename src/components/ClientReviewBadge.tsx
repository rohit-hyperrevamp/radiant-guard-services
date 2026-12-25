import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, MessageSquareWarning } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { answerClientQuery, getSheetReview } from "@/lib/client-logins";
import { errorText } from "@/lib/form-copy";
import { MY_PENDING_QK } from "@/lib/my-pending";
import { clientDate } from "@/lib/client-portal";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

/**
 * What the client said about this period from their own login (/client): approved, or a query.
 * A record only: it never changes attendance, payroll or invoice status. Nothing shows until a client replies.
 */
export function ClientReviewBadge({
  unitId,
  periodStart,
  periodEnd,
}: {
  unitId: string;
  periodStart: string;
  periodEnd: string;
}) {
  const ready = useHasSupabaseSession();
  const { data } = useQuery({
    queryKey: ["client-sheet-review", unitId, periodStart, periodEnd],
    queryFn: () => getSheetReview(unitId, periodStart, periodEnd),
    enabled: ready && Boolean(unitId && periodStart && periodEnd),
    staleTime: 60_000,
    retry: false,
  });
  const qc = useQueryClient();
  const answered = useMutation({
    mutationFn: (id: string) => answerClientQuery(id),
    onSuccess: () => {
      toast.success("Marked as answered");
      void qc.invalidateQueries({ queryKey: ["client-sheet-review", unitId] });
      void qc.invalidateQueries({ queryKey: MY_PENDING_QK });
    },
    onError: (e) => toast.error(errorText(e, "Could not save. Please try again.")),
  });
  if (!data) return null;
  const approved = data.status === "approved";
  const good = approved && !data.changed;
  const Icon = approved ? CheckCircle2 : MessageSquareWarning;
  const title = approved
    ? data.changed
      ? "Changed since the client approved"
      : "Approved by the client"
    : data.closed
      ? "Client query (answered)"
      : "Client query";
  return (
    <div className="mt-2 flex items-start gap-2 text-[13px]">
      <Icon
        className={`mt-0.5 h-4 w-4 shrink-0 ${good ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}
      />
      <p className="min-w-0 text-muted-foreground">
        <span className="font-medium text-foreground">{title}</span>
        {` · ${data.by} · ${clientDate(data.at)}`}
        {data.note ? (
          <span className="block break-words text-foreground">“{data.note}”</span>
        ) : null}
      </p>
      {data.can_answer && data.id ? (
        <Button
          size="sm"
          variant="outline"
          className="ml-auto shrink-0"
          disabled={answered.isPending}
          onClick={() => answered.mutate(data.id!)}
        >
          Mark answered
        </Button>
      ) : null}
    </div>
  );
}
