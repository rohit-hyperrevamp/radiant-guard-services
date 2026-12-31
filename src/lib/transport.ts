// Transport (vehicles, drivers, trips, fuel & expenses, FASTag) — shared
// labels, pure rules and the private-file helpers. One place for names so the
// nav, page titles, dashboard and driver app always say the same thing.
import { formatMoney } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import { errorText } from "@/lib/form-copy";

/** Plain names used everywhere (nav, page titles, dashboard, driver app). */
export const TRANSPORT = {
  module: "Transport",
  manager: "Transport Manager",
  vehicles: "Vehicles",
  drivers: "Drivers",
  trips: "Trips",
  expenses: "Expenses",
  fastag: "FASTag",
  insurance: "Insurance",
  puc: "PUC",
  service: "Service History",
} as const;

export const TRANSPORT_BUCKET = "transport-files";
/** Signed links live 5 minutes — never stored, never cached. */
export const SIGNED_LINK_SECONDS = 300;
/** FASTag balance below this shows as low and offers "Ask for recharge". */
export const LOW_FASTAG_BALANCE = 300;
/** Service is "due soon" within this many km or days. */
export const SERVICE_SOON_KM = 1000;
export const SERVICE_SOON_DAYS = 15;

// ---------------------------------------------------------------- expenses

export type ExpenseStatus = "submitted" | "approved" | "rejected" | "reimbursed";
export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  submitted: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
  reimbursed: "Paid back",
};

/** Stored payment modes (keys stay stable for old rows) and the words people see. */
export const PAYMENT_MODES = [
  { value: "PetroCard", label: "Fuel card" },
  { value: "Cash", label: "Cash" },
  { value: "UPI", label: "UPI" },
] as const;
export const ALL_PAYMENT_MODE_LABEL: Record<string, string> = {
  PetroCard: "Fuel card",
  Cash: "Cash",
  UPI: "UPI",
  FASTag: "FASTag",
  Company: "Company paid",
  Own: "Own vehicle (paid by person)",
  Other: "Other",
};

/** Same spelling the database trigger writes (vehicle_expense_normalize). */
export function normalizePaymentMode(mode: string | null | undefined): string {
  const k = String(mode ?? "").replace(/[^A-Za-z]/g, "").toLowerCase();
  const map: Record<string, string> = {
    cash: "Cash", upi: "UPI", petrocard: "PetroCard", fuelcard: "PetroCard",
    fastag: "FASTag", company: "Company", own: "Own", other: "Other",
  };
  return map[k] ?? String(mode ?? "");
}

export function normalizeFuelType(fuel: string | null | undefined): string {
  const k = String(fuel ?? "").trim().toLowerCase();
  const map: Record<string, string> = { diesel: "Diesel", petrol: "Petrol", cng: "CNG", electric: "Electric", ev: "Electric" };
  return map[k] ?? String(fuel ?? "");
}

/** Money is owed back to the person only when he paid himself (cash / UPI / own vehicle travel). */
export function isReimbursable(mode: string | null | undefined): boolean {
  const m = normalizePaymentMode(mode);
  return m === "Cash" || m === "UPI" || m === "Own";
}
/** Stored payment modes that are owed back (same list as vehicle_expense_reimbursable). */
export const REIMBURSABLE_MODES = ["Cash", "UPI", "Own"] as const;

/** What a driver can claim from his phone (besides fuel). */
export const OTHER_EXPENSE_TYPES = [
  { value: "parking", label: "Parking" },
  { value: "washing", label: "Washing" },
  { value: "repair", label: "Repair" },
  { value: "toll", label: "Toll (cash)" },
  { value: "challan", label: "Challan / fine" },
  { value: "other", label: "Other" },
] as const;

export type ExpenseCategory = "fuel" | "fastag" | "service" | "insurance" | "other" | "stationery" | "pantry";
/** Kinds that belong to the office, not to a vehicle: shown on Expenses only to people with Office Expenses. */
export const OFFICE_CATEGORIES: readonly ExpenseCategory[] = ["stationery", "pantry"];
export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  fuel: "Fuel",
  fastag: "FASTag & tolls",
  service: "Service & repair",
  insurance: "Insurance",
  other: "Other",
  stationery: "Stationery",
  pantry: "Pantry",
};

