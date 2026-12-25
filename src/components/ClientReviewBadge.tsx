import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, MessageSquareWarning } from "lucide-react";
import { getSheetReview } from "@/lib/client-logins";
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
  if (!data) return null;
  const approved = data.status === "approved";
  const good = approved && !data.changed;
  const Icon = approved ? CheckCircle2 : MessageSquareWarning;
  const title = approved
    ? data.changed
      ? "Changed since the client approved"
      : "Approved by the client"
    : data.closed
      ? "Client query (closed)"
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
    </div>
  );
}
