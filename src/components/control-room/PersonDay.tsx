import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BadgeCheck, ChevronLeft, ChevronRight, Flag, Handshake, IdCard, LocateFixed, Phone, Play, ShieldAlert, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { DayProofsDialog } from "@/components/DayProofsDialog";
import { PersonPhoto } from "@/components/control-room/PersonPhoto";
import type { DayRoute } from "@/components/control-room/ControlRoomMap";
import { CONTROL_KIND_LABEL, isQuiet, startLabel, type BoardPerson, type MissingPerson } from "@/lib/control-room";
import { fetchDayProofs, proofTitle, proofVerdict, visitPurposeLabel, type DayProof } from "@/lib/day-proofs";
import { fetchDriverDay, routeKm } from "@/lib/driver-route";
import { clockIST, durationLabel } from "@/lib/radar-status";
import { useTrackLines } from "@/lib/track-line";
import { timeAgo } from "@/lib/map-people";
import { indiaDate, previousIndiaDate, validWorkCoordinates } from "@/lib/work-location";
import { errorMessage } from "@/lib/form-copy";
import { pollMs } from "@/lib/device-perf";
import { cn } from "@/lib/utils";

export type OpenPerson = { id: string; name: string; code?: string; kind: BoardPerson["kind"]; role?: string; site?: string; mobile?: string; board?: BoardPerson; missing?: MissingPerson };

/** Everything about one day, shared by the panel and the map. */
export function usePersonDay(p: OpenPerson | null, date: string) {
  const live = date === (p?.board?.date ?? indiaDate());
  const every = () => (live ? pollMs(30_000) : false);
  const proofs = useQuery({
    queryKey: ["day-proofs", p?.id ?? null, date],
    enabled: !!p,
    staleTime: 25_000,
    refetchInterval: every,
    queryFn: () => fetchDayProofs(p!.id, date),
  });
  const started = !!proofs.data?.items.some((i) => i.kind === "start");
  const route = useQuery({
    queryKey: ["driver-day", p?.id, date, true],
    // Drivers' routes stay with the transport manager.
    enabled: !!p && p.kind !== "driver" && started,
    staleTime: 25_000,
    refetchInterval: every,
    queryFn: () => fetchDriverDay(p!.id, date, true),
  });
  const items = proofs.data?.items;
  const track = useTrackLines(route.data?.points, `${p?.id ?? ""}:${date}`);
  const drawn = useMemo<DayRoute | null>(() => {
    if (!items || (started && p?.kind !== "driver" && !route.data && !route.error)) return null;
    const stops: DayRoute["stops"] = [];
    const add = (lat: number | null | undefined, lng: number | null | undefined, mark: string, color: string, label: string) => {
      if (validWorkCoordinates(lat ?? null, lng ?? null)) stops.push({ lat: lat!, lng: lng!, mark, color, label });
    };
    let visit = 0;
    for (const i of items) {
      if (i.kind === "start") add(i.lat, i.lng, "S", "#16a34a", `Started duty ${clockIST(i.at)}`);
      if (i.kind === "end") add(i.lat, i.lng, "E", "#dc2626", `Ended duty ${clockIST(i.at)}`);
      if (i.kind === "visit") add(i.lat, i.lng, String(++visit), "#7c3aed", `${i.site ?? "Client visit"} ${clockIST(i.visit?.in ?? i.at)}`);
      if (i.kind === "check") add(i.lat, i.lng, i.status === "passed" ? "✓" : "!", i.status === "passed" ? "#0f766e" : "#dc2626", `Presence check ${clockIST(i.at)}`);
    }
    return { lines: track.lines, stops };
  }, [items, started, route.data, route.error, p?.kind, track.lines]);
  return { proofs, route, drawn, km: route.data ? routeKm(route.data.points) : 0 };
}

const LOOK: Record<DayProof["kind"], { icon: LucideIcon; cls: string }> = {
  start: { icon: Play, cls: "bg-emerald-600" },
  check: { icon: BadgeCheck, cls: "bg-teal-700" },
  visit: { icon: Handshake, cls: "bg-violet-600" },
  end: { icon: Flag, cls: "bg-red-600" },
};