/** The five buckets the Transport Manager totals by. */
export function expenseCategory(type: string | null | undefined): ExpenseCategory {
  const t = String(type ?? "").trim().toLowerCase();
  if (t === "fuel" || t === "field_travel") return "fuel";
  if (t === "fastag" || t === "toll") return "fastag";
  if (t === "service" || t === "maintenance" || t === "repair") return "service";
  if (t === "insurance") return "insurance";
  if (t === "stationery" || t === "pantry") return t;
  return "other";
}

export type ExpenseRow = {
  id: string;
  amount: number | null;
  status: string | null;
  payment_mode: string | null;
  expense_type: string | null;
  vehicle_id: string | null;
  submitted_by: string | null;
};

export type ExpenseGroup = { key: string; count: number; total: number; toReview: number; owed: number };
export type ExpenseSummary = {
  total: number;
  count: number;
  toReview: { count: number; amount: number };
  owed: { count: number; amount: number };
  paidBack: number;
  byCategory: Record<ExpenseCategory, number>;
  byDriver: ExpenseGroup[];
  byVehicle: ExpenseGroup[];
};

const money = (v: number | null | undefined) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Totals for the review screen. Rejected claims never count as spend; money
 * owed = approved, self-paid (cash/UPI) and not yet paid back.
 */
export function summarizeExpenses(rows: ExpenseRow[]): ExpenseSummary {
  const byCategory: Record<ExpenseCategory, number> = { fuel: 0, fastag: 0, service: 0, insurance: 0, other: 0, stationery: 0, pantry: 0 };
  const drivers = new Map<string, ExpenseGroup>();
  const vehicles = new Map<string, ExpenseGroup>();
  const out: ExpenseSummary = {
    total: 0, count: 0, toReview: { count: 0, amount: 0 }, owed: { count: 0, amount: 0 }, paidBack: 0,
    byCategory, byDriver: [], byVehicle: [],
  };
  const bump = (map: Map<string, ExpenseGroup>, key: string, amt: number, review: boolean, owed: boolean) => {
    const g = map.get(key) ?? { key, count: 0, total: 0, toReview: 0, owed: 0 };
    g.count += 1;
    g.total += amt;
    if (review) g.toReview += amt;
    if (owed) g.owed += amt;
    map.set(key, g);
  };
  for (const r of rows) {
    if (r.status === "rejected") continue;
    const amt = money(r.amount);
    const review = r.status === "submitted";
    const owed = r.status === "approved" && isReimbursable(r.payment_mode);
    out.total += amt;
    out.count += 1;
    byCategory[expenseCategory(r.expense_type)] += amt;
    if (review) { out.toReview.count += 1; out.toReview.amount += amt; }
    if (owed) { out.owed.count += 1; out.owed.amount += amt; }
    if (r.status === "reimbursed") out.paidBack += amt;
    bump(drivers, r.submitted_by ?? "office", amt, review, owed);
    bump(vehicles, r.vehicle_id ?? "none", amt, review, owed);
  }
  const order = (a: ExpenseGroup, b: ExpenseGroup) => b.owed + b.toReview - (a.owed + a.toReview) || b.total - a.total;
  out.byDriver = [...drivers.values()].sort(order);
  out.byVehicle = [...vehicles.values()].sort(order);
  return out;
}

// ------------------------------------------------------------------- trips

export const TRIP_PURPOSES = [
  { value: "client_visit", label: "Client visit" },
  { value: "site_visit", label: "Site visit" },
  { value: "office_work", label: "Office work" },
  { value: "pickup", label: "Airport / station pickup" },
  { value: "staff_transport", label: "Staff transport" },
  { value: "other", label: "Other" },
] as const;
export function tripPurposeLabel(kind: string | null | undefined): string {
  return TRIP_PURPOSES.find((p) => p.value === kind)?.label ?? "Other";
}

