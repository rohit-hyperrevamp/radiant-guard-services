import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, Loader2, MapPin, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VisitRouteMap } from "@/components/radar/VisitRouteMap";
import { CANCEL_REASONS, VisitReason } from "@/components/radar/VisitReason";
import { formatDistance } from "@/lib/self-attendance";

type Pt = { lat: number; lng: number };

/** On the way to a client: the map fills the phone, the actions sit at the bottom. */
export function VisitTravelScreen({ siteName, detail, note, start, pos, to, atSite, distance, mapsUrl, canArrive, arriving, changing, urgent, hint, onArrive, onChange, onClose }: {
  siteName: string; detail: string; note: string | null; start: Pt | null; pos: Pt | null; to: Pt | null; atSite: boolean; distance: number | null;
  mapsUrl: string; canArrive: boolean; arriving: boolean; changing: boolean; urgent: boolean; hint: string | null;
  onArrive: () => void; onChange: (reason: string, another: boolean) => void; onClose: () => void;
}) {
  const [road, setRoad] = useState<number | null>(null);
  const [leave, setLeave] = useState<"cancel" | "change" | null>(null);
  // The phone's Back (sent as Escape) closes the question first, then makes the map small.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; if (leave) setLeave(null); else onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [leave, onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div role="dialog" data-state="open" aria-modal="true" aria-label={`Going to ${siteName}`} data-visit-travel className="fixed inset-0 z-[80] flex flex-col bg-card p-0! text-foreground">
      <div className="flex shrink-0 items-center bg-card px-2" style={{ paddingTop: "var(--safe-top)" }}>
        <Button type="button" variant="ghost" aria-label="Back, make the map small" onClick={onClose} className="h-12 rounded-full px-3 text-base">
          <ChevronLeft className="mr-1 h-5 w-5" /> Back
        </Button>
      </div>
      <div className="relative min-h-0 flex-1">
        <VisitRouteMap from={pos} to={to} start={start} siteName={siteName} onRoute={setRoad} className="h-full rounded-none sm:h-full" />
      </div>
      <div className="max-h-[70dvh] space-y-3 overflow-y-auto rounded-t-3xl bg-card px-4 pt-4 shadow-[0_-8px_24px_rgb(0_0_0/0.12)]" style={{ paddingBottom: "calc(var(--safe-bottom) + 1rem)" }}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {urgent && <span className="mb-1 inline-block rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-semibold text-white">You were asked to go here</span>}
            <h2 className="break-words text-lg font-semibold leading-tight">{siteName}</h2>
            <p className="mt-0.5 break-words text-sm text-muted-foreground">{detail}</p>
            {note && <p className="mt-1 line-clamp-2 break-words text-sm">“{note}”</p>}
          </div>
          <span className={atSite ? "shrink-0 rounded-full bg-emerald-600 px-3 py-1 text-sm font-semibold text-white" : "shrink-0 rounded-full bg-secondary px-3 py-1 text-sm font-semibold tabular-nums"}>
            {atSite ? "Reached" : road != null ? formatDistance(road) : distance != null ? formatDistance(distance) : "…"}
          </span>
        </div>
        {leave ? (
          <VisitReason choices={CANCEL_REASONS} required={urgent} busy={changing} back="Keep going" submit={leave === "change" ? "Change client" : "Cancel visit"}
            onBack={() => setLeave(null)} onSubmit={(why) => onChange(why, leave === "change")} />
        ) : (
          <>
            <div className="grid gap-2">
              <a href={mapsUrl} target="_blank" rel="noopener noreferrer"
                className={atSite ? "hidden" : "inline-flex h-14 items-center justify-center gap-2 rounded-full bg-accent px-5 text-base font-semibold text-white"}>
                <Navigation className="h-5 w-5" /> Start in Google Maps
              </a>
              <Button type="button" size="lg" data-no-confirm="true" variant={atSite ? "default" : "outline"} className="h-14 rounded-full text-base" disabled={!canArrive || arriving} onClick={onArrive}>
                {arriving ? <Loader2 className="mr-1.5 h-5 w-5 animate-spin" /> : <MapPin className="mr-1.5 h-5 w-5" />} I have reached the client
              </Button>
            </div>
            {hint && <p className="text-center text-xs text-muted-foreground">{hint}</p>}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="ghost" className="h-11 rounded-full" disabled={changing} onClick={() => (urgent ? setLeave("change") : onChange("", true))}>Change client</Button>
              <Button type="button" variant="ghost" data-no-confirm="true" className="h-11 rounded-full text-destructive" disabled={changing} onClick={() => setLeave("cancel")}>Cancel visit</Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
