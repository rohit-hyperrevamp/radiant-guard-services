import { placeMargin } from "@/lib/attendance-position";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, CheckCircle2, Loader2, MapPin } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { captureVisitPhoto } from "@/lib/attendance-selfie";
import { signedProofUrl, uploadVisitProof } from "@/lib/field-visits";
import { errorText } from "@/lib/form-copy";
import { distanceMeters, formatDistance, type Geo } from "@/lib/self-attendance";
import { fetchVisitPoints, savePointDone, type SitePlace } from "@/lib/site-places";
import { cn } from "@/lib/utils";

/** Tap to fill, or type: the usual words for one place. */
export function QuickWords({ words, value, onPick }: { words: readonly string[]; value: string; onPick: (word: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {words.map((w) => (
        <button key={w} type="button" aria-pressed={value === w} onClick={() => onPick(w)}
          className={cn("min-h-10 rounded-full border px-3.5 text-[13px] font-medium", value === w ? "border-accent bg-accent text-white" : "border-border bg-card")}>{w}</button>
      ))}
    </div>
  );
}
export const PLACE_REVIEWS = ["All okay", "Guard present and alert", "Guard missing", "Uniform not proper", "Problem at this gate"] as const;
export const visitPointsKey = (visitId: string) => ["visit-points", visitId] as const;

/** A site with several places: each one needs its own photo and short review, taken at that place (`visit_point_done`). */
export function VisitPointsChecklist({ visitId, candidateId, person, site, places, radius, pos }: {
  visitId: string; candidateId: string; person: string; site: string; places: SitePlace[]; radius: number; pos: Geo | null;
}) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: visitPointsKey(visitId), queryFn: () => fetchVisitPoints(visitId) });
  const done = new Map((q.data ?? []).map((p) => [p.place_id, p]));
  const [open, setOpen] = useState<string | null>(null);
  const [review, setReview] = useState("");
  const [photo, setPhoto] = useState("");
  const show = (id: string | null) => { setOpen(id); setReview(""); setPhoto(""); };
  const shoot = useMutation({
    networkMode: "always",
    mutationFn: async (p: SitePlace) => {
      if (!pos) throw new Error("Waiting for your location. Turn on GPS and try again.");
      return captureVisitPhoto({ name: person, site: `${site} - ${p.name}`, geo: pos });
    },
    onSuccess: (shot) => { if (shot) setPhoto(shot.dataUrl); },
    onError: (e) => toast.error(errorText(e, "The photo could not be taken")),
  });
  const save = useMutation({
    networkMode: "always",
    mutationFn: async (p: SitePlace) => {
      if (!pos) throw new Error("Waiting for your location. Turn on GPS and try again.");
      const path = await uploadVisitProof({ candidateId, visitId, kind: "client", dataUrl: photo });
      return savePointDone({ visitId, placeId: p.id, photo: path, review: review.trim(), lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy });
    },
    onSuccess: (r, p) => {
      toast.success(r.done >= r.total ? "All locations are done" : `${p.name} is done. ${r.total - r.done} left.`);
      show(null);
      void qc.invalidateQueries({ queryKey: visitPointsKey(visitId) });
    },
    onError: (e) => toast.error(errorText(e, "Could not save this location")),
  });
  const busy = shoot.isPending || save.isPending;
  return (
    <section className="space-y-2" aria-label="Locations of this site">
      <p className="text-[13px] font-semibold text-foreground">This site has {places.length} locations · {places.filter((p) => done.has(p.id)).length} done</p>
      <ol className="space-y-2">
        {places.map((p, i) => {
          const d = pos ? distanceMeters(pos, { lat: Number(p.latitude), lng: Number(p.longitude) }) : null;
          const limit = p.radius_m ?? radius;
          const near = d != null && d <= limit + placeMargin(pos?.accuracy);
          const saved = done.get(p.id);
          return (
            <li key={p.id} className={cn("rounded-2xl border p-3", saved ? "border-emerald-500/40 bg-emerald-500/10" : "border-border")}>
              <div className="flex items-center gap-3">
                {saved ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" /> : <MapPin className="h-5 w-5 shrink-0 text-accent" />}
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] text-muted-foreground">Location {i + 1} of {places.length}</div>
                  <div className="break-words text-[15px] font-medium text-foreground">{p.name}</div>
                  <div className={cn("text-[12px]", !saved && !near ? "text-destructive" : "text-muted-foreground")}>
                    {saved ? saved.review : d == null ? "Finding your location…" : near ? "You are here" : `${formatDistance(d)} away. Go within ${limit} m.`}
                  </div>
                </div>
                {open !== p.id && <Button type="button" size="sm" data-no-confirm="true" variant={saved ? "ghost" : "default"} className="h-11 shrink-0 rounded-full" disabled={busy || !near} onClick={() => show(p.id)}>{saved ? "Redo" : "Start"}</Button>}
              </div>
              {open === p.id && (
                <div className="mt-3 space-y-3">
                  {photo ? <img src={photo} alt={p.name} className="w-full rounded-lg border border-border" /> : (
                    <button type="button" disabled={busy} onClick={() => shoot.mutate(p)} className="flex h-20 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-secondary/30 text-sm font-semibold text-muted-foreground">
                      {shoot.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />} Take photo of {p.name}
                    </button>
                  )}
                  <QuickWords words={PLACE_REVIEWS} value={review} onPick={setReview} />
                  <Input aria-label={`Review of ${p.name}`} value={review} onChange={(e) => setReview(e.target.value)} placeholder="Short review *" className="h-11 text-base" />
                  <div className="grid grid-cols-2 gap-2">
                    <Button type="button" variant="outline" className="h-11 rounded-full" disabled={busy} onClick={() => show(null)}>Back</Button>
                    <Button type="button" data-no-confirm="true" className="h-11 rounded-full" disabled={busy || !photo || !review.trim() || !near} onClick={() => save.mutate(p)}>
                      {save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save location
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Read only: the photo and review of each place, for managers and the officer's own history. */
export function VisitPointsView({ points }: { points: { place: string; photo: string; review: string }[] | null | undefined }) {
  const q = useQuery({
    queryKey: ["visit-point-photos", (points ?? []).map((p) => p.photo).join()],
    enabled: !!points?.length,
    staleTime: 8 * 60_000,
    queryFn: () => Promise.all((points ?? []).map((p) => signedProofUrl(p.photo))),
  });
  if (!points?.length) return null;
  return (
    <section aria-label="Locations checked" className="space-y-2">
      <div className="text-[13px] text-muted-foreground">Locations checked ({points.length})</div>
      <ul className="grid grid-cols-2 gap-2">
        {points.map((p, i) => (
          <li key={p.photo} className="overflow-hidden rounded-xl border border-border">
            {q.data?.[i] ? <a href={q.data[i]!} target="_blank" rel="noopener noreferrer"><img src={q.data[i]!} alt={p.place} className="h-36 w-full object-cover" /></a> : <div className="grid h-36 place-items-center text-[12px] text-muted-foreground">{q.isLoading ? "Loading…" : "Photo could not load"}</div>}
            <div className="p-2 text-[13px]"><div className="font-medium text-foreground">{p.place}</div><div className="break-words text-muted-foreground">{p.review}</div></div>
          </li>
        ))}
      </ul>
    </section>
  );
}