export type TripStatus = "pending" | "accepted" | "declined" | "started" | "completed" | "cancelled";
export const TRIP_STATUS_LABEL: Record<TripStatus, string> = {
  pending: "Waiting for driver",
  accepted: "Accepted",
  declined: "Declined",
  started: "In transit",
  completed: "Completed",
  cancelled: "Cancelled",
};
export const ACTIVE_TRIP_STATUSES: TripStatus[] = ["pending", "accepted", "started"];

const toMinutes = (t: string | null | undefined, fallback: number) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t ?? ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};

/** Same rule as transport_times_overlap: no start = midnight, no end = end of day. */
export function timesOverlap(s1?: string | null, e1?: string | null, s2?: string | null, e2?: string | null): boolean {
  const END = 23 * 60 + 59.99;
  return toMinutes(s1, 0) < toMinutes(e2, END) && toMinutes(s2, 0) < toMinutes(e1, END);
}

/** What the job is. No kind = a car for the whole day. */
export const TRIP_KINDS = [
  { value: "one_way", label: "Drop only", hint: "One way" },
  { value: "round_trip", label: "Round trip", hint: "Drop and bring back" },
] as const;
export type TripKind = (typeof TRIP_KINDS)[number]["value"];
export const tripKindLabel = (kind: string | null | undefined) => TRIP_KINDS.find((k) => k.value === kind)?.label ?? "Car for the day";

export type TripSteps = {
  status: string; trip_kind?: string | null; reached_at?: string | null; waiting_at?: string | null; return_at?: string | null;
  started_at?: string | null; completed_at?: string | null; start_km?: number | null; end_km?: number | null; route_km?: number | string | null;
};
/** One word for where the job is: the driver's taps say more than "In transit". */
export function tripStage(t: TripSteps): string {
  if (t.status !== "started") return TRIP_STATUS_LABEL[t.status as TripStatus] ?? t.status;
  if (t.return_at) return "On the way back";
  if (t.waiting_at) return "Waiting there";
  if (t.reached_at) return "Reached";
  return TRIP_STATUS_LABEL.started;
}
export type RideStep = "reached" | "waiting" | "return" | "complete";
/** The driver's buttons on a running job, the main one first. Waiting can be skipped. */
export function rideSteps(t: TripSteps): RideStep[] {
  if (t.status !== "started") return [];
  if (!t.trip_kind) return ["complete"];
  if (!t.reached_at) return ["reached"];
  if (t.trip_kind === "one_way" || t.return_at) return ["complete"];
  return t.waiting_at ? ["return"] : ["return", "waiting"];
}
/** Kilometres of a finished job: the two odometer readings, else the saved route ("about"). */
export function tripKm(t: TripSteps): { km: number; from: "odometer" | "route" } | null {
  if (t.start_km != null && t.end_km != null && t.end_km > t.start_km) return { km: t.end_km - t.start_km, from: "odometer" };
  const route = Number(t.route_km ?? 0);
  return route > 0 ? { km: route, from: "route" } : null;
}
export const tripKmText = (t: TripSteps) => {
  const k = tripKm(t);
  return k ? `${k.from === "route" ? "about " : ""}${k.km.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km` : "";
};
export const rideStep = (trip: string, step: Exclude<RideStep, "complete">) => rpc<string>("transport_ride_step", { _trip: trip, _step: step });

/** The driver's next step on a trip (one big button). */
export function nextTripAction(status: string): { action: "accept" | "start" | "complete"; label: string } | null {
  if (status === "pending") return { action: "accept", label: "Accept duty" };
  if (status === "accepted") return { action: "start", label: "Start ride" };
  if (status === "started") return { action: "complete", label: "Complete ride" };
  return null;
}

// ------------------------------------------------------- documents & service

export type DueState = "expired" | "soon" | "ok" | "none";

