import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ImageOff, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { openFileInViewer } from "@/components/FileViewer";
import { useDutyLanguage } from "@/lib/duty-language";
import { errorMessage } from "@/lib/form-copy";
import { presenceSelfieUrl } from "@/lib/presence-checks";
import { GUARD_PHOTOS_KEY, GUARD_SCORES_KEY, GUARD_TALKS_KEY, reviewPhoto, type PhotoAnswers, type PhotoToCheck } from "@/lib/guard-talks";
import { istTimeLabel } from "@/lib/workday";
import { cn } from "@/lib/utils";

export function DutyPhoto({ path, name, className }: { path: string | null; name: string; className?: string }) {
  const q = useQuery({ queryKey: ["presence-selfie", path], enabled: !!path, staleTime: 4 * 60_000, queryFn: () => presenceSelfieUrl(path) });
  if (!path || (q.isFetched && !q.data))
    return <span className={cn("grid place-items-center rounded-xl bg-secondary text-muted-foreground", className)}><ImageOff className="h-5 w-5" aria-label="No photo" /></span>;
  if (!q.data) return <span className={cn("block animate-pulse rounded-xl bg-secondary", className)} />;
  return (
    <button type="button" data-no-pill data-panel="true" aria-label={`Open the photo of ${name}`} style={{ borderRadius: 12 }} className={cn("block overflow-hidden bg-secondary", className)}
      onClick={() => { if (!openFileInViewer({ url: q.data!, name: `${name}.jpg` })) window.open(q.data!, "_blank", "noopener"); }}>
      <img src={q.data} alt={name} className="h-full w-full object-contain" />
    </button>
  );
}

const EMPTY: PhotoAnswers = { uniform: null, shaven: null, neat: null };

/** Three questions, Yes or No each. A person decides; nothing is judged by the computer. */
export function PhotoQuestions({ checkId, initial, note: savedNote = "", onSaved }: { checkId: string; initial?: PhotoAnswers; note?: string | null; onSaved: () => void }) {
  const qc = useQueryClient();
  const { t } = useDutyLanguage();
  const [a, setA] = useState<PhotoAnswers>(initial ?? EMPTY);
  const [note, setNote] = useState(savedNote ?? "");
  useEffect(() => { setA(initial ?? EMPTY); setNote(savedNote ?? ""); /* a new photo starts clean */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkId]);
  const save = useMutation({
    mutationFn: (v: PhotoAnswers) => reviewPhoto(checkId, v, note.trim()),
    onSuccess: (_d, v) => {
      toast.success(t(v.uniform && v.shaven && v.neat ? "photoSavedGood" : "photoSavedTalk"));
      for (const k of [GUARD_PHOTOS_KEY, GUARD_TALKS_KEY, GUARD_SCORES_KEY, ["presence-checks"]]) void qc.invalidateQueries({ queryKey: k });
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const untouched = a.uniform === null && a.shaven === null && a.neat === null;
  const ready = a.uniform !== null && a.shaven !== null && a.neat !== null;
  const line = (k: keyof PhotoAnswers, text: string, hint?: string) => (
    <div className="flex items-center justify-between gap-3" role="radiogroup" aria-label={text}>
      <span className="min-w-0 text-[15px] font-medium text-foreground">{text}{hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}</span>
      <span className="flex shrink-0 gap-2">
        {[true, false].map((v) => (
          <button key={String(v)} type="button" role="radio" aria-checked={a[k] === v} data-no-pill onClick={() => setA((p) => ({ ...p, [k]: v }))}
            className={cn("inline-flex h-11 min-w-16 items-center justify-center gap-1 rounded-full px-3 text-sm font-semibold ring-1 ring-inset transition",
              a[k] === v ? (v ? "bg-emerald-600 text-white ring-emerald-600" : "bg-red-600 text-white ring-red-600") : "bg-card text-foreground ring-border")}>
            {v ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}{t(v ? "yes" : "no")}
          </button>
        ))}
      </span>
    </div>
  );
  return (
    <div className="space-y-2.5">
      {line("uniform", t("qUniform"))}
      {line("shaven", t("qShaven"), t("qShavenHint"))}
      {line("neat", t("qNeat"))}
      {ready && !(a.uniform && a.shaven && a.neat) && (
        <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={t("photoNote")} aria-label={t("photoNote")} className="h-11" />
      )}
      <Button data-no-confirm="true" className="h-12 w-full rounded-full text-base" disabled={save.isPending || (!untouched && !ready)}
        onClick={() => save.mutate(untouched ? { uniform: true, shaven: true, neat: true } : a)}>
        {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        {t(untouched ? "allGood" : "save")}
      </Button>
    </div>
  );
}

/** Photo after photo, one screen each, until the pile is empty. */
export function GuardPhotoReview({ photos, onClose }: { photos: PhotoToCheck[]; onClose: () => void }) {
  const { t } = useDutyLanguage();
  const [list] = useState(photos);
  const [i, setI] = useState(0);
  const p = list[i];
  const next = () => (i + 1 < list.length ? setI(i + 1) : onClose());
  if (!p) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-md">
        <div className="pr-8">
          <DialogTitle className="text-lg font-semibold">{p.full_name ?? "Guard"}{p.employee_code ? ` · ${p.employee_code}` : ""}</DialogTitle>
          <DialogDescription className="sr-only">{t("photosToCheck", { count: list.length })}</DialogDescription>
          <p className="truncate text-sm text-muted-foreground">{[p.unit_code, p.unit_name].filter(Boolean).join(" ")} · {istTimeLabel(p.responded_at)}{p.status === "outside" ? ` · ${t("checksAway")}` : ""}</p>
        </div>
        <DutyPhoto path={p.selfie_path} name={p.full_name ?? "Guard"} className="h-[38dvh] w-full" />
        <PhotoQuestions checkId={p.id} onSaved={next} />
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span className="tabular-nums">{t("photoOf", { n: i + 1, all: list.length })}</span>
          <Button variant="ghost" className="h-11 rounded-full" onClick={next}>{t("skip")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
