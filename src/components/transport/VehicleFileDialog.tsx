import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtDate } from "@/lib/vehicle-helpers";
import {
  TRIP_STATUS_LABEL,
  expiryState,
  indiaToday,
  openTransportFile,
  rupees,
  serviceDue,
  tripPurposeLabel,
  type DueState,
  type TripStatus,
  type VehicleOverview,
} from "@/lib/transport";

export type VehicleFileVehicle = {
  id: string;
  vehicle_number: string;
  name: string;
  brand: string;
  make: string;
  type: string;
  year: number | null;
  color: string;
  registration_date: string | null;
  engine_number: string;
  chassis_number: string;
  fuel_type: string;
  owner: string;
  notes: string;
  enabled: boolean;
  service_interval_km: number;
  rc_file_path: string;
};

type ServiceRow = { id: string; service_date: string; odometer_km: number; workshop: string; cost: number; work_done: string; odometer_photo_path: string; invoice_photo_path: string };
type TripRow = { id: string; trip_date: string; start_time: string | null; to_location: string; purpose_kind: string; status: string; driver: { full_name: string } | null };

/** Badge colours for due states: red = ended/overdue, amber = soon, plain otherwise. */
export function dueClass(state: DueState): string {
  return state === "expired"
    ? "border-transparent bg-destructive/15 text-destructive"
    : state === "soon"
      ? "border-transparent bg-warning/15 text-warning"
      : state === "ok" ? "border-transparent bg-secondary text-foreground" : "text-muted-foreground";
}

/** Opens a private transport file; shows a toast when it cannot. */
export function viewFile(path: string | null | undefined, what: string) {
  void openTransportFile(path, what.charAt(0).toUpperCase() + what.slice(1)).catch(() => toast.error(`Could not open the ${what}`));
}

