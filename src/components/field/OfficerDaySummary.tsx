import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, LogIn, LogOut, MapPinned } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { DayProofsDialog } from "@/components/DayProofsDialog";
import { useDutyLanguage } from "@/lib/duty-language";
import { fetchDayProofs, proofUrl, type DayProof } from "@/lib/day-proofs";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { istDateOf } from "@/lib/self-attendance";
import { formatHoursMinutes, istTimeLabel } from "@/lib/workday";

export function useOfficerDayKm(candidateId: string | null, date: string) {
  const session = useHasSupabaseSession();
  return useQuery({
    queryKey: ["officer-day-km", candidateId, date],
    enabled: session && !!candidateId,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("officer_day_km" as never, { _candidate: candidateId, _date: date } as never);
      if (error) throw error;
      return data as unknown as { km: number; source: "trips" | "route" };
    },
  });
}

/** The officer's own day in one look: start, every client visit, km and end, each with its photo. Shown once duty has started. */
export function OfficerDaySummary({ candidateId }: { candidateId: string }) {
  const { lang, t } = useDutyLanguage();
  const session = useHasSupabaseSession();
  const today = istDateOf();
  const q = useQuery({ queryKey: ["day-proofs", candidateId, today], enabled: session, refetchInterval: 60_000, queryFn: () => fetchDayProofs(candidateId, today) });
  const km = useOfficerDayKm(candidateId, today);
  const [open, setOpen] = useState<{ kind: DayProof["kind"]; id: string } | null>(null);
  const items = q.data?.items ?? [];
  const start = items.find((x) => x.kind === "start");
  if (!start) return null;
  const end = items.find((x) => x.kind === "end");
  const visits = items.filter((x) => x.kind === "visit").sort((a, b) => Date.parse(a.visit!.in) - Date.parse(b.visit!.in));
  const worked = (end ? Date.parse(end.at) : Date.now()) - Date.parse(start.at);
  const tiles: [string, string][] = [
    [t("dayVisits"), String(visits.filter((v) => v.visit?.out).length)],
    [t("dayKm"), km.data ? km.data.km.toLocaleString("en-IN", { maximumFractionDigits: 1 }) : "…"],
    [t("dayHours"), formatHoursMinutes(Math.max(0, worked), lang)],
  ];
  const row = (x: DayProof, title: string, sub: string, Icon: typeof LogIn, tone: string) => (
    <li key={`${x.kind}-${x.id}`}>
      <div className="flex items-center gap-3 py-2.5">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${tone}`}><Icon className="h-4 w-4" /></span>
        <button type="button" data-no-pill className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setOpen({ kind: x.kind, id: x.id })}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-medium text-foreground">{title}</span>
            <span className="block truncate text-xs text-muted-foreground">{sub}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
        {x.photo && <ProofThumb bucket={x.bucket} path={x.photo} label={title} onOpen={() => setOpen({ kind: x.kind, id: x.id })} />}
      </div>
    </li>
  );
  return (
    <section className="rounded-[var(--r-card)] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:p-5" data-testid="officer-day">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">{t("myDay")}</h2>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${end ? "bg-secondary text-foreground" : "bg-success/15 text-success"}`}>{t(end ? "completed" : "onDuty")}</span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {tiles.map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-xl bg-secondary/60 px-2 py-2 text-center">
            <div className="truncate text-lg font-semibold tabular-nums text-foreground max-[360px]:text-base">{value}</div>
            <div className="text-xs leading-tight text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
      <ul className="mt-2 divide-y divide-border/60">
        {row(start, `${t("dayStart")} ${istTimeLabel(start.at)}`, start.place ?? t("placeSaved"), LogIn, "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300")}
        {visits.map((v) => row(v, v.site ?? t("clientVisit"), `${istTimeLabel(v.visit!.in)} - ${v.visit!.out ? istTimeLabel(v.visit!.out) : t("visitOpen")}`, MapPinned, "bg-violet-500/15 text-violet-700 dark:text-violet-300"))}
        {end && row(end, `${t("dayEnd")} ${istTimeLabel(end.at)}`, end.place ?? t("placeSaved"), LogOut, "bg-red-500/15 text-red-700 dark:text-red-300")}
      </ul>
      {open && <DayProofsDialog candidateId={candidateId} date={today} startAt={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function ProofThumb({ bucket, path, label, onOpen }: { bucket: string; path: string; label: string; onOpen: () => void }) {
  const q = useQuery({ queryKey: ["proof-url", bucket, path], staleTime: 8 * 60_000, queryFn: () => proofUrl(bucket, path) });
  return (
    <button type="button" data-no-pill data-panel="true" aria-label={label} onClick={onOpen} className="h-12 w-10 shrink-0 overflow-hidden rounded-lg bg-secondary">
      {q.data && <img src={q.data} alt="" className="h-full w-full object-cover" />}
    </button>
  );
}
