import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { Phone, UserRoundCheck, UserRoundX } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AssignDutyDialog, type AssignDutyPrefill } from "@/components/duty/AssignDutyDialog";
import { FreePeople } from "@/components/duty/FreePeople";
import { useDutyLanguage } from "@/lib/duty-language";
import { todayIST } from "@/lib/duty-assignments";
import { RELIEVER_KEY, fetchMyRelieverWait, fetchRelieverWaits, relieverCame, relieverNotCome, relieverStage, waitedMs } from "@/lib/reliever-wait";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";
import { formatHoursMinutes, istTimeLabel } from "@/lib/workday";

/** Guard's duty card: from 15 minutes before the duty ends, one tap tells the officer nobody has come to take over. */
/** The person's own reliever answer: one shared read, so a sheet can wait for it before it opens. */
export function useMyRelieverWait(enabled = true) {
  const session = useHasSupabaseSession();
  return useQuery({ queryKey: [...RELIEVER_KEY, "mine"], enabled: enabled && session, queryFn: fetchMyRelieverWait, staleTime: 60_000, refetchInterval: 5 * 60_000, retry: 1 });
}

export function RelieverNotCome({ now, compact = false }: { now: number; compact?: boolean }) {
  const { lang, t } = useDutyLanguage();
  const qc = useQueryClient();
  const q = useMyRelieverWait();
  const send = useMutation({
    mutationFn: (what: "ask" | "came"): Promise<unknown> => (what === "ask" ? relieverNotCome() : relieverCame()),
    onSuccess: () => void qc.invalidateQueries({ queryKey: RELIEVER_KEY }),
    onError: (e: Error) => toast.error(e.message),
  });
  const stage = relieverStage(q.data, now);
  if (!stage || !q.data) return null;
  if (compact && stage === "ask") {
    return (
      <Button variant="secondary" className="h-12 w-full rounded-full" disabled={send.isPending} onClick={() => send.mutate("ask")}>
        <UserRoundX className="h-4 w-4" /> {t("relieverNotCome")}
      </Button>
    );
  }
  const names = q.data.told ?? [];
  const time = formatHoursMinutes(waitedMs(q.data.duty_end, null, now), lang);
  return (
    <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-3">
      <p className="text-[13px] leading-snug text-foreground">
        {stage === "ask" ? t("relieverHelp") : names.length ? t("relieverTold", { names: names.join(", "), time }) : t("relieverNobodyTold", { time })}
      </p>
      <Button className="mt-2 h-12 w-full rounded-xl text-sm font-semibold" variant={stage === "ask" ? "default" : "outline"} disabled={send.isPending} onClick={() => send.mutate(stage === "ask" ? "ask" : "came")}>
        {stage === "ask" ? <UserRoundX className="h-4 w-4" /> : <UserRoundCheck className="h-4 w-4" />}
        {t(stage === "ask" ? "relieverNotCome" : "relieverCame")}
      </Button>
    </div>
  );
}

/** Officer: guards still at the post after duty, with Call and free people to send. On the main dashboard only from its notice. */
export function RelieverWaitsCard({ whenAsked = false }: { whenAsked?: boolean }) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const asked = !!(useSearch({ strict: false }) as { reliever?: unknown }).reliever;
  const ref = useRef<HTMLDivElement>(null);
  const [cover, setCover] = useState<AssignDutyPrefill | null>(null);
  const q = useQuery({ queryKey: [...RELIEVER_KEY, "officer"], enabled: session && (!whenAsked || asked), queryFn: fetchRelieverWaits, refetchInterval: 60_000, retry: 1 });
  useEffect(() => {
    if (asked && ref.current) ref.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [asked, q.isSuccess]);
  const came = useMutation({
    mutationFn: (id: string) => relieverCame(id),
    onSuccess: () => { toast.success("Noted: the reliever has come"); void qc.invalidateQueries({ queryKey: RELIEVER_KEY }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = q.data ?? [];
  if (!rows.length || (whenAsked && !asked)) return null;
  return (
    <div ref={ref} className="rounded-[var(--r-card)] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><UserRoundX className="h-4 w-4 text-amber-600" /> Waiting for a reliever</h2>
      <ul className="mt-2 divide-y">
        {rows.map((r) => (
          <li key={r.id} className={cn("py-3", !r.ended_at && "-mx-2 rounded-xl bg-amber-500/10 px-2")}>
            <p className="truncate text-sm font-medium">{r.person}{r.person_code ? ` · ${r.person_code}` : ""}</p>
            <p className="truncate text-xs text-muted-foreground">{r.unit_code} {r.unit_name}</p>
            <p className="mt-1 text-xs">Duty ended {istTimeLabel(r.duty_end)} · {r.ended_at ? "waited" : "waiting"} {formatHoursMinutes(waitedMs(r.duty_end, r.ended_at, Date.now()))}</p>
            {!r.ended_at && (
              <>
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.mobile && <Button asChild size="sm" variant="outline"><a href={`tel:${r.mobile}`}><Phone className="mr-1 h-3.5 w-3.5" /> Call</a></Button>}
                  <Button size="sm" variant="secondary" disabled={came.isPending} onClick={() => came.mutate(r.id)}>Reliever has come</Button>
                </div>
                {r.unit_id && (
                  <FreePeople unitId={r.unit_id} from={todayIST()} leaveOut={r.candidate_id}
                    onPick={(p) => setCover({ person: p, site: { unit_id: r.unit_id!, code: r.unit_code, name: r.unit_name, org: null }, from: todayIST() })} />
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      <AssignDutyDialog open={!!cover} prefill={cover} onOpenChange={(o) => { if (!o) setCover(null); }} />
    </div>
  );
}
