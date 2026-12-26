import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle, KeyRound, Loader2, Package, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { useDutyLanguage } from "@/lib/duty-language";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import {
  REQUEST_EVENT_LABEL,
  REQUEST_REASONS,
  REQUEST_STATUS_LABEL,
  listRequests,
  myHandoverCode,
  myUniform,
  productName,
  returnReasonLabel,
  type HandoverBatch,
  type RequestRow,
} from "@/lib/inventory-api";
import { AskForStockDialog, BatchLines, shortDate } from "@/components/inventory/GuardHandoverPanel";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { DashboardSkeleton } from "@/components/Skeletons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/my-inventory")({ component: MyUniformPage });

function MyUniformPage() {
  const hasSession = useHasSupabaseSession();
  const [askOpen, setAskOpen] = useState(false);
  const { t } = useDutyLanguage();

  const uniform = useQuery({
    queryKey: ["inv", "my-uniform"],
    enabled: hasSession,
    refetchInterval: 20_000,
    queryFn: myUniform,
  });
  const requests = useQuery({
    queryKey: ["inv", "requests", "mine"],
    enabled: hasSession,
    refetchInterval: 60_000,
    queryFn: () => listRequests("mine", "all"),
  });

  if (!hasSession || uniform.isLoading) return <DashboardSkeleton />;
  if (uniform.isError) {
    return <div className="rounded-[var(--r-card)] bg-card p-6 text-sm text-destructive">{(uniform.error as Error).message}</div>;
  }
  const data = uniform.data;
  if (!data) {
    return <div className="rounded-[var(--r-card)] bg-card p-6 text-sm text-muted-foreground">No employee profile found for this account.</div>;
  }

  const pieces = data.holdings.reduce((sum, h) => sum + Number(h.qty || 0), 0);
  const openRequests = (requests.data ?? []).filter((r) => r.status === "open" || r.status === "on_the_way").length;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("myUniform")}
        crumbs={[{ label: "My Uniform" }]}
        primaryAction={{ label: t("askUniform"), icon: Plus, onClick: () => setAskOpen(true) }}
        kpis={
          <>
            <PageStat label={t("piecesWithMe")} value={pieces.toLocaleString("en-IN")} />
            <PageStat label={t("waitingForCode")} value={data.pending.length.toLocaleString("en-IN")} />
            <PageStat label={t("openRequests")} value={openRequests.toLocaleString("en-IN")} />
          </>
        }
      />

      {data.pending.map((b) => (
        <PendingCard key={b.batch_id} batch={b} />
      ))}

      <section className="rounded-[var(--r-card)] bg-card p-4 sm:p-6">
        <div className="mb-3 flex items-center gap-2">
          <Package className="h-5 w-5 text-accent" />
          <h2 className="text-lg font-medium text-foreground">{t("myUniform")}</h2>
        </div>
        {data.holdings.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{t("nothingYet")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.holdings.map((h) => (
              <li key={`${h.item_id}|${h.size_value}`} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-medium text-foreground">{productName(h.item_name, h.colour)}</div>
                  {h.size_value && <div className="text-xs text-muted-foreground">{t("size", { size: h.size_value })}</div>}
                </div>
                <span className="rounded-full bg-secondary px-3 py-1 text-base font-medium tabular-nums">{Number(h.qty)}</span>
              </li>
            ))}
          </ul>
        )}
        <Button type="button" size="lg" className="mt-4 h-12 w-full rounded-full" onClick={() => setAskOpen(true)}>
          <Plus className="h-5 w-5" /> {t("askUniform")}
        </Button>
      </section>

      <section className="rounded-[var(--r-card)] bg-card p-4 sm:p-6">
        <h2 className="mb-3 text-lg font-medium text-foreground">{t("myRequests")}</h2>
        {requests.isLoading ? (
          <div className="h-16 animate-pulse rounded-xl bg-muted" />
        ) : requests.isError ? (
          <p className="text-sm text-destructive">{(requests.error as Error).message}</p>
        ) : !requests.data?.length ? (
          <p className="py-2 text-sm text-muted-foreground">{t("noRequests")}</p>
        ) : (
          <div className="space-y-3">
            {requests.data.map((r) => (
              <RequestCard key={r.id} r={r} />
            ))}
          </div>
        )}
      </section>

      <section className="rounded-[var(--r-card)] bg-card p-4 sm:p-6">
        <h2 className="mb-3 text-lg font-medium text-foreground">{t("history")}</h2>
        {data.history.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">{t("nothing")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.history.map((h, i) => {
              const got = h.kind === "issue";
              return (
                <li key={`${h.number}-${i}`} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">
                      <span className={cn(got ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
                        {t(got ? "received" : h.kind === "collection" ? "collected" : "returned")}
                      </span>{" "}
                      {h.item_name}
                      {h.size_value ? ` · ${h.size_value}` : ""} × {Number(h.qty)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {[got && h.from ? `from ${h.from}` : null, !got && h.reason && h.reason !== "other" ? returnReasonLabel(h.reason) : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{shortDate(h.at)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AskForStockDialog open={askOpen} onOpenChange={setAskOpen} />
    </div>
  );
}

/** A hand-over waiting for this person's code. */
function PendingCard({ batch }: { batch: HandoverBatch }) {
  const [shown, setShown] = useState<{ code: string; expires_at: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { t } = useDutyLanguage();

  useEffect(() => {
    if (!shown) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [shown]);

  const getCode = useMutation({
    mutationFn: () => myHandoverCode(batch.batch_id),
    onSuccess: (c) => {
      setShown(c);
      setNow(Date.now());
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const left = shown ? Math.max(0, Math.floor((new Date(shown.expires_at).getTime() - now) / 1000)) : 0;
  const expired = !!shown && left <= 0;
  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, "0");

  return (
    <section className="rounded-[var(--r-card)] border-2 border-accent/40 bg-card p-4 sm:p-6">
      <div className="mb-3 flex items-center gap-2">
        <KeyRound className="h-5 w-5 text-accent" />
        <h2 className="text-lg font-medium text-foreground">{t("needsCode", { name: batch.holder_name || t("yourOfficer") })}</h2>
      </div>
      <BatchLines lines={batch.lines} who="You" />

      <div className="mt-4 flex flex-col items-center gap-3">
        {shown && !expired ? (
          <>
            <div className="text-sm text-muted-foreground">{t("tellCode", { name: batch.holder_name || t("yourOfficer") })}</div>
            <div className="flex gap-1.5 sm:gap-2" aria-label={`Your code ${shown.code.split("").join(" ")}`}>
              {shown.code.split("").map((d, i) => (
                <span
                  key={i}
                  className="grid h-14 w-11 place-items-center rounded-xl bg-secondary text-3xl font-semibold tabular-nums text-foreground sm:h-16 sm:w-12"
                >
                  {d}
                </span>
              ))}
            </div>
            <div className="text-sm text-muted-foreground">
              {t("worksFor", { time: `${mm}:${ss}` })}
            </div>
          </>
        ) : (
          <Button
            type="button"
            size="lg"
            className="h-16 w-full rounded-full text-lg"
            disabled={getCode.isPending}
            onClick={() => getCode.mutate()}
          >
            {getCode.isPending ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : expired ? (
              <RefreshCw className="h-5 w-5" />
            ) : (
              <KeyRound className="h-5 w-5" />
            )}
            {t(expired ? "newCode" : "showCode")}
          </Button>
        )}
        {expired && <p className="text-sm text-muted-foreground">{t("codeExpired")}</p>}
      </div>
    </section>
  );
}

function RequestCard({ r }: { r: RequestRow }) {
  const reason = REQUEST_REASONS.find((x) => x.value === r.reason)?.label ?? r.reason;
  const closedBad = r.status === "rejected" || r.status === "cancelled";
  return (
    <div className="rounded-[var(--r-inner)] border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">
            {r.lines.map((l) => `${productName(l.item_name, l.colour)}${l.size_value ? ` · ${l.size_value}` : ""} × ${Number(l.qty)}`).join(", ")}
          </div>
          <div className="text-xs text-muted-foreground">
            {r.request_number} · {reason} · {shortDate(r.created_at)}
          </div>
        </div>
        <span
          className={cn(
            "rounded-full px-2.5 py-1 text-xs font-medium",
            r.status === "fulfilled"
              ? "bg-[rgb(var(--tint-emerald))] text-foreground"
              : closedBad
                ? "bg-[rgb(var(--tint-rose))] text-foreground"
                : "bg-[rgb(var(--tint-blue))] text-foreground",
          )}
        >
          {REQUEST_STATUS_LABEL[r.status] ?? r.status}
        </span>
      </div>
      {r.events.length > 0 && (
        <ol className="mt-3 space-y-1.5">
          {r.events.map((e, i) => {
            const last = i === r.events.length - 1;
            return (
              <li key={i} className="flex items-start gap-2 text-xs">
                {last ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                ) : (
                  <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1 text-foreground">
                  {REQUEST_EVENT_LABEL[e.action] ?? e.action}
                  {e.holder_name && ["raised", "forwarded", "stock_sent", "stock_arrived"].includes(e.action) ? ` ${e.holder_name}` : ""}
                  {e.note ? <span className="text-muted-foreground"> — {e.note}</span> : null}
                </span>
                <span className="shrink-0 text-muted-foreground">{shortDate(e.at)}</span>
              </li>
            );
          })}
        </ol>
      )}
      {closedBad && r.closed_note && <p className="mt-2 text-xs text-muted-foreground">Why: {r.closed_note}</p>}
    </div>
  );
}
