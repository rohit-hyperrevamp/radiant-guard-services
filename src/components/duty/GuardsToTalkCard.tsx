import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { BellRing, Camera, Check, Phone, UserRoundCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CardInfo } from "@/components/WhyHint";
import { DutyPhoto, GuardPhotoReview } from "@/components/duty/GuardPhotoReview";
import { GuardRecordDialog } from "@/components/duty/GuardCheckRecord";
import { useDutyLanguage } from "@/lib/duty-language";
import { errorMessage } from "@/lib/form-copy";
import { farText, fetchGuardTalks, fetchPhotosToCheck, groupTalks, GUARD_PHOTOS_KEY, GUARD_TALKS_KEY, talkDone, talkNudge, type GuardTalk, type PhotoToCheck } from "@/lib/guard-talks";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { istTimeLabel } from "@/lib/workday";
import { istDateOf } from "@/lib/self-attendance";

const SHOWN = 4;

/**
 * Field officer home: photos to look at, and the guards to speak to (missed check, away from the site, moved away,
 * uniform not proper) with photo, Call, one-tap nudge and "Told". `whenAsked`: on the main dashboard only from its notice.
 */
export function GuardsToTalkCard({ whenAsked = false }: { whenAsked?: boolean }) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const { t } = useDutyLanguage();
  const { canWidget } = useCurrentPermissions();
  const search = useSearch({ strict: false }) as { talk?: unknown };
  const on = session && canWidget("guards_to_talk") && (!whenAsked || !!search.talk);
  const ref = useRef<HTMLElement>(null);
  const talks = useQuery({ queryKey: GUARD_TALKS_KEY, enabled: on, queryFn: fetchGuardTalks, refetchInterval: 60_000 });
  const photos = useQuery({ queryKey: GUARD_PHOTOS_KEY, enabled: on, queryFn: fetchPhotosToCheck, refetchInterval: 60_000 });
  const [reviewing, setReviewing] = useState<PhotoToCheck[] | null>(null);
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (search.talk && talks.isSuccess) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [search.talk, talks.isSuccess]);

  const done = useMutation({
    mutationFn: (ids: string[]) => talkDone(ids),
    onSuccess: () => { toast.success(t("talkDoneSaved")); void qc.invalidateQueries({ queryKey: GUARD_TALKS_KEY }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const nudge = useMutation({
    mutationFn: (id: string) => talkNudge(id),
    onSuccess: () => { toast.success(t("nudgeSent")); void qc.invalidateQueries({ queryKey: GUARD_TALKS_KEY }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const people = groupTalks(talks.data ?? []);
  const pile = photos.data ?? [];
  if (!on || (!people.length && !pile.length && !reviewing)) return null;
  const today = istDateOf();
  const when = (iso: string) => {
    const d = istDateOf(new Date(iso));
    return d === today ? istTimeLabel(iso) : `${new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" })}, ${istTimeLabel(iso)}`;
  };
  const why = (x: GuardTalk) =>
    x.kind === "missed" ? t("whyMissed", { time: when(x.happened_at) })
      : x.kind === "outside" ? t("whyOutside", { far: farText(x.distance_m), time: when(x.happened_at) })
        : x.kind === "moved_away" ? t("whyMoved", { far: farText(x.distance_m), time: when(x.happened_at) })
          : `${x.detail} (${when(x.happened_at)})`;

  return (
    <section ref={ref} className="scroll-mt-32 rounded-[var(--r-card)] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:p-5" data-testid="guards-to-talk">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <UserRoundCheck className="h-4 w-4 shrink-0 text-amber-600" /> {t("guardsToTalk")}
        {people.length > 0 && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold tabular-nums text-amber-800 dark:text-amber-300">{people.length}</span>}
        <CardInfo k="guards_to_talk" />
      </h2>
      {pile.length > 0 && (
        <Button variant="outline" className="mt-3 h-auto min-h-12 w-full justify-start gap-2 whitespace-normal rounded-2xl text-left text-[15px]" onClick={() => setReviewing(pile)}>
          <Camera className="h-5 w-5 shrink-0" /> {t("photosToCheck", { count: pile.length })}
        </Button>
      )}
      <ul className="mt-1 divide-y divide-border/60">
        {(all ? people : people.slice(0, SHOWN)).map((p) => {
          const nudged = p.nudged_at && Date.now() - Date.parse(p.nudged_at) < 30 * 60_000;
          return (
            <li key={p.candidate_id} className="py-3">
              <div className="flex items-start gap-3">
                <DutyPhoto path={p.photo} name={p.name} className="h-16 w-12 shrink-0" />
                <div className="min-w-0 flex-1">
                  <button type="button" data-no-pill className="block max-w-full truncate text-left text-[15px] font-semibold text-foreground" onClick={() => setPerson({ id: p.candidate_id, name: p.name })}>
                    {p.name}{p.code ? ` · ${p.code}` : ""}
                  </button>
                  <p className="truncate text-xs text-muted-foreground">{p.site}</p>
                  <ul className="mt-1 space-y-0.5 text-[13px] text-red-700 dark:text-red-300">
                    {p.talks.slice(0, 3).map((x) => <li key={x.id}>{why(x)}{x.kind !== "not_proper" && x.detail ? `. ${x.detail}` : ""}</li>)}
                    {p.talks.length > 3 && <li className="text-muted-foreground">{t("andMore", { count: p.talks.length - 3 })}</li>}
                  </ul>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {p.mobile ? (
                  <Button asChild variant="outline" className="h-11 rounded-full px-2"><a href={`tel:${p.mobile}`}><Phone className="h-4 w-4 shrink-0" /> {t("call")}</a></Button>
                ) : <span />}
                <Button variant="outline" className="h-11 rounded-full px-2" disabled={!!nudged || nudge.isPending} onClick={() => nudge.mutate(p.talks[0].id)}>
                  <BellRing className="h-4 w-4 shrink-0" /> {t(nudged ? "nudged" : "nudge")}
                </Button>
                <Button className="h-11 rounded-full px-2" disabled={done.isPending} onClick={() => done.mutate(p.talks.map((x) => x.id))}>
                  <Check className="h-4 w-4 shrink-0" /> {t("told")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {people.length > SHOWN && (
        <Button variant="ghost" className="h-11 w-full rounded-full" onClick={() => setAll((v) => !v)}>{all ? t("showLess") : t("showAll", { count: people.length })}</Button>
      )}
      {reviewing && <GuardPhotoReview photos={reviewing} onClose={() => setReviewing(null)} />}
      {person && <GuardRecordDialog candidateId={person.id} name={person.name} onClose={() => setPerson(null)} />}
    </section>
  );
}
