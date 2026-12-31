import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ImageOff, MapPin, ScanFace, Star } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { openFileInViewer } from "@/components/FileViewer";
import {
  fetchDayProofs,
  proofSummary,
  proofTitle,
  proofUrl,
  proofVerdict,
  visitOutcomeLabel,
  visitPurposeLabel,
  type DayProof,
} from "@/lib/day-proofs";
import { mapsUrl } from "@/lib/self-attendance";
import { clockIST, durationLabel } from "@/lib/radar-status";
import { errorMessage } from "@/lib/form-copy";
import { cn } from "@/lib/utils";
import { VisitPointsView } from "@/components/radar/VisitPoints";

const TONE = {
  ok: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  warn: "bg-rose-500/15 text-rose-800 dark:text-rose-300",
  none: "bg-secondary text-foreground",
};

/**
 * One preview for a whole day: every photo with the name, time, place and distance below it. Used by Radar,
 * Staff Attendance and Presence checks so the same proof always looks the same.
 */
export function DayProofsDialog({
  candidateId,
  date,
  startAt,
  onClose,
}: {
  candidateId: string | null;
  date: string;
  /** Record to open first (punch / visit / check id, with its kind for start and end). */
  startAt?: { id?: string; kind?: DayProof["kind"] } | null;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: ["day-proofs", candidateId, date],
    enabled: !!candidateId,
    staleTime: 30_000,
    queryFn: () => fetchDayProofs(candidateId!, date),
  });
  const items = q.data?.items ?? [];
  const [i, setI] = useState(0);
  const key = startAt ? `${startAt.kind ?? ""}:${startAt.id ?? ""}` : "";
  useEffect(() => {
    if (!q.data) return;
    const at = q.data.items.findIndex(
      (x) => (!startAt?.kind || x.kind === startAt.kind) && (!startAt?.id || x.id === startAt.id),
    );
    setI(Math.max(0, at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, key]);
  const it = items[Math.min(i, items.length - 1)] ?? null;
  const go = (d: number) => setI((n) => Math.min(items.length - 1, Math.max(0, n + d)));
  const day = new Date(`${date}T12:00:00`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const person = [q.data?.person?.name, q.data?.person?.code].filter(Boolean).join(" · ");

  return (
    <Dialog open={!!candidateId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") go(1);
          if (e.key === "ArrowLeft") go(-1);
        }}
      >
        <DialogHeader>
          <DialogTitle className="pr-8">{person || "Day preview"}</DialogTitle>
          <DialogDescription>
            {day}
            {items.length ? ` · ${proofSummary(items)}` : ""}
          </DialogDescription>
        </DialogHeader>
        {q.isLoading ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Loading the day…</p>
        ) : q.error ? (
          <p className="py-10 text-center text-sm text-destructive">{errorMessage(q.error)}</p>
        ) : !it ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Nothing recorded on this day.
          </p>
        ) : (
          <div className="space-y-4">
            <div
              className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]"
              role="tablist"
              aria-label="Records of the day"
            >
              {items.map((x, n) => (
                <button
                  key={`${x.kind}-${x.id}`}
                  type="button"
                  role="tab"
                  aria-selected={x === it}
                  onClick={() => setI(n)}
                  className={cn(
                    "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition",
                    x === it
                      ? "bg-foreground text-background"
                      : "bg-secondary text-foreground hover:bg-secondary/70",
                  )}
                >
                  {proofVerdict(x).tone === "warn" && (
                    <span className="h-2 w-2 rounded-full bg-rose-500" aria-label="Needs a look" />
                  )}
                  {proofTitle(x, checkNo(items, x))}
                  <span className="tabular-nums opacity-70">{clockIST(x.at)}</span>
                </button>
              ))}
            </div>
            <ProofCard item={it} person={person} title={proofTitle(it, checkNo(items, it))} />
            {items.length > 1 && (
              <div className="flex items-center justify-between">
                <Button
                  variant="outline"
                  className="rounded-full"
                  disabled={i <= 0}
                  onClick={() => go(-1)}
                >
                  <ChevronLeft className="mr-1 h-4 w-4" /> Previous
                </Button>
                <span className="text-[13px] tabular-nums text-muted-foreground">
                  {Math.min(i, items.length - 1) + 1} of {items.length}
                </span>
                <Button
                  variant="outline"
                  className="rounded-full"
                  disabled={i >= items.length - 1}
                  onClick={() => go(1)}
                >
                  Next <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const checkNo = (items: DayProof[], x: DayProof) =>
  x.kind === "check" ? items.filter((k) => k.kind === "check").indexOf(x) + 1 : undefined;

function Photo({
  bucket,
  path,
  label,
  small,
}: {
  bucket: string;
  path: string | null;
  label: string;
  small?: boolean;
}) {
  const q = useQuery({
    queryKey: ["proof-url", bucket, path],
    enabled: !!path,
    staleTime: 8 * 60_000,
    queryFn: () => proofUrl(bucket, path),
  });
  if (!path || (q.isFetched && !q.data))
    return (
      <div className="grid h-40 place-items-center rounded-2xl bg-secondary text-[13px] text-muted-foreground">
        <span className="flex items-center gap-2">
          <ImageOff className="h-4 w-4" /> {path ? "Photo could not be opened" : "No photo"}
        </span>
      </div>
    );
  if (!q.data)
    return (
      <div className={cn("animate-pulse rounded-2xl bg-secondary", small ? "h-24" : "h-72")} />
    );
  return (
    <button
      type="button"
      data-panel="true"
      aria-label={`Open ${label} full size`}
      onClick={() => {
        if (!openFileInViewer({ url: q.data!, name: `${label}.jpg` }))
          window.open(q.data!, "_blank", "noopener");
      }}
      className="block w-full overflow-hidden rounded-2xl bg-secondary"
    >
      <img
        src={q.data}
        alt={label}
        className={cn("mx-auto w-full object-contain", small ? "max-h-24" : "max-h-[52dvh]")}
      />
    </button>
  );
}

export function ProofCard({ item: it, person, title }: { item: DayProof; person: string; title: string }) {
  const verdict = proofVerdict(it);
  const map = mapsUrl(it.lat, it.lng);
  const v = it.visit;
  const facts: [string, React.ReactNode][] = [
    ["Name", person],
    [
      "Time",
      v
        ? `${clockIST(v.in)} → ${v.out ? `${clockIST(v.out)} · ${durationLabel(v.in, v.out)}` : "not finished"}`
        : clockIST(it.at),
    ],
    [
      v ? "Client" : "Site",
      it.site ? `${it.site}${it.site_code ? ` (${it.site_code})` : ""}` : null,
    ],
    ["Place", it.place],
    [
      "Location",
      map ? (
        <a
          href={map}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
        >
          <MapPin className="h-3.5 w-3.5" /> {it.lat!.toFixed(5)}, {it.lng!.toFixed(5)}
          {it.accuracy != null ? ` · ±${Math.round(it.accuracy)} m` : ""}
        </a>
      ) : null,
    ],
    ["Kind", visitPurposeLabel(v?.purpose)],
    ["Reason", v?.reason],
    ["Nearest location", it.at_place],
    ["Met", v?.met],
    [
      "Rating",
      v?.rating ? (
        <span className="inline-flex items-center gap-0.5" aria-label={`${v.rating} out of 5`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Star
              key={n}
              className={cn(
                "h-4 w-4",
                n <= v.rating! ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40",
              )}
            />
          ))}
          {v.outcome && <span className="ml-1.5">{visitOutcomeLabel(v.outcome)}</span>}
        </span>
      ) : null,
    ],
    ["What happened", v?.notes],
    ["Next step", v?.next_step],
  ];
  return (
    <div className="space-y-3">
      <Photo bucket={it.bucket} path={it.photo} label={`${title} — ${person}`} />
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-full px-3 py-1 text-[13px] font-medium", TONE[verdict.tone])}>
          {verdict.text}
        </span>
        {it.face && (
          <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-[13px]">
            <ScanFace className="h-3.5 w-3.5" /> Face ID confirmed
          </span>
        )}
      </div>
      <dl className="divide-y divide-border/60 text-[14px]">
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words text-foreground">{value}</dd>
            </div>
          ))}
      </dl>
      <VisitPointsView points={v?.points} />
      {it.signature && (
        <div>
          <div className="mb-1 text-[13px] text-muted-foreground">Client signature</div>
          <Photo bucket={it.bucket} path={it.signature} label="Client signature" small />
        </div>
      )}
    </div>
  );
}