/** Insurance / PUC end date state against today (IST date string). */
export function expiryState(end: string | null | undefined, today: string, soonDays = 30): { state: DueState; days: number | null } {
  if (!end) return { state: "none", days: null };
  const days = Math.round((Date.parse(`${end.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (!Number.isFinite(days)) return { state: "none", days: null };
  return { state: days < 0 ? "expired" : days <= soonDays ? "soon" : "ok", days };
}

/** Service due from the latest REAL odometer and the last service record. */
export function serviceDue(
  latestKm: number | null | undefined,
  nextDueKm: number | null | undefined,
  nextDueDate: string | null | undefined,
  today: string,
): { state: DueState; kmLeft: number | null; daysLeft: number | null } {
  const kmLeft = nextDueKm != null && latestKm != null ? nextDueKm - latestKm : null;
  const daysLeft = nextDueDate ? expiryState(nextDueDate, today).days : null;
  if (kmLeft == null && daysLeft == null) return { state: "none", kmLeft, daysLeft };
  if ((kmLeft != null && kmLeft <= 0) || (daysLeft != null && daysLeft < 0)) return { state: "expired", kmLeft, daysLeft };
  if ((kmLeft != null && kmLeft <= SERVICE_SOON_KM) || (daysLeft != null && daysLeft <= SERVICE_SOON_DAYS)) return { state: "soon", kmLeft, daysLeft };
  return { state: "ok", kmLeft, daysLeft };
}

export function indiaToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

export function rupees(v: number | null | undefined): string {
  // Exact to the paisa (₹850.50), without ".00" on whole rupees.
  return formatMoney(money(v));
}

// ------------------------------------------------------------ private files

/**
 * Opens a transport proof. New rows store a path in the private
 * transport-files bucket (signed for 5 minutes on demand); old rows stored a
 * full signed URL, which keeps working as it is.
 */
/** Bills of the office expenses open through the same viewer: "office-expenses://<path>". */
export const OFFICE_FILE_PREFIX = "office-expenses://";
export async function transportFileUrl(value: string | null | undefined): Promise<string | null> {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  const [bucket, path] = v.startsWith(OFFICE_FILE_PREFIX) ? ["office-expenses", v.slice(OFFICE_FILE_PREFIX.length)] : [TRANSPORT_BUCKET, v];
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, SIGNED_LINK_SECONDS);
  if (error) throw error;
  return data.signedUrl;
}

/** Opens the proof in the in-app pop-up viewer (zoom, rotate, PDF pages); a new tab only if no viewer is mounted. */
export async function openTransportFile(value: string | null | undefined, label?: string): Promise<void> {
  const url = await transportFileUrl(value);
  if (!url) throw new Error("No file");
  const path = String(value ?? "").split("?")[0];
  const base = decodeURIComponent(path.split("/").pop() || "Proof");
  const { openFileInViewer } = await import("@/components/FileViewer");
  if (openFileInViewer({ url, name: label ? `${label} · ${base}` : base })) return;
  window.open(url, "_blank", "noopener");
}

async function shrinkPhoto(file: Blob, maxEdge = 1600, quality = 0.8): Promise<Blob> {
  if (!file.type.startsWith("image/") || typeof document === "undefined") return file;
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode"));
      el.src = url;
    });
    const longest = Math.max(img.naturalWidth, img.naturalHeight) || 1;
    const scale = Math.min(1, maxEdge / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    return out && out.size < file.size ? out : file;
  } catch {
    return file;
  }
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(head ?? "")?.[1] ?? "image/jpeg";
  const bin = atob(body ?? "");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Path already saved for a photo, so "Try again" re-sends the same proof and the database can spot the repeat. */
const uploadedOnce = new WeakMap<Blob, Promise<string>>();
export function uploadOwnProofOnce(file: Blob & { name?: string }, label: string): Promise<string> {
  // The running upload is remembered too: a second tap while the first is still sending gets the same
  // photo path, and the server refuses the same bill twice.
  const known = uploadedOnce.get(file);
  if (known) return known;
  const path = uploadTransportFile(file, label, { kind: "me" });
  uploadedOnce.set(file, path);
  path.catch(() => uploadedOnce.delete(file));
  return path;
}

/**
 * Uploads a proof to the private bucket and returns its PATH (never a URL).
 * scope "me": people/<my login id>/<date>/… (drivers); "vehicle": vehicles/<id>/<kind>/…
 */
export async function uploadTransportFile(
  file: Blob & { name?: string },
  label: string,
  scope: { kind: "me" } | { kind: "vehicle"; vehicleId: string; folder: string },
): Promise<string> {
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) throw new Error("Log in to Radiant again to upload.");
  const body = await shrinkPhoto(file);
  const isPdf = body.type === "application/pdf";
  const ext = isPdf ? "pdf" : body.type === "image/png" ? "png" : "jpg";
  const safe = label.replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
  const stamp = Date.now();
  const path = scope.kind === "me"
    ? `people/${uid}/${indiaToday()}/${safe}-${stamp}.${ext}`
    : `vehicles/${scope.vehicleId}/${scope.folder}/${safe}-${stamp}.${ext}`;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { error } = await supabase.storage.from(TRANSPORT_BUCKET).upload(path, body, {
      contentType: body.type || "image/jpeg",
      upsert: false,
    });
    if (!error) return path;
    lastError = error;
    await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
  }
  throw new Error(`Photo upload failed: ${errorText(lastError, "network error")}`);
}

// ------------------------------------------------------------ RPC wrappers

const rpc = async <T>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, (args ?? {}) as never);
  if (error) throw new Error(error.message);
  return data as T;
};

export type DriverVehicle = {
  id: string; vehicle_number: string; name: string; fuel_type: string; on_my_trip: boolean; is_mine?: boolean; fastag_balance: number | null;
};
export const fetchMyVehicles = () => rpc<DriverVehicle[]>("transport_my_vehicles");

export type SubmitExpenseInput = {
  vehicle_id: string;
  expense_type: string;
  amount: number;
  payment_mode: string;
  quantity?: number | null;
  odometer_km?: number | null;
  fuel_type?: string | null;
  receipt_photo: string;
  odometer_photo?: string | null;
  description?: string;
  notes?: string;
  place?: string;
  lat?: number | null;
  lng?: number | null;
  trip_id?: string | null;
};
export const submitExpense = (e: SubmitExpenseInput) => rpc<string>("transport_submit_expense", { _e: e });

export const reviewExpenses = (args: {
  ids: string[]; action: "approve" | "reject" | "reimburse"; reason?: string; paidOn?: string | null; mode?: string; reference?: string;
}) => rpc<number>("transport_review_expenses", {
  _ids: args.ids, _action: args.action, _reason: args.reason ?? "", _paid_on: args.paidOn ?? null,
  _mode: args.mode ?? "", _ref: args.reference ?? "",
});

export const tripAction = (trip: string, action: "accept" | "decline" | "start" | "complete" | "cancel", reason = "", km: number | null = null) =>
  rpc<string>("transport_trip_action", { _trip: trip, _action: action, _reason: reason, _km: km });

/** Ring the driver again about a duty not answered yet (once in 2 minutes). */
export const remindDriver = (trip: string) => rpc<void>("transport_trip_remind", { _trip: trip });

/** "Office → Baner", or a car given for the day without a place. */
export const tripRoute = (from: string | null | undefined, to: string | null | undefined) =>
  to?.trim() ? `${from?.trim() || "Office"} → ${to.trim()}` : "Car for the day";

export type TripOptionDriver = { id: string; full_name: string; employee_code: string | null; mobile: string | null; present: boolean | null; busy_with: string | null };
export type DriverState = "present" | "absent" | "busy" | "later";
/** Trip form: green = started duty today, red = has not, amber = on another trip, grey = another day (attendance not known yet). */
export const DRIVER_STATES: Array<{ key: DriverState; heading: string; note: string; dot: string; text: string }> = [
  { key: "present", heading: "Present today", note: "Present", dot: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400" },
  { key: "later", heading: "Free on this day", note: "Free", dot: "bg-muted-foreground", text: "text-muted-foreground" },
  { key: "busy", heading: "On another trip", note: "On another trip", dot: "bg-amber-500", text: "text-amber-600 dark:text-amber-400" },
  { key: "absent", heading: "Absent: duty not started today", note: "Absent", dot: "bg-red-500", text: "text-red-600 dark:text-red-400" },
];
export const driverState = (d: Pick<TripOptionDriver, "present" | "busy_with">): DriverState =>
  d.busy_with ? "busy" : d.present === null ? "later" : d.present ? "present" : "absent";
/** Present on top, absent at the bottom, names A to Z inside each group; empty groups are left out. */
export function driverGroups(drivers: TripOptionDriver[]) {
  return DRIVER_STATES.map((s) => ({
    ...s,
    drivers: drivers.filter((d) => driverState(d) === s.key).sort((a, b) => a.full_name.localeCompare(b.full_name)),
  })).filter((g) => g.drivers.length);
}
export type TripOptionVehicle = { id: string; vehicle_number: string; name: string; busy_with: string | null };
export const fetchTripOptions = (date: string, start: string | null, end: string | null, trip: string | null = null) =>
  rpc<{ drivers: TripOptionDriver[]; vehicles: TripOptionVehicle[] }>("transport_trip_options", {
    _date: date, _start: start || null, _end: end || null, _trip: trip,
  });

export type TripPlaces = {
  customers: Array<{ id: string; name: string; code: string }>;
  units: Array<{ id: string; name: string; code: string; customer_id: string | null }>;
};
export const fetchTripPlaces = () => rpc<TripPlaces>("transport_trip_places");

export const logFastagToll = (t: {
  vehicle_id: string; amount: number; happened_at?: string | null; toll_plaza?: string; balance_after?: number | null; screenshot_path?: string; trip_id?: string | null;
}) => rpc<string>("transport_log_fastag_toll", { _t: t });
export const requestFastagRecharge = (vehicle: string, balance: number | null, note: string) =>
  rpc<string>("transport_request_fastag_recharge", { _vehicle: vehicle, _balance: balance, _note: note });
export const fastagRechargeAction = (id: string, action: "acknowledge" | "recharged" | "cancel", amount: number | null = null, reference = "") =>
  rpc<string>("transport_fastag_recharge_action", { _id: id, _action: action, _amount: amount, _reference: reference });

export type VehicleOverview = {
  id: string; latest_km: number | null; latest_km_at: string | null; latest_km_source: string | null;
  last_service_on: string | null; last_service_km: number | null; next_due_km: number | null; next_due_date: string | null;
  service_interval_km: number | null; insurance_end: string | null; puc_expiry: string | null; fastag_balance: number | null;
};
export const fetchVehicleOverview = () => rpc<VehicleOverview[]>("transport_vehicle_overview");

export type DriverRegisterRow = {
  id: string; full_name: string; employee_code: string | null; mobile: string | null; photo_thumb_url: string | null;
  designation: string; unit_name: string;
  managers: Array<{ id: string; full_name: string; mobile: string | null }>;
  check_in_at: string | null; check_out_at: string | null; present: boolean;
  trip: { id: string; status: string; to_location: string; purpose_kind: string; start_time: string | null; vehicle_number: string | null } | null;
  trips_30d: number; to_review: number; owed: number;
};
export type TransportManagerRow = { id: string; full_name: string; mobile: string | null; employee_code: string | null; designation: string; drivers: number };
export const fetchDriversRegister = () => rpc<{ drivers: DriverRegisterRow[]; managers: TransportManagerRow[] }>("transport_drivers_register");

export type TransportSummary = {
  active: number;
  added: Array<{ id: string; vehicle_number: string; name: string | null; at: string }>;
  removed: Array<{ id: string; vehicle_number: string; name: string | null; at: string }>;
  expiring: Array<{ kind: "insurance" | "puc"; vehicle_id: string; vehicle_number: string; end_date: string }>;
  to_review: { count: number; amount: number };
  owed: { count: number; amount: number };
  recharges_open: number;
};
export const fetchTransportSummary = () => rpc<TransportSummary | null>("transport_dashboard_summary", { _days: 30 });

export const fetchMyManagers = () => rpc<Array<{ id: string; full_name: string; mobile: string | null }>>("transport_my_managers");