/** Everything about one vehicle: details, papers, what is due, recent services and trips. */
export function VehicleFileDialog({ vehicle, overview, onOpenChange }: {
  vehicle: VehicleFileVehicle | null;
  overview: VehicleOverview | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const id = vehicle?.id ?? "";
  const today = indiaToday();
  const papers = useQuery({
    queryKey: ["transport", "vehicle-file", id],
    enabled: !!id,
    queryFn: async () => {
      const [ins, puc, svc, trips] = await Promise.all([
        supabase.from("vehicle_insurances" as never).select("insurance_company,policy_number,end_date,policy_file_path").eq("vehicle_id", id).order("end_date", { ascending: false }).limit(1),
        supabase.from("vehicle_pucs" as never).select("puc_number,expiry_date,certificate_file_path").eq("vehicle_id", id).order("expiry_date", { ascending: false }).limit(1),
        supabase.from("vehicle_services" as never).select("id,service_date,odometer_km,workshop,cost,work_done,odometer_photo_path,invoice_photo_path").eq("vehicle_id", id).order("service_date", { ascending: false }).limit(10),
        supabase.from("driver_trips" as never).select("id,trip_date,start_time,to_location,purpose_kind,status,driver:candidates!driver_id(full_name)").eq("vehicle_id", id).order("trip_date", { ascending: false }).limit(10),
      ]);
      return {
        insurance: (ins.data as unknown as Array<{ insurance_company: string; policy_number: string; end_date: string | null; policy_file_path: string }> | null)?.[0] ?? null,
        puc: (puc.data as unknown as Array<{ puc_number: string; expiry_date: string | null; certificate_file_path: string }> | null)?.[0] ?? null,
        services: (svc.data as unknown as ServiceRow[] | null) ?? [],
        trips: (trips.data as unknown as TripRow[] | null) ?? [],
      };
    },
  });
  if (!vehicle) return null;
  const ins = expiryState(overview?.insurance_end, today);
  const puc = expiryState(overview?.puc_expiry, today);
  const svc = serviceDue(overview?.latest_km, overview?.next_due_km, overview?.next_due_date, today);
  const details: Array<[string, string]> = [
    ["Name", vehicle.name || "—"],
    ["Type · fuel", [vehicle.type, vehicle.fuel_type].filter(Boolean).join(" · ") || "—"],
    ["Brand / model", [vehicle.brand, vehicle.make].filter(Boolean).join(" ") || "—"],
    ["Year · colour", [vehicle.year, vehicle.color].filter(Boolean).join(" · ") || "—"],
    ["Owner", vehicle.owner || "—"],
    ["Registered on", fmtDate(vehicle.registration_date)],
    ["Engine no.", vehicle.engine_number || "—"],
    ["Chassis no.", vehicle.chassis_number || "—"],
    ["Odometer", overview?.latest_km != null ? `${overview.latest_km.toLocaleString("en-IN")} km · ${fmtDate(overview.latest_km_at)} (${overview.latest_km_source ?? ""})` : "No reading yet"],
    ["Service every", vehicle.service_interval_km ? `${vehicle.service_interval_km.toLocaleString("en-IN")} km` : "—"],
    ["Status", vehicle.enabled ? "In use" : "Removed from use"],
  ];
  const docs: Array<{ label: string; path: string | null | undefined; meta: string }> = [
    { label: "RC copy", path: vehicle.rc_file_path, meta: "" },
    { label: "Insurance policy", path: papers.data?.insurance?.policy_file_path, meta: papers.data?.insurance ? [papers.data.insurance.insurance_company, papers.data.insurance.policy_number].filter(Boolean).join(" · ") : "" },
    { label: "PUC certificate", path: papers.data?.puc?.certificate_file_path, meta: papers.data?.puc?.puc_number ?? "" },
  ];
  const dueText = (s: { state: DueState; days: number | null }, end: string | null | undefined) =>
    s.state === "none" ? "Not recorded" : s.state === "expired" ? `Ended ${fmtDate(end)}` : `Until ${fmtDate(end)} (${s.days} days)`;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{vehicle.vehicle_number}</DialogTitle>
          <DialogDescription>Vehicle file — details, papers, what is due, services and trips.</DialogDescription>
        </DialogHeader>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Due next</h3>
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="outline" className={dueClass(ins.state)}>Insurance: {dueText(ins, overview?.insurance_end)}</Badge>
            <Badge variant="outline" className={dueClass(puc.state)}>PUC: {dueText(puc, overview?.puc_expiry)}</Badge>
            <Badge variant="outline" className={dueClass(svc.state)}>Service: {svc.state === "none" ? "Not recorded" : svc.state === "expired" ? "Overdue" : svc.kmLeft != null ? `Due in ${svc.kmLeft.toLocaleString("en-IN")} km` : `Due in ${svc.daysLeft} days`}</Badge>
          </div>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Papers</h3>
          <ul className="divide-y divide-border rounded-xl bg-muted/40">
            {docs.map((d) => (
              <li key={d.label} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0"><span className="font-medium">{d.label}</span>{d.meta && <span className="block truncate text-xs text-muted-foreground">{d.meta}</span>}</span>
                {d.path ? (
                  <Button size="sm" variant="outline" onClick={() => viewFile(d.path, d.label.toLowerCase())}><FileText className="mr-1.5 h-4 w-4" />View</Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Not uploaded</span>
                )}
              </li>
            ))}
          </ul>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Details</h3>
          <dl className="grid grid-cols-[minmax(110px,1fr)_minmax(0,2fr)] gap-x-3 gap-y-1.5 text-sm">
            {details.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>)}
          </dl>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Last services</h3>
          {papers.data?.services.length ? (
            <ul className="divide-y divide-border text-sm">
              {papers.data.services.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{fmtDate(s.service_date)} · {s.odometer_km.toLocaleString("en-IN")} km · {s.workshop || "Workshop not named"} · {rupees(s.cost)}{s.work_done ? ` · ${s.work_done}` : ""}</span>
                  <span className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => viewFile(s.odometer_photo_path, "odometer photo")}>Odometer photo</Button>
                    {s.invoice_photo_path && <Button size="sm" variant="ghost" onClick={() => viewFile(s.invoice_photo_path, "invoice")}>Invoice</Button>}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{papers.isLoading ? "Loading…" : "No service recorded yet."}</p>}
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Last trips</h3>
          {papers.data?.trips.length ? (
            <ul className="divide-y divide-border text-sm">
              {papers.data.trips.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{fmtDate(t.trip_date)}{t.start_time ? ` ${t.start_time.slice(0, 5)}` : ""} · {t.driver?.full_name ?? "Driver"} · {tripPurposeLabel(t.purpose_kind)} → {t.to_location || "—"}</span>
                  <Badge variant="outline">{TRIP_STATUS_LABEL[t.status as TripStatus] ?? t.status}</Badge>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{papers.isLoading ? "Loading…" : "No trips yet."}</p>}
        </section>
      </DialogContent>
    </Dialog>
  );
}