/** Photos of the day, one signed-link request per folder. */
function useDayPhotos(items: DayProof[]) {
  const paths = items.filter((i) => i.photo).map((i) => `${i.bucket}|${i.photo}`);
  return useQuery({
    queryKey: ["control-day-photos", paths.join(",")],
    enabled: paths.length > 0,
    staleTime: 8 * 60_000,
    queryFn: async () => {
      const by = new Map<string, string[]>();
      for (const i of items) if (i.photo) by.set(i.bucket, [...(by.get(i.bucket) ?? []), i.photo]);
      const out: Record<string, string> = {};
      await Promise.all(
        [...by].map(async ([bucket, list]) => {
          const { data } = await supabase.storage.from(bucket).createSignedUrls(list, 600);
          for (const s of data ?? []) if (s.path && s.signedUrl) out[`${bucket}|${s.path}`] = s.signedUrl;
        }),
      );
      return out;
    },
  });
}

export function PersonDay({
  person: p,
  date,
  day,
  onDate,
  onBack,
  onCentre,
  onProfile,
}: {
  person: OpenPerson;
  date: string;
  day: ReturnType<typeof usePersonDay>;
  onDate: (d: string) => void;
  onBack: () => void;
  onCentre?: () => void;
  onProfile?: () => void;
}) {
  const [show, setShow] = useState<{ id: string; kind: DayProof["kind"] } | null>(null);
  const items = day.proofs.data?.items ?? [];
  const photos = useDayPhotos(items).data ?? {};
  const b = p.board;
  const today = indiaDate();
  const now = date === (b?.date ?? today);
  const start = items.find((i) => i.kind === "start");
  const end = items.find((i) => i.kind === "end");
  const quiet = b ? isQuiet(b) : false;
  const next = () => {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };
  const checkNo = (x: DayProof) => (x.kind === "check" ? items.filter((i) => i.kind === "check").indexOf(x) + 1 : undefined);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-border/60 p-4">
        <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 rounded-full text-[13px] font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Everyone
        </button>
        <div className="flex items-center gap-3">
          <PersonPhoto id={p.id} name={p.name} selfie={b?.selfie} className="h-14 w-14 text-base" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[17px] font-medium leading-tight text-foreground" title={p.name}>{p.name}</h2>
            <p className="truncate text-[13px] text-muted-foreground">{[p.code && `ID ${p.code}`, p.role ?? CONTROL_KIND_LABEL[p.kind]].filter(Boolean).join(" · ")}</p>
            {p.site && <p className="truncate text-[13px] text-muted-foreground">{p.site}</p>}
          </div>
        </div>
        <p className={cn("mt-3 rounded-xl px-3 py-2 text-[13px]", !now || (b && !b.on) ? "bg-secondary" : b ? (quiet ? "bg-amber-500/15" : "bg-emerald-500/15") : "bg-rose-500/15")}>
          {!now
            ? start ? `Worked ${end ? durationLabel(start.at, end.at) : "from " + clockIST(start.at)}` : day.proofs.isLoading ? "Loading…" : "No duty on this day"
            : b
              ? b.on
                ? `On duty since ${clockIST(b.in_at)} · ${b.live ? `seen ${timeAgo(b.seen_at)}` : "place where duty started"}${b.late ? " · came late" : ""}`
                : b.out_at ? `Duty ended at ${clockIST(b.out_at)}` : `Started at ${clockIST(b.in_at)}, end of duty not marked`
              : p.missing
                ? `Not started. ${p.missing.source === "usual" ? "Usually starts" : "Should start"} at ${startLabel(p.missing.starts)}${p.missing.cannot_come ? `. Said cannot come: ${p.missing.cannot_come}` : ""}`
                : "Not on duty now"}
        </p>
        <div className="mt-3 flex gap-2">
          {p.mobile ? (
            <Button asChild className="flex-1 rounded-full"><a href={`tel:${p.mobile}`}><Phone className="mr-1.5 h-4 w-4" />Call</a></Button>
          ) : (
            <Button disabled className="flex-1 rounded-full">No phone number</Button>
          )}
          {onProfile && <Button variant="outline" className="rounded-full" onClick={onProfile}><IdCard className="mr-1.5 h-4 w-4" />Profile</Button>}
          {onCentre && <Button variant="outline" size="icon" data-no-pill className="h-10 w-10 shrink-0 rounded-full" aria-label="Show on the map" onClick={onCentre}><LocateFixed className="h-4 w-4" /></Button>}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between px-3 py-2">
        <Button variant="ghost" size="icon" data-no-pill className="h-9 w-9 rounded-full" aria-label="Day before" onClick={() => onDate(previousIndiaDate(date))}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="text-[13px] font-medium">
          {date === today ? "Today" : date === previousIndiaDate(today) ? "Yesterday" : new Date(`${date}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}
          {day.km >= 0.1 ? <span className="font-normal text-muted-foreground"> · about {day.km.toFixed(1)} km</span> : null}
        </span>
        <Button variant="ghost" size="icon" data-no-pill className="h-9 w-9 rounded-full" aria-label="Day after" disabled={date >= today} onClick={() => onDate(next())}><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-5" data-lenis-prevent>
        {day.proofs.isLoading ? (
          <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-2xl bg-secondary" />)}</div>
        ) : day.proofs.error ? (
          <p className="py-8 text-center text-sm text-destructive">{errorMessage(day.proofs.error)}</p>
        ) : !items.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Nothing recorded on this day.</p>
        ) : (
          <ol className="relative space-y-4 before:absolute before:bottom-4 before:left-[13px] before:top-4 before:w-px before:bg-border">
            {items.map((x) => {
              const verdict = proofVerdict(x);
              const bad = verdict.tone === "warn";
              const Icon = x.kind === "check" && bad ? ShieldAlert : LOOK[x.kind].icon;
              const url = x.photo ? photos[`${x.bucket}|${x.photo}`] : undefined;
              return (
                <li key={`${x.kind}-${x.id}`} className="relative flex gap-3">
                  <span className={cn("z-10 grid h-7 w-7 shrink-0 place-items-center rounded-full text-white", bad && x.kind === "check" ? "bg-red-600" : LOOK[x.kind].cls)}><Icon className="h-3.5 w-3.5" /></span>
                  <button type="button" data-panel="true" onClick={() => setShow({ id: x.id, kind: x.kind })} className="flex min-w-0 flex-1 items-start gap-3 rounded-2xl text-left hover:bg-secondary/60">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[14px] font-medium text-foreground">{x.kind === "visit" ? x.site ?? "Client visit" : proofTitle(x, checkNo(x))}</span>
                        <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{clockIST(x.visit?.in ?? x.at)}</span>
                      </span>
                      {x.kind === "visit" && <span className="block truncate text-[12px] text-muted-foreground">{[visitPurposeLabel(x.visit?.purpose), x.visit?.out ? `left ${clockIST(x.visit.out)}` : "there now", x.visit?.rating ? `${x.visit.rating} of 5` : null].filter(Boolean).join(" · ")}</span>}
                      <span className={cn("block text-[12px]", bad ? "text-destructive" : "text-muted-foreground")}>{verdict.text}</span>
                      {x.place && <span className="block truncate text-[12px] text-muted-foreground">{x.place}</span>}
                    </span>
                    {url && <img src={url} alt={`Photo, ${proofTitle(x)}`} loading="lazy" onError={(e) => { e.currentTarget.hidden = true; }} className="h-16 w-12 shrink-0 rounded-xl bg-secondary object-cover" />}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {day.route.error ? <p className="mt-4 text-[12px] text-destructive">The route could not load.</p> : p.kind === "driver" ? <p className="mt-4 text-[12px] text-muted-foreground">A driver's route is seen by the transport manager only.</p> : null}
      </div>
      {show && <DayProofsDialog candidateId={p.id} date={date} startAt={show} onClose={() => setShow(null)} />}
    </div>
  );
}
