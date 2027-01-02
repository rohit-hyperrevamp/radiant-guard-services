import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { format } from "date-fns";
import {
  Camera,
  Car,
  CheckCircle2,
  Clock3,
  CreditCard,
  Fuel,
  MapPin,
  Phone,
  Receipt,
  Route,
  UserRound,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/lib/use-me";
import { MarkAttendanceCard } from "@/components/MarkAttendanceCard";
import { DriverRide, rideNow } from "@/components/DriverRide";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { DutyPreviewContext } from "@/lib/duty-language";
import { useDriverWords } from "@/lib/driver-words";
import { capturePhoto } from "@/lib/native-camera";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  EXPENSE_STATUS_LABEL,
  LOW_FASTAG_BALANCE,
  OTHER_EXPENSE_TYPES,
  PAYMENT_MODES,
  TRANSPORT,
  dataUrlToBlob,
  fetchMyManagers,
  fetchMyVehicles,
  indiaToday,
  logFastagToll,
  nextTripAction,
  openTransportFile,
  requestFastagRecharge,
  rupees,
  submitExpense,
  tripAction,
  tripPurposeLabel,
  rideSteps,
  tripStage,
  tripRoute,
  uploadOwnProofOnce,
  type DriverVehicle,
  type ExpenseStatus,
} from "@/lib/transport";
import { plainDbError } from "@/lib/form-copy";

type Panel = "fuel" | "fastag" | "other" | "trips" | null;

type Trip = {
  id: string;
  trip_date: string;
  from_location: string;
  to_location: string;
  purpose: string;
  purpose_kind: string | null;
  passengers: string | null;
  start_time: string | null;
  end_time: string | null;
  status: string;
  vehicle_id: string | null;
  decline_reason: string | null;
  trip_kind: string | null;
  started_at: string | null;
  reached_at: string | null;
  waiting_at: string | null;
  return_at: string | null;
  completed_at: string | null;
  start_km: number | null;
  end_km: number | null;
  route_km: number | null;
};

type MyExpense = {
  id: string;
  entry_date: string;
  expense_type: string;
  amount: number | null;
  vehicle_id: string | null;
  status: string;
  reject_reason: string | null;
  reimbursed_on: string | null;
  reimbursed_mode: string | null;
  receipt_photo_url: string | null;
  payment_mode: string | null;
};

type RechargeRequest = {
  id: string;
  vehicle_id: string;
  status: string;
  recharged_amount: number | null;
  recharged_reference: string | null;
  created_at: string;
};

type Toll = { id: string; vehicle_id: string; amount: number; happened_at: string; toll_plaza: string | null };

const errText = (e: unknown, fallback: string) => {
  // Database errors are plain objects, not Error — read their message too.
  const raw = e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message ?? "") : "";
  return raw ? plainDbError(raw) : fallback;
};

