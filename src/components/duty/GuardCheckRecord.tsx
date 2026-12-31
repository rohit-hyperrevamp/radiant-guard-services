import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useDutyLanguage } from "@/lib/duty-language";
import { fetchGuardScores, GUARD_SCORES_KEY, scoreTone, type GuardScore } from "@/lib/guard-talks";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

export function ScorePill({ score, className }: { score: number; className?: string }) {
  return <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums", scoreTone(score), className)}><ShieldCheck className="h-3.5 w-3.5" aria-hidden />{score}%</span>;
}

function Facts({ s }: { s: GuardScore }) {
  const { t } = useDutyLanguage();
  const facts: [string, number][] = [
    [t("checksMissed"), s.missed], [t("checksAway"), s.outside + s.moved_away], [t("checksUniform"), s.uniform_no + s.neat_no], [t("checksShaven"), s.shaven_no],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {facts.map(([label, n]) => (
        <div key={label} className="min-w-0 rounded-xl bg-secondary/60 px-3 py-2">
          <div className={cn("text-lg font-semibold tabular-nums", n > 0 ? "text-red-700 dark:text-red-300" : "text-foreground")}>{n}</div>
          <div className="text-xs leading-tight text-muted-foreground">{label}</div>
        </div>
      ))}
    </div>
  );
}

const useScore = (candidateId: string | null) => {
  const session = useHasSupabaseSession();
  return useQuery({ queryKey: [...GUARD_SCORES_KEY, candidateId], enabled: session && !!candidateId, staleTime: 60_000, retry: false, queryFn: async () => (await fetchGuardScores(candidateId))[0] ?? null });
};

/** This month's presence checks of one guard: score and what went wrong. Hidden when there was no check yet. */
export function GuardCheckRecord({ candidateId, title, className }: { candidateId: string | null; title?: string; className?: string }) {
  const { t } = useDutyLanguage();
  const q = useScore(candidateId);
  if (!q.data) return null;
  return (
    <section className={cn("rounded-[var(--r-card)] border border-border/60 bg-card p-4", className)} data-testid="guard-check-record">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="min-w-0 text-base font-semibold text-foreground">{title ?? t("myChecks")}</h2>
        <span className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground"><span className="max-[380px]:hidden">{t("checksGood", { good: q.data.good, all: q.data.checks })}</span><ScorePill score={q.data.score} /></span>
      </div>
      <Facts s={q.data} />
    </section>
  );
}

export function GuardRecordDialog({ candidateId, name, onClose }: { candidateId: string; name: string; onClose: () => void }) {
  const { t } = useDutyLanguage();
  const q = useScore(candidateId);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <div className="pr-8">
          <DialogTitle className="text-lg font-semibold">{name}</DialogTitle>
          <DialogDescription className="sr-only">{t("checksThisMonth")}</DialogDescription>
          <p className="text-sm text-muted-foreground">{t("checksThisMonth")}{q.data ? `: ${t("checksGood", { good: q.data.good, all: q.data.checks })}` : ""}</p>
        </div>
        {q.data ? <><ScorePill score={q.data.score} className="w-fit text-sm" /><Facts s={q.data} /></> : <p className="py-4 text-sm text-muted-foreground">{q.isLoading ? "…" : t("noChecksYet")}</p>}
      </DialogContent>
    </Dialog>
  );
}
