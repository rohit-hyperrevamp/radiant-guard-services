import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Car, Download, ImageIcon, Loader2, MapIcon, MapPin, Navigation, Receipt } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { errorText } from "@/lib/form-copy";
import { openTransportFile, rupees, TRIP_STATUS_LABEL, tripPurposeLabel, type TripStatus } from "@/lib/transport";
import { travelVehicleLabel, type TravelVehicleType } from "@/lib/travel-distance";
import {
  buildHistoryDays, historyTotals, mapsLink, tripKm,
  type HistoryDay, type HistoryExpense, type HistoryTravel, type HistoryTrip, type HistoryVisit,
} from "@/lib/spend-history";
import { downloadTransportHistoryPdf, type HistoryPdfPerson } from "@/lib/transport-history-pdf";

export type HistoryPerson = { id: string; name: string; code: string | null; kind: string };

type Activity = { trips: HistoryTrip[]; travel: HistoryTravel[]; visits: HistoryVisit[] };

const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const clock = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "";
const kmText = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km`;

/**
 * Trips booked for them, their own field travel and client visits, for several people at once.
 * Each source is read under the viewer's own access; one that is not allowed simply comes back empty.
 */
export async function fetchPeopleActivity(ids: string[], from: string, to: string, vehicleName: (id: string) => string): Promise<Map<string, Activity>> {
  const out = new Map<string, Activity>();
  for (const id of ids) out.set(id, { trips: [], travel: [], visits: [] });
  if (!ids.length) return out;
  const [tripsR, travelR, visitsR] = await Promise.all([
    supabase.from("driver_trips" as never)
      .select("id,driver_id,vehicle_id,trip_date,start_time,end_time,from_location,to_location,purpose_kind,purpose,status,start_km,end_km,decline_reason,customer:customers!customer_id(name),unit:units!unit_id(name)")
      .in("driver_id", ids).gte("trip_date", from).lte("trip_date", to).limit(2000),
    supabase.from("fo_travel_trips" as never)
      .select("id,candidate_id,travel_date,vehicle_type,kind,started_at,ended_at,tracked_km,manual_km,note,proof_path")
      .in("candidate_id", ids).gte("travel_date", from).lte("travel_date", to).limit(2000),
    supabase.from("field_visits" as never)
      .select("id,candidate_id,unit_id,visit_date,check_in_at,check_out_at,purpose,outcome,client_name")
      .in("candidate_id", ids).gte("visit_date", from).lte("visit_date", to).limit(2000),
  ]);
  type TripRow = { id: string; driver_id: string; vehicle_id: string | null; trip_date: string; start_time: string | null; end_time: string | null; from_location: string | null; to_location: string | null; purpose_kind: string | null; purpose: string | null; status: string; start_km: number | null; end_km: number | null; decline_reason: string | null; customer: { name: string } | null; unit: { name: string } | null };
  for (const t of ((tripsR.data ?? []) as unknown as TripRow[])) {
    out.get(t.driver_id)?.trips.push({
      id: t.id, trip_date: t.trip_date, start_time: t.start_time, end_time: t.end_time,
      from: t.from_location ?? "", to: t.to_location ?? "",
      purpose: [tripPurposeLabel(t.purpose_kind), t.customer?.name, t.unit?.name, t.purpose].filter(Boolean).join(" · "),
      vehicle: t.vehicle_id ? vehicleName(t.vehicle_id) : "No vehicle",
      status: TRIP_STATUS_LABEL[t.status as TripStatus] ?? t.status,
      km: tripKm(t.start_km, t.end_km), decline_reason: t.decline_reason ?? "",
    });
  }
  type TravelRow = { id: string; candidate_id: string; travel_date: string; vehicle_type: string; kind: "tracked" | "manual"; started_at: string; ended_at: string | null; tracked_km: number | string | null; manual_km: number | string | null; note: string | null; proof_path: string | null };
  for (const t of ((travelR.data ?? []) as unknown as TravelRow[])) {
    out.get(t.candidate_id)?.travel.push({
      id: t.id, travel_date: t.travel_date, started_at: t.started_at, ended_at: t.ended_at,
      vehicle_type: travelVehicleLabel(t.vehicle_type as TravelVehicleType), kind: t.kind,
      km: Number(t.kind === "manual" ? t.manual_km : t.tracked_km) || 0, note: t.note ?? "", proof_path: t.proof_path ?? "",
    });
  }
  type VisitRow = { id: string; candidate_id: string; unit_id: string | null; visit_date: string; check_in_at: string | null; check_out_at: string | null; purpose: string | null; outcome: string | null; client_name: string | null };
  const visits = (visitsR.data ?? []) as unknown as VisitRow[];
  const unitIds = [...new Set(visits.map((v) => v.unit_id).filter(Boolean))] as string[];
  const unitNames = new Map<string, string>();
  if (unitIds.length) {
    const { data } = await supabase.from("units" as never).select("id,name").in("id", unitIds);
    for (const u of ((data ?? []) as unknown as { id: string; name: string }[])) unitNames.set(u.id, u.name);
  }
  for (const v of visits) {
    out.get(v.candidate_id)?.visits.push({
      id: v.id, visit_date: v.visit_date, check_in_at: v.check_in_at, check_out_at: v.check_out_at,
      place: (v.unit_id && unitNames.get(v.unit_id)) || "Client site",
      purpose: v.purpose ?? "", outcome: [v.outcome, v.client_name ? `Met ${v.client_name}` : ""].filter(Boolean).join(" · "),
    });
  }
  return out;
}

/** Download the history (one person or everyone shown) as a branded PDF with proof photos. */
export async function downloadHistoryPdf(opts: {
  people: HistoryPerson[];
  expensesOf: (personId: string) => HistoryExpense[];
  range: { from: string; to: string; label: string };
  vehicleName: (id: string) => string;
  title: string;
  fileName: string;
}) {
  const toastId = toast.loading("Preparing the PDF…");
  try {
    const realIds = opts.people.map((p) => p.id).filter((id) => id !== "office");
    const activity = await fetchPeopleActivity(realIds, opts.range.from, opts.range.to, opts.vehicleName);
    const people: HistoryPdfPerson[] = opts.people.map((p) => {
      const a = activity.get(p.id) ?? { trips: [], travel: [], visits: [] };
      return { name: p.name, code: p.code, kind: p.kind, days: buildHistoryDays({ expenses: opts.expensesOf(p.id), ...a }) };
    });
    await downloadTransportHistoryPdf({
      title: opts.title, periodLabel: opts.range.label, from: opts.range.from, to: opts.range.to,
      people, includeProofs: true, fileName: opts.fileName,
      onProgress: (msg) => toast.loading(msg, { id: toastId }),
    });
    toast.success("PDF downloaded", { id: toastId });
  } catch (e) {
    toast.error(errorText(e, "Could not make the PDF"), { id: toastId });
  }
}

const STATUS_TONE: Record<HistoryExpense["status"], string> = {
  submitted: "bg-warning/15 text-warning",
  approved: "bg-accent/15 text-accent",
  rejected: "bg-destructive/15 text-destructive",
  reimbursed: "bg-success/15 text-success",
};

/** One person's day-by-day history: what they spent (with proofs), where they went and what was owed. */
export function PersonHistoryDialog({ person, expenses, range, vehicleName, onViewRoute, onClose }: {
  person: HistoryPerson | null;
  expenses: HistoryExpense[];
  range: { from: string; to: string; label: string };
  vehicleName: (id: string) => string;
  onViewRoute: (expenseId: string) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const realPerson = person && person.id !== "office" ? person : null;
  const activityQ = useQuery({
    queryKey: ["transport", "person-history", realPerson?.id ?? "", range.from, range.to],
    enabled: !!realPerson,
    queryFn: async () => (await fetchPeopleActivity([realPerson!.id], range.from, range.to, vehicleName)).get(realPerson!.id)!,
  });
  const days: HistoryDay[] = useMemo(
    () => buildHistoryDays({ expenses, ...(activityQ.data ?? { trips: [], travel: [], visits: [] }) }),
    [expenses, activityQ.data],
  );
  const totals = useMemo(() => historyTotals(days), [days]);

  const pdf = async () => {
    if (!person) return;
    setBusy(true);
    await downloadHistoryPdf({
      people: [person], expensesOf: () => expenses, range, vehicleName,
      title: `${person.name}${person.code ? ` (${person.code})` : ""}`,
      fileName: `Transport-history-${person.name.replace(/[^A-Za-z0-9]+/g, "-")}-${range.from}-to-${range.to}.pdf`,
    });
    setBusy(false);
  };

  return (
    <Dialog open={!!person} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="flex max-h-[92dvh] max-w-4xl flex-col gap-0 p-0 sm:max-w-4xl">
        <DialogHeader className="border-b border-border px-5 pb-3 pt-5">
          <div className="flex flex-wrap items-start justify-between gap-3 pr-8">
            <div className="min-w-0">
              <DialogTitle className="truncate">{person?.name ?? ""}</DialogTitle>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {[person?.code, person?.kind, `${range.label} · ${fmtDay(range.from)} – ${fmtDay(range.to)}`].filter(Boolean).join(" · ")}
              </p>
            </div>
            <Button size="sm" className="rounded-full" onClick={() => void pdf()} disabled={busy}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}Download PDF
            </Button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {([
              ["Total spend", rupees(totals.spend)],
              ["To review", rupees(totals.waiting)],
              ["Owed to them", rupees(totals.owed)],
              ["Paid back", rupees(totals.paidBack)],
              ["Distance", kmText(totals.km)],
            ] as const).map(([label, value], i) => (
              <div key={label} className={cn("rounded-2xl p-3", i === 0 ? "bg-foreground text-background" : "bg-muted/60")}>
                <div className={cn("text-[11px]", i === 0 ? "opacity-70" : "text-muted-foreground")}>{label}</div>
                <div className="whitespace-nowrap text-base font-medium tabular-nums">{value}</div>
              </div>
            ))}
          </div>
          {totals.byType.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5 text-[12px]">
              {totals.byType.map((g) => (
                <span key={g.label} className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">{g.label} · <span className="text-foreground tabular-nums">{rupees(g.amount)}</span> ({g.count})</span>
              ))}
              <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">{totals.tripCount} trips · {totals.visitCount} client visits</span>
            </div>
          )}
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {activityQ.isLoading && <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading trips and travel…</p>}
          {!activityQ.isLoading && days.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Nothing recorded in this period.</p>}
          <ol className="space-y-4">
            {days.map((d) => (
              <li key={d.date} className="rounded-2xl border border-border">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
                  <span className="flex items-center gap-2 text-sm font-medium"><CalendarDays className="h-4 w-4 text-muted-foreground" />{fmtDay(d.date)}</span>
                  <span className="text-[13px] tabular-nums text-muted-foreground">Spend <span className="font-medium text-foreground">{rupees(d.spend)}</span>{d.km ? ` · ${kmText(d.km)}` : ""}</span>
                </div>
                <ul className="divide-y divide-border">
                  {d.expenses.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-start gap-3 px-4 py-3 text-sm">
                      <Receipt className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{e.label} · {e.vehicle}<span className="ml-2 text-[12px] font-normal text-muted-foreground">{e.entry_time?.slice(0, 5)}</span></div>
                        {e.detail && <div className="text-[13px] text-muted-foreground">{e.detail}</div>}
                        {(e.where || e.geo) && (
                          <div className="mt-0.5 flex items-center gap-1 text-[12px] text-muted-foreground">
                            <MapPin className="h-3.5 w-3.5" />{e.where || "Location saved"}
                            {e.geo && <a className="ml-1 text-accent underline-offset-2 hover:underline" href={mapsLink(e.geo.lat, e.geo.lng)} target="_blank" rel="noreferrer">Map</a>}
                          </div>
                        )}
                        {e.reject_reason && <div className="mt-0.5 text-[12px] text-destructive">Rejected: {e.reject_reason}</div>}
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {e.claim_id && <Button size="sm" variant="outline" className="h-7 rounded-full px-2.5 text-[12px]" onClick={() => onViewRoute(e.id)}><MapIcon className="mr-1 h-3.5 w-3.5" />View route</Button>}
                          {e.proofs.map((p) => (
                            <Button key={p.label} size="sm" variant="outline" className="h-7 rounded-full px-2.5 text-[12px]"
                              onClick={() => void openTransportFile(p.value, p.label).catch(() => toast.error(`${p.label} photo could not be opened`))}>
                              <ImageIcon className="mr-1 h-3.5 w-3.5" />{p.label}
                            </Button>
                          ))}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-medium tabular-nums">{e.amount_known ? rupees(e.amount) : "Rate not set"}</div>
                        <div className="text-[12px] text-muted-foreground">{e.payment}</div>
                        <Badge variant="secondary" className={cn("mt-1 font-normal", STATUS_TONE[e.status])}>{e.status_label}</Badge>
                      </div>
                    </li>
                  ))}
                  {d.trips.map((t) => (
                    <li key={t.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                      <Car className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">Trip · {t.vehicle}<span className="ml-2 text-[12px] font-normal text-muted-foreground">{[t.start_time?.slice(0, 5), t.end_time?.slice(0, 5)].filter(Boolean).join(" – ")}</span></div>
                        <div className="text-[13px]">{t.from || "—"} → {t.to || "—"}</div>
                        <div className="text-[12px] text-muted-foreground">{t.purpose}</div>
                        {t.decline_reason && <div className="text-[12px] text-destructive">Declined: {t.decline_reason}</div>}
                      </div>
                      <div className="text-right text-[13px]">
                        <div className="tabular-nums">{t.km != null ? kmText(t.km) : "—"}</div>
                        <div className="text-[12px] text-muted-foreground">{t.status}</div>
                      </div>
                    </li>
                  ))}
                  {d.travel.map((t) => (
                    <li key={t.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                      <Navigation className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">Own travel · {t.vehicle_type}<span className="ml-2 text-[12px] font-normal text-muted-foreground">{[clock(t.started_at), clock(t.ended_at)].filter(Boolean).join(" – ")}</span></div>
                        <div className="text-[12px] text-muted-foreground">{t.kind === "tracked" ? "GPS tracked" : "Entered by hand"}{t.note ? ` · ${t.note}` : ""}</div>
                        {t.proof_path && (
                          <Button size="sm" variant="outline" className="mt-1.5 h-7 rounded-full px-2.5 text-[12px]" onClick={() => void openTransportFile(t.proof_path, "Odometer").catch(() => toast.error("Photo could not be opened"))}>
                            <ImageIcon className="mr-1 h-3.5 w-3.5" />Odometer
                          </Button>
                        )}
                      </div>
                      <div className="text-right text-[13px] tabular-nums">{kmText(t.km)}</div>
                    </li>
                  ))}
                  {d.visits.map((v) => (
                    <li key={v.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">Client visit · {v.place}<span className="ml-2 text-[12px] font-normal text-muted-foreground">{[clock(v.check_in_at), clock(v.check_out_at)].filter(Boolean).join(" – ")}</span></div>
                        {(v.purpose || v.outcome) && <div className="text-[12px] text-muted-foreground">{[v.purpose, v.outcome].filter(Boolean).join(" · ")}</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      </DialogContent>
    </Dialog>
  );
}