const shiftDate = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const timeLabel = (t: string | null) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  if (!Number.isFinite(h)) return "";
  const ampm = h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${String(m ?? 0).padStart(2, "0")} ${ampm}`;
};

const nowLocalInput = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

function getGps(): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 },
    );
  });
}

/** Big "Take photo" button: rear camera first, file picker as fallback; shows a thumbnail. */
function PhotoButton({
  label,
  value,
  onChange,
  accept = "image/*",
}: {
  label: string;
  value: Blob | null;
  onChange: (b: Blob | null) => void;
  accept?: string;
}) {
  const { w } = useDriverWords();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!value || !value.type.startsWith("image/")) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(value);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  const take = async () => {
    try {
      const data = await capturePhoto({ title: label });
      if (data) onChange(dataUrlToBlob(data));
      else fileRef.current?.click();
    } catch {
      fileRef.current?.click();
    }
  };

  return (
    <div className="min-w-0">
      <input
        ref={fileRef}
        type="file"
        accept={accept}
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onChange(f);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => void take()}
        className={cn(
          "flex min-h-[96px] w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl border-2 border-dashed p-2 text-sm font-medium",
          value ? "border-emerald-500/60 bg-emerald-500/10 text-foreground" : "border-border bg-muted/40 text-muted-foreground",
        )}
      >
        {preview ? (
          <img src={preview} alt={label} className="max-h-24 w-auto rounded-lg object-contain" />
        ) : value ? (
          <CheckCircle2 className="h-6 w-6 text-emerald-600" />
        ) : (
          <Camera className="h-6 w-6" />
        )}
        <span>{value ? `${w(label)} ✓ (${w("tap to retake")})` : `${w("Take photo")}: ${w(label)}`}</span>
      </button>
    </div>
  );
}

function ChoiceRow<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | "";
  onChange: (v: T) => void;
}) {
  const { w } = useDriverWords();
  return (
    <div className="grid grid-cols-3 gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "min-h-[48px] rounded-xl border px-2 text-sm font-medium",
            value === o.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-muted/40 text-foreground",
          )}
        >
          {w(o.label)}
        </button>
      ))}
    </div>
  );
}

function VehicleSelect({
  vehicles,
  value,
  onChange,
}: {
  vehicles: DriverVehicle[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div>
      <Label className="text-sm">Vehicle</Label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 h-12 w-full rounded-xl border border-input bg-background px-3 text-base"
      >
        <option value="">Choose vehicle</option>
        {vehicles.map((v) => (
          <option key={v.id} value={v.id}>
            {v.vehicle_number}
            {v.name ? ` · ${v.name}` : ""}
            {v.is_mine ? " (my vehicle)" : v.on_my_trip ? " (my trip)" : ""}
          </option>
        ))}
      </select>
      {vehicles.length === 0 && (
        <p className="mt-1 text-xs text-muted-foreground">
          No car yet. Your transport manager gives you the car.
        </p>
      )}
    </div>
  );
}

function Section({ title, icon, children, id }: { title: string; icon: React.ReactNode; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
      <header className="mb-3 flex items-center gap-2">
        <span className="text-primary">{icon}</span>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      </header>
      {children}
    </section>
  );
}

const RECHARGE_WORDS: Record<string, string> = {
  requested: "Sent to manager",
  acknowledged: "Manager has seen it",
  cancelled: "Not needed",
};

/** Drivers read this page in English or Hindi, like guards read their duty page. */
export function DriverHome() {
  return <DutyPreviewContext.Provider value><DriverHomeScreen /></DutyPreviewContext.Provider>;
}

function DriverHomeScreen() {
  const { w } = useDriverWords();
  const [fuelCar, setFuelCar] = useState<string | null>(null);
  const me = useMe();
  const qc = useQueryClient();
  const location = useLocation();
  const search = (location.search ?? {}) as Record<string, unknown>;
  const today = indiaToday();

  const [panel, setPanel] = useState<Panel>(null);
  const [highlightTrip, setHighlightTrip] = useState<string | null>(null);
  const [askTrip, setAskTrip] = useState<{ trip: Trip; kind: "decline" | "start" | "complete" } | null>(null);
  const expensesRef = useRef<HTMLDivElement>(null);

  const vehiclesQ = useQuery({ queryKey: ["driver-vehicles", me.id], enabled: !!me.id, queryFn: fetchMyVehicles });
  const managersQ = useQuery({ queryKey: ["driver-managers", me.id], enabled: !!me.id, queryFn: fetchMyManagers });
  const vehicles = vehiclesQ.data ?? [];
  const vehicleById = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const vehicleName = (id: string | null) => (id ? vehicleById.get(id)?.vehicle_number ?? "Vehicle" : "");

  const tripsQ = useQuery({
    queryKey: ["driver-trips", me.id],
    enabled: !!me.id,
    refetchInterval: 30_000,
    queryFn: async (): Promise<Trip[]> => {
      const { data, error } = await supabase
        .from("driver_trips" as never)
        .select("id,trip_date,from_location,to_location,purpose,purpose_kind,passengers,start_time,end_time,status,vehicle_id,decline_reason,trip_kind,started_at,reached_at,waiting_at,return_at,completed_at,start_km,end_km,route_km")
        .eq("driver_id", me.id!)
        // A ride still open stays listed until it is completed, however old it is.
        .or(`trip_date.gte.${shiftDate(today, -2)},status.in.(accepted,started)`)
        .order("trip_date", { ascending: true })
        .order("start_time", { ascending: true, nullsFirst: false })
        .limit(40);
      if (error) throw error;
      return (data as unknown as Trip[]) ?? [];
    },
  });

  const expensesQ = useQuery({
    queryKey: ["driver-expenses", me.id],
    enabled: !!me.id,
    queryFn: async (): Promise<MyExpense[]> => {
      const { data, error } = await supabase
        .from("vehicle_fuel_entries" as never)
        .select("id,entry_date,expense_type,amount,vehicle_id,status,reject_reason,reimbursed_on,reimbursed_mode,receipt_photo_url,payment_mode")
        .eq("submitted_by", me.id!)
        .order("entry_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data as unknown as MyExpense[]) ?? [];
    },
  });

  const rechargesQ = useQuery({
    queryKey: ["driver-fastag-requests", me.id],
    enabled: !!me.id,
    queryFn: async (): Promise<RechargeRequest[]> => {
      const { data, error } = await supabase
        .from("fastag_recharge_requests" as never)
        .select("id,vehicle_id,status,recharged_amount,recharged_reference,created_at")
        .eq("requested_by", me.id!)
        .order("created_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      return (data as unknown as RechargeRequest[]) ?? [];
    },
  });

  const tollsQ = useQuery({
    queryKey: ["driver-fastag-tolls", me.id],
    enabled: !!me.id,
    queryFn: async (): Promise<Toll[]> => {
      const { data, error } = await supabase
        .from("fastag_transactions" as never)
        .select("id,vehicle_id,amount,happened_at,toll_plaza")
        .eq("submitted_by", me.id!)
        .eq("kind", "toll")
        .order("happened_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      return (data as unknown as Toll[]) ?? [];
    },
  });

  const trips = tripsQ.data ?? [];
  const visibleTrips = useMemo(
    () => trips.filter((t) => t.trip_date >= today || ["pending", "accepted", "started"].includes(t.status) || t.trip_date >= shiftDate(today, -2)),
    [trips, today],
  );
  const waiting = trips.filter((t) => t.status === "pending").length;
  // The car of the job going on, else of the last job today: the driver never has to choose it.
  const rideCar = (rideNow(trips, today) ?? [...trips].reverse().find((t) => t.status === "completed" && t.trip_date === today))?.vehicle_id ?? null;
  const activeTripFor = (vehicleId: string) =>
    trips.find((t) => t.vehicle_id === vehicleId && t.trip_date === today && (t.status === "started" || t.status === "accepted"))?.id ?? null;

  // Deep links from notifications.
  const deepTrip = typeof search.trip === "string" ? search.trip : null;
  const deepDriver = typeof search.driver === "string" ? search.driver : null;
  useEffect(() => {
    if (deepTrip) {
      setHighlightTrip(deepTrip);
      setPanel("trips");
    } else if (deepDriver === "fastag") {
      setPanel("fastag");
    } else if (deepDriver === "expenses") {
      setTimeout(() => expensesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
    }
  }, [deepTrip, deepDriver]);

  const refreshTrips = () => {
    void qc.invalidateQueries({ queryKey: ["driver-trips", me.id] });
    void qc.invalidateQueries({ queryKey: ["driver-vehicles", me.id] });
  };
  const refreshExpenses = () => {
    void qc.invalidateQueries({ queryKey: ["driver-expenses", me.id] });
  };

  const expenses = expensesQ.data ?? [];
  // Totals count every open entry, not only the recent ones listed.
  const openMoneyQ = useQuery({
    queryKey: ["driver-expenses", me.id, "open"],
    enabled: !!me.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vehicle_fuel_entries" as never)
        .select("amount,status,payment_mode")
        .eq("submitted_by", me.id!)
        .in("status", ["submitted", "approved"]);
      if (error) throw error;
      return (data as unknown as Pick<MyExpense, "amount" | "status" | "payment_mode">[]) ?? [];
    },
  });
  const openMoney = openMoneyQ.data ?? expenses;
  const moneyKnown = !!openMoneyQ.data;
  const waitingTotal = openMoney.filter((e) => e.status === "submitted").reduce((s, e) => s + Number(e.amount ?? 0), 0);
  const owedTotal = openMoney
    .filter((e) => e.status === "approved" && (e.payment_mode === "Cash" || e.payment_mode === "UPI"))
    .reduce((s, e) => s + Number(e.amount ?? 0), 0);

  const manager = managersQ.data?.[0];

  const tiles: Array<{ key: Exclude<Panel, null>; label: string; icon: React.ReactNode; badge?: number }> = [
    { key: "fuel", label: "Fuel fill-up", icon: <Fuel className="h-7 w-7" /> },
    { key: "fastag", label: TRANSPORT.fastag, icon: <CreditCard className="h-7 w-7" /> },
    { key: "other", label: "Other expense", icon: <Receipt className="h-7 w-7" /> },
    { key: "trips", label: "My trips", icon: <Route className="h-7 w-7" />, badge: waiting },
  ];

  return (
    <div className="mx-auto w-full max-w-xl space-y-4 pb-8">
      <header className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Car className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold">{me.fullName || "Driver"}</p>
            <p className="text-sm text-muted-foreground">{w("Driver")}</p>
          </div>
          <span className="ml-auto shrink-0"><DutyLanguageSwitch /></span>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-sm">
          <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
            <UserRound className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {w("Manager")}: <span className="font-medium text-foreground">{manager?.full_name ?? w("not set")}</span>
            </span>
          </span>
          {manager?.mobile ? (
            <a href={`tel:${manager.mobile}`} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">
              <Phone className="h-4 w-4" /> {w("Call")}
            </a>
          ) : null}
        </div>
      </header>

      {/* The car the manager gave leads, then the duty card, then everything else. */}
      {me.id && !tripsQ.isLoading && (
        <DriverRide
          driverId={me.id}
          trips={trips}
          today={today}
          carName={vehicleName}
          onChanged={refreshTrips}
          onAsk={(trip, kind) => {
            setAskTrip({ trip: trip as Trip, kind });
            setPanel("trips");
          }}
          onFuel={(car) => { setFuelCar(car); setPanel("fuel"); }}
        />
      )}
      <MarkAttendanceCard candidateId={me.id} compact />

      <div className="grid grid-cols-2 gap-3">
        {tiles.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => { setFuelCar(null); setPanel(t.key); }}
            className="relative flex min-h-[104px] flex-col items-center justify-center gap-2 rounded-2xl border border-border/60 bg-card p-3 text-center text-base font-semibold shadow-sm active:scale-[0.98]"
          >
            <span className="text-primary">{t.icon}</span>
            {w(t.label)}
            {t.badge ? (
              <span className="absolute right-3 top-3 inline-flex min-w-6 items-center justify-center rounded-full bg-destructive px-2 py-0.5 text-xs font-bold text-destructive-foreground">
                {t.badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      <div ref={expensesRef} className="scroll-mt-20">
        <Section title={w("My expenses")} icon={<Wallet className="h-5 w-5" />}>
          <p className="mb-3 text-sm text-muted-foreground">
            {w("Waiting for review")}: <span className="font-semibold text-foreground">{moneyKnown ? rupees(waitingTotal) : "—"}</span> · {w("To be paid back")}:{" "}
            <span className="font-semibold text-foreground">{moneyKnown ? rupees(owedTotal) : "—"}</span>
          </p>
          {expensesQ.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : expensesQ.error ? (
            <p className="text-sm text-destructive">Your expenses could not load.</p>
          ) : expenses.length === 0 ? (
            <p className="text-sm text-muted-foreground">{w("No expenses yet.")}</p>
          ) : (
            <ul className="divide-y divide-border/50">
              {expenses.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    className="flex w-full items-start justify-between gap-3 py-3 text-left"
                    onClick={() => {
                      if (!e.receipt_photo_url) return;
                      openTransportFile(e.receipt_photo_url).catch(() => toast.error("The photo could not open."));
                    }}
                  >
                    <div className="min-w-0">
                      <p className="font-medium capitalize">
                        {e.expense_type} · {vehicleName(e.vehicle_id)}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {format(new Date(`${e.entry_date}T00:00:00`), "dd MMM")} ·{" "}
                        {EXPENSE_STATUS_LABEL[e.status as ExpenseStatus] ?? e.status}
                      </p>
                      {e.status === "rejected" && e.reject_reason ? (
                        <p className="text-sm text-destructive">{e.reject_reason}</p>
                      ) : null}
                      {e.status === "reimbursed" && e.reimbursed_on ? (
                        <p className="text-sm text-emerald-600">
                          Paid back on {format(new Date(`${e.reimbursed_on}T00:00:00`), "dd MMM")}
                          {e.reimbursed_mode ? ` by ${e.reimbursed_mode}` : ""}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-base font-semibold">{rupees(e.amount)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <FuelDialog
        open={panel === "fuel"}
        onClose={() => setPanel(null)}
        vehicles={vehicles}
        car={fuelCar ?? rideCar}
        activeTripFor={activeTripFor}
        onSaved={refreshExpenses}
      />
      <OtherExpenseDialog
        open={panel === "other"}
        onClose={() => setPanel(null)}
        vehicles={vehicles}
        activeTripFor={activeTripFor}
        onSaved={refreshExpenses}
      />
      <FastagDialog
        open={panel === "fastag"}
        onClose={() => setPanel(null)}
        vehicles={vehicles}
        activeTripFor={activeTripFor}
        requests={rechargesQ.data ?? []}
        tolls={tollsQ.data ?? []}
        vehicleName={vehicleName}
        onSaved={() => {
          void qc.invalidateQueries({ queryKey: ["driver-fastag-requests", me.id] });
          void qc.invalidateQueries({ queryKey: ["driver-fastag-tolls", me.id] });
          void qc.invalidateQueries({ queryKey: ["driver-vehicles", me.id] });
        }}
      />
      <TripsDialog
        open={panel === "trips"}
        onClose={() => {
          setPanel(null);
          setHighlightTrip(null);
          setAskTrip(null);
        }}
        startWith={askTrip}
        trips={visibleTrips}
        loading={tripsQ.isLoading}
        highlight={highlightTrip}
        vehicleName={vehicleName}
        onChanged={refreshTrips}
      />
    </div>
  );
}

/** One tap = one entry: a second tap before the button greys out is ignored. */
function useSendOnce() {
  const sending = useRef(false);
  return (m: { mutate: (v: void, o: { onSettled: () => void }) => void }) => {
    if (sending.current) return;
    sending.current = true;
    m.mutate(undefined, { onSettled: () => { sending.current = false; } });
  };
}

function defaultVehicle(vehicles: DriverVehicle[]) {
  // One vehicle only: nothing to choose.
  // On a trip with another car the claim is about that car; else the vehicle the driver keeps.
  return vehicles.find((v) => v.on_my_trip && v.is_mine)?.id ?? vehicles.find((v) => v.on_my_trip)?.id ?? vehicles.find((v) => v.is_mine)?.id ?? (vehicles.length === 1 ? vehicles[0].id : "");
}

function useVehicleChoice(open: boolean, vehicles: DriverVehicle[]) {
  const [vehicleId, setVehicleId] = useState("");
  useEffect(() => {
    // Chosen afresh each time it opens: the manager may have given another car since.
    if (!open) setVehicleId("");
    else if (!vehicleId) setVehicleId(defaultVehicle(vehicles));
  }, [open, vehicles, vehicleId]);
  return [vehicleId, setVehicleId] as const;
}

/** Paid the same way as last time: one tap less. */
type PayMode = (typeof PAYMENT_MODES)[number]["value"];
const PAY_MODE_KEY = "radiant.driver.fuel-paid-by";
function lastPayMode(): PayMode | "" {
  try {
    const v = localStorage.getItem(PAY_MODE_KEY);
    return PAYMENT_MODES.find((m) => m.value === v)?.value ?? "";
  } catch {
    return "";
  }
}

function FuelDialog({
  open,
  onClose,
  vehicles,
  car,
  activeTripFor,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  vehicles: DriverVehicle[];
  car: string | null;
  activeTripFor: (vehicleId: string) => string | null;
  onSaved: () => void;
}) {
  const { w } = useDriverWords();
  const [vehicleId, setVehicleId] = useVehicleChoice(open, vehicles);
  const [otherCar, setOtherCar] = useState(false);
  const known = !otherCar && vehicles.find((v) => v.id === (car ?? vehicleId));
  useEffect(() => { if (open && car) { setVehicleId(car); setOtherCar(false); } }, [open, car, setVehicleId]);
  const [mode, setMode] = useState<PayMode | "">(lastPayMode);
  const [litres, setLitres] = useState("");
  const [amount, setAmount] = useState("");
  const [km, setKm] = useState("");
  const [odoPhoto, setOdoPhoto] = useState<Blob | null>(null);
  const [receipt, setReceipt] = useState<Blob | null>(null);

  const reset = () => {
    setMode(lastPayMode());
    setLitres("");
    setAmount("");
    setKm("");
    setOdoPhoto(null);
    setReceipt(null);
  };

  const sendOnce = useSendOnce();
  const save = useMutation({
    mutationFn: async () => {
      if (!vehicleId) throw new Error("Choose the vehicle");
      if (!mode) throw new Error("Choose how you paid");
      if (!(Number(litres) > 0)) throw new Error("Enter the litres filled");
      if (!(Number(amount) > 0)) throw new Error("Enter the amount paid");
      if (km.trim() && !(Number(km) > 0)) throw new Error("Enter the meter reading in numbers, or leave it empty");
      if (!receipt) throw new Error("Take a photo of the fuel slip");
      const [gps, odoPath, receiptPath] = await Promise.all([
        getGps(),
        odoPhoto ? uploadOwnProofOnce(odoPhoto, "odometer") : null,
        uploadOwnProofOnce(receipt, "fuel-receipt"),
      ]);
      const v = vehicles.find((x) => x.id === vehicleId);
      await submitExpense({
        vehicle_id: vehicleId,
        expense_type: "fuel",
        fuel_type: v?.fuel_type || null,
        amount: Number(amount),
        quantity: Number(litres),
        odometer_km: km.trim() ? Math.round(Number(km)) : null,
        payment_mode: mode,
        odometer_photo: odoPath,
        receipt_photo: receiptPath,
        lat: gps?.lat ?? null,
        lng: gps?.lng ?? null,
        trip_id: activeTripFor(vehicleId),
      });
    },
    onSuccess: () => {
      toast.success(w("Fuel sent to your manager"));
      try { if (mode) localStorage.setItem(PAY_MODE_KEY, mode); } catch { /* private mode */ }
      reset();
      onSaved();
      onClose();
    },
    onError: (e) => toast.error(errText(e, "Could not save. Try again.")),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{w("Add fuel")}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            sendOnce(save);
          }}
        >
          {known ? (
            <div className="flex items-center gap-3 rounded-2xl bg-muted/60 px-3 py-2.5">
              <Car className="h-5 w-5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate text-base font-semibold">{known.vehicle_number}</span>
              {vehicles.length > 1 && <button type="button" className="min-h-9 shrink-0 text-sm text-accent" onClick={() => setOtherCar(true)}>{w("Other car")}</button>}
            </div>
          ) : <VehicleSelect vehicles={vehicles} value={vehicleId} onChange={setVehicleId} />}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-sm" htmlFor="fuel-litres">{w("Litres")}</Label>
              <Input id="fuel-litres" className="mt-1 h-12 text-base" inputMode="decimal" value={litres} onChange={(e) => setLitres(e.target.value)} placeholder="0" />
            </div>
            <div>
              <Label className="text-sm" htmlFor="fuel-amount">{w("Amount (₹)")}</Label>
              <Input id="fuel-amount" className="mt-1 h-12 text-base" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
            </div>
          </div>
          <PhotoButton label="Fuel slip" value={receipt} onChange={setReceipt} />
          <div>
            <Label className="text-sm">{w("Paid by")}</Label>
            <div className="mt-1">
              <ChoiceRow options={PAYMENT_MODES} value={mode} onChange={setMode} />
            </div>
          </div>
          <details className="rounded-2xl border border-border px-3 py-2">
            <summary className="min-h-9 cursor-pointer text-sm leading-9 text-muted-foreground">{w("Meter reading (optional)")}</summary>
            <div className="grid grid-cols-2 items-start gap-3 pb-2 pt-1">
              <div>
                <Label className="text-sm" htmlFor="fuel-km">{w("Odometer (km)")}</Label>
                <Input id="fuel-km" className="mt-1 h-12 text-base" inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} placeholder="e.g. 45210" />
              </div>
              <PhotoButton label="Odometer" value={odoPhoto} onChange={setOdoPhoto} />
            </div>
          </details>
          <Button type="submit" className="h-12 w-full text-base" disabled={save.isPending}>
            {save.isPending ? w("Sending…") : w("Send")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OtherExpenseDialog({
  open,
  onClose,
  vehicles,
  activeTripFor,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  vehicles: DriverVehicle[];
  activeTripFor: (vehicleId: string) => string | null;
  onSaved: () => void;
}) {
  const [vehicleId, setVehicleId] = useVehicleChoice(open, vehicles);
  const [type, setType] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"Cash" | "UPI" | "">("");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [note, setNote] = useState("");

  const sendOnce = useSendOnce();
  const save = useMutation({
    mutationFn: async () => {
      if (!vehicleId) throw new Error("Choose the vehicle");
      if (!type) throw new Error("Choose what you paid for");
      if (!(Number(amount) > 0)) throw new Error("Enter the amount paid");
      if (!mode) throw new Error("Choose how you paid");
      if (!photo) throw new Error("Take a photo of the bill");
      const [gps, path] = await Promise.all([getGps(), uploadOwnProofOnce(photo, `${type}-bill`)]);
      await submitExpense({
        vehicle_id: vehicleId,
        expense_type: type,
        amount: Number(amount),
        payment_mode: mode,
        receipt_photo: path,
        description: note.trim(),
        lat: gps?.lat ?? null,
        lng: gps?.lng ?? null,
        trip_id: activeTripFor(vehicleId),
      });
    },
    onSuccess: () => {
      toast.success("Expense sent to your manager");
      setType("");
      setAmount("");
      setMode("");
      setPhoto(null);
      setNote("");
      onSaved();
      onClose();
    },
    onError: (e) => toast.error(errText(e, "Could not save. Try again.")),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Other expense</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            sendOnce(save);
          }}
        >
          <VehicleSelect vehicles={vehicles} value={vehicleId} onChange={setVehicleId} />
          <div>
            <Label className="text-sm">What for</Label>
            <div className="mt-1 flex flex-wrap gap-2">
              {OTHER_EXPENSE_TYPES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setType(t.value)}
                  className={cn(
                    "min-h-[44px] rounded-full border px-4 text-sm font-medium",
                    type === t.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-muted/40",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <Label className="text-sm">Amount (₹)</Label>
            <Input className="mt-1 h-12 text-base" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
          </div>
          <div>
            <Label className="text-sm">Paid by</Label>
            <div className="mt-1">
              <ChoiceRow
                options={PAYMENT_MODES.filter((m) => m.value !== "PetroCard") as Array<{ value: "Cash" | "UPI"; label: string }>}
                value={mode}
                onChange={setMode}
              />
            </div>
          </div>
          <PhotoButton label="Bill" value={photo} onChange={setPhoto} />
          <div>
            <Label className="text-sm">Note (optional)</Label>
            <Input className="mt-1 h-12 text-base" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Parking at client office" />
          </div>
          <Button type="submit" className="h-12 w-full text-base" disabled={save.isPending}>
            {save.isPending ? "Sending…" : "Send"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FastagDialog({
  open,
  onClose,
  vehicles,
  activeTripFor,
  requests,
  tolls,
  vehicleName,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  vehicles: DriverVehicle[];
  activeTripFor: (vehicleId: string) => string | null;
  requests: RechargeRequest[];
  tolls: Toll[];
  vehicleName: (id: string | null) => string;
  onSaved: () => void;
}) {
  const [vehicleId, setVehicleId] = useVehicleChoice(open, vehicles);
  const [shot, setShot] = useState<Blob | null>(null);
  const [amount, setAmount] = useState("");
  const [when, setWhen] = useState(nowLocalInput());
  const [plaza, setPlaza] = useState("");
  const [balance, setBalance] = useState("");
  const [askOpen, setAskOpen] = useState(false);
  const [askNote, setAskNote] = useState("");

  useEffect(() => {
    if (open) setWhen(nowLocalInput());
  }, [open]);

  const vehicle = vehicles.find((v) => v.id === vehicleId);
  const bal = vehicle?.fastag_balance ?? null;
  const low = bal != null && bal < LOW_FASTAG_BALANCE;
  const openRequest = requests.find((r) => r.vehicle_id === vehicleId && (r.status === "requested" || r.status === "acknowledged"));

  const sendOnce = useSendOnce();
  const addToll = useMutation({
    mutationFn: async () => {
      if (!vehicleId) throw new Error("Choose the vehicle");
      if (!shot) throw new Error("Add the toll message screenshot");
      if (!(Number(amount) > 0)) throw new Error("Enter the toll amount");
      const path = await uploadOwnProofOnce(shot, "toll");
      await logFastagToll({
        vehicle_id: vehicleId,
        amount: Number(amount),
        happened_at: when ? new Date(when).toISOString() : null,
        toll_plaza: plaza.trim(),
        balance_after: balance.trim() ? Number(balance) : null,
        screenshot_path: path,
        trip_id: activeTripFor(vehicleId),
      });
    },
    onSuccess: () => {
      toast.success("Toll saved");
      setShot(null);
      setAmount("");
      setPlaza("");
      setBalance("");
      setWhen(nowLocalInput());
      onSaved();
    },
    onError: (e) => toast.error(errText(e, "Could not save. Try again.")),
  });

  const ask = useMutation({
    mutationFn: async () => {
      if (!vehicleId) throw new Error("Choose the vehicle");
      await requestFastagRecharge(vehicleId, bal, askNote.trim());
    },
    onSuccess: () => {
      toast.success("Recharge request sent to your manager");
      setAskOpen(false);
      setAskNote("");
      onSaved();
    },
    onError: (e) => toast.error(errText(e, "Could not send. Try again.")),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !addToll.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{TRANSPORT.fastag}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <VehicleSelect vehicles={vehicles} value={vehicleId} onChange={setVehicleId} />
          {vehicleId ? (
            <div className={cn("flex items-center justify-between rounded-xl px-3 py-2 text-sm", low ? "bg-destructive/10 text-destructive" : "bg-muted/50")}>
              <span>
                Balance: <span className="font-semibold">{bal == null ? "not known" : rupees(bal)}</span>
                {low ? " · Low" : ""}
              </span>
              {openRequest ? (
                <span className="text-xs font-medium">{RECHARGE_WORDS[openRequest.status]}</span>
              ) : (
                <Button type="button" size="sm" variant={low ? "default" : "outline"} onClick={() => setAskOpen((v) => !v)}>
                  Ask for recharge
                </Button>
              )}
            </div>
          ) : null}
          {askOpen && !openRequest ? (
            <div className="space-y-2 rounded-xl border border-border p-3">
              <Label className="text-sm">Note for your manager (optional)</Label>
              <Input className="h-12 text-base" value={askNote} onChange={(e) => setAskNote(e.target.value)} placeholder="e.g. Long trip tomorrow" />
              <Button type="button" className="h-11 w-full" disabled={ask.isPending} onClick={() => ask.mutate()}>
                {ask.isPending ? "Sending…" : "Send recharge request"}
              </Button>
            </div>
          ) : null}

          <form
            className="space-y-3 rounded-2xl border border-border/60 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              sendOnce(addToll);
            }}
          >
            <p className="text-base font-semibold">Add toll</p>
            <PhotoButton label="Toll message screenshot" value={shot} onChange={setShot} />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-sm">Amount (₹)</Label>
                <Input className="mt-1 h-12 text-base" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
              </div>
              <div>
                <Label className="text-sm">Balance in message</Label>
                <Input className="mt-1 h-12 text-base" inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="Optional" />
              </div>
              <div className="col-span-2">
                <Label className="text-sm">Time</Label>
                <Input className="mt-1 h-12 text-base" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
              </div>
              <div className="col-span-2">
                <Label className="text-sm">Toll plaza (optional)</Label>
                <Input className="mt-1 h-12 text-base" value={plaza} onChange={(e) => setPlaza(e.target.value)} placeholder="e.g. Khed Shivapur" />
              </div>
            </div>
            <Button type="submit" className="h-12 w-full text-base" disabled={addToll.isPending}>
              {addToll.isPending ? "Saving…" : "Save toll"}
            </Button>
          </form>

          {requests.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-semibold">My recharge requests</p>
              <ul className="divide-y divide-border/50 text-sm">
                {requests.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      {vehicleName(r.vehicle_id)} · {format(new Date(r.created_at), "dd MMM")}
                    </span>
                    <span className="text-right font-medium">
                      {r.status === "recharged"
                        ? `Recharged ${rupees(r.recharged_amount)}${r.recharged_reference ? ` · ${r.recharged_reference}` : ""}`
                        : RECHARGE_WORDS[r.status] ?? r.status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {tolls.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-semibold">My last tolls</p>
              <ul className="divide-y divide-border/50 text-sm">
                {tolls.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                    <span className="min-w-0 truncate">
                      {vehicleName(t.vehicle_id)} · {format(new Date(t.happened_at), "dd MMM, h:mm a")}
                      {t.toll_plaza ? ` · ${t.toll_plaza}` : ""}
                    </span>
                    <span className="shrink-0 font-semibold">{rupees(t.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TripsDialog({
  open,
  onClose,
  trips,
  loading,
  highlight,
  startWith,
  vehicleName,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  trips: Trip[];
  loading: boolean;
  highlight: string | null;
  /** Opened from the ride card: straight to this question. */
  startWith: { trip: Trip; kind: "decline" | "start" | "complete" } | null;
  vehicleName: (id: string | null) => string;
  onChanged: () => void;
}) {
  const { w } = useDriverWords();
  const [ask, setAsk] = useState<{ trip: Trip; kind: "decline" | "start" | "complete" } | null>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    setAsk(open ? startWith : null);
    setText("");
  }, [open, startWith]);

  useEffect(() => {
    if (open && highlight) {
      setTimeout(() => document.getElementById(`driver-trip-${highlight}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 250);
    }
  }, [open, highlight]);

  const act = useMutation({
    mutationFn: async (v: { trip: string; action: "accept" | "decline" | "start" | "complete"; reason?: string; km?: number | null }) =>
      tripAction(v.trip, v.action, v.reason ?? "", v.km ?? null),
    onSuccess: (status) => {
      toast.success(
        w(status === "accepted" ? "Accepted. Your manager has been told" : status === "declined" ? "Your manager has been told" : status === "started" ? "Ride started" : "Ride completed"),
      );
      setAsk(null);
      setText("");
      onChanged();
      if (startWith) onClose();
    },
    onError: (e) => toast.error(errText(e, "Could not update the trip.")),
  });

  const run = (t: Trip, action: "accept" | "start" | "complete") => {
    if (action === "accept") act.mutate({ trip: t.id, action });
    else {
      setText("");
      setAsk({ trip: t, kind: action });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{w("My trips")}</DialogTitle>
        </DialogHeader>
        {ask ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (ask.kind === "decline") {
                if (text.trim().length < 3) {
                  toast.error("Tell your manager why you cannot go");
                  return;
                }
                act.mutate({ trip: ask.trip.id, action: "decline", reason: text.trim() });
              } else {
                const km = text.trim() ? Math.round(Number(text)) : null;
                if (km != null && !(km > 0)) {
                  toast.error("Enter a valid km or leave it empty");
                  return;
                }
                act.mutate({ trip: ask.trip.id, action: ask.kind, km });
              }
            }}
          >
            <p className="text-base font-semibold">
              {w(ask.kind === "decline" ? "Why can't you go?" : ask.kind === "start" ? "Start ride" : "Complete ride")}
            </p>
            <p className="text-sm text-muted-foreground">
              {ask.trip.to_location.trim() ? tripRoute(ask.trip.from_location, ask.trip.to_location) : w("Car for the day")}
            </p>
            {ask.kind === "decline" ? (
              <Input className="h-12 text-base" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={w("Reason")} />
            ) : (
              <div>
                <Label className="text-sm">{w("Meter reading (optional)")}</Label>
                <Input className="mt-1 h-12 text-base" inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. 45210" />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Button type="button" variant="outline" className="h-12" onClick={() => (startWith ? onClose() : setAsk(null))}>
                {w("Back")}
              </Button>
              <Button type="submit" className="h-12" variant={ask.kind === "decline" ? "destructive" : "default"} disabled={act.isPending}>
                {w(act.isPending ? "Sending…" : ask.kind === "decline" ? "Send" : ask.kind === "start" ? "Start" : "Complete")}
              </Button>
            </div>
          </form>
        ) : loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : trips.length === 0 ? (
          <p className="text-sm text-muted-foreground">No rides yet. You will get a notification when your manager gives you a car.</p>
        ) : (
          <ul className="space-y-3">
            {trips.map((t) => {
              // A running job moves on with the big buttons on the home page; here only its last step.
              const next = t.status === "started" && !rideSteps(t).includes("complete") ? null : nextTripAction(t.status);
              const canDecline = t.status === "pending" || t.status === "accepted";
              return (
                <li
                  key={t.id}
                  id={`driver-trip-${t.id}`}
                  className={cn("rounded-2xl border border-border/60 p-3", highlight === t.id && "ring-2 ring-primary")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-primary">{tripPurposeLabel(t.purpose_kind)}</p>
                    <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium">
                      {w(tripStage(t))}
                    </span>
                  </div>
                  <p className="mt-1 flex items-center gap-1 text-base font-medium">
                    <MapPin className="h-4 w-4 shrink-0 text-primary" />
                    <span className="min-w-0 break-words">
                      {tripRoute(t.from_location, t.to_location)}
                    </span>
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                    <Clock3 className="h-3.5 w-3.5" />
                    {format(new Date(`${t.trip_date}T00:00:00`), "dd MMM")}
                    {t.start_time ? ` · ${timeLabel(t.start_time)}` : ""}
                    {t.end_time ? `–${timeLabel(t.end_time)}` : ""}
                    {t.vehicle_id ? ` · ${vehicleName(t.vehicle_id)}` : ""}
                  </p>
                  {t.passengers ? (
                    <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
                      <Users className="h-3.5 w-3.5" /> {t.passengers}
                    </p>
                  ) : null}
                  {t.purpose ? <p className="mt-1 text-sm text-muted-foreground">{t.purpose}</p> : null}
                  {t.status === "declined" && t.decline_reason ? (
                    <p className="mt-1 text-sm text-destructive">You said: {t.decline_reason}</p>
                  ) : null}
                  {next ? (
                    <Button className="mt-3 h-12 w-full text-base" disabled={act.isPending} onClick={() => run(t, next.action)}>
                      {w(next.label)}
                    </Button>
                  ) : null}
                  {canDecline ? (
                    <button
                      type="button"
                      className="mt-2 w-full text-center text-sm font-medium text-destructive underline-offset-2 hover:underline"
                      onClick={() => {
                        setText("");
                        setAsk({ trip: t, kind: "decline" });
                      }}
                    >
                      {w("I can't go")}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
