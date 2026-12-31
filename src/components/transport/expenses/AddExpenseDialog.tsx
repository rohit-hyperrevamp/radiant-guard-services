// Office "Add expense" form for Fuel & Expenses. Proof photos go to the private
// transport-files bucket; the row stores the PATH (signed on view), never a URL.
import { useAssignedVehicle } from "@/lib/driver-vehicles";
import { FormFooter } from "@/components/FormFooter";
import { FormField, useFormErrors } from "@/components/FormField";
import { todayIST } from "@/lib/contract-renewals";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, MapPin, Upload, X, Wrench, Droplets, ParkingCircle, Receipt, FileText, Tag, Fuel } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { fmtDate } from "@/lib/vehicle-helpers";
import { uploadTransportFile, PAYMENT_MODES as TRANSPORT_PAYMENT_MODES } from "@/lib/transport";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { errorText } from "@/lib/form-copy";

const MODULE = "Fuel & Expenses";
const ENTITY = "vehicle_fuel_entries";

export const EXPENSE_TYPES = [
  { value: "fuel", label: "Fuel", icon: Fuel },
  { value: "maintenance", label: "Maintenance", icon: Wrench },
  { value: "service", label: "Service", icon: Wrench },
  { value: "washing", label: "Washing", icon: Droplets },
  { value: "repair", label: "Repair", icon: Wrench },
  { value: "parking", label: "Parking", icon: ParkingCircle },
  { value: "toll", label: "Toll", icon: Receipt },
  { value: "fastag", label: "FASTag recharge", icon: Receipt },
  { value: "challan", label: "Challan", icon: FileText },
  { value: "other", label: "Other", icon: Tag },
] as const;
const FUEL_TYPES = ["Petrol", "Diesel", "CNG", "Electric"] as const;
const PAYMENT_MODES = [...TRANSPORT_PAYMENT_MODES.map((p) => p.value), "Other"] as const;
const PAYMENT_LABEL: Record<string, string> = { PetroCard: "Fuel card", Cash: "Cash", UPI: "UPI", Other: "Other" };

export function expenseLabel(value: string) {
  if (value === "field_travel") return "Fuel – field travel";
  return EXPENSE_TYPES.find((e) => e.value === value)?.label ?? (value ? value.charAt(0).toUpperCase() + value.slice(1) : "—");
}

function inr(n: number) {
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export type EditableExpense = {
  id: string; vehicle_id: string; expense_type: string; entry_date: string; entry_time: string | null; fuel_type: string;
  odometer_km: number; quantity: number; rate: number; amount: number; payment_mode: string; location_text: string;
  geo_lat: number | null; geo_lng: number | null; odometer_photo_url: string; pump_photo_url: string; receipt_photo_url: string;
  filling_photo_url: string; description: string; tags: string[]; notes: string;
};

/* ------------------------- Add Entry Dialog ------------------------- */

export type ExpenseVehicle = { id: string; vehicle_number: string; name: string; fuel_type?: string };


export function AddExpenseDialog({
  open,
  onOpenChange,
  vehicles,
  lastOdoByVehicle,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  vehicles: ExpenseVehicle[];
  lastOdoByVehicle: Map<string, number>;
  editing: EditableExpense | null;
  onSaved: () => void;
}) {
  const [expenseType, setExpenseType] = useState<string>("fuel");
  const [vehicleId, setVehicleId] = useState("");
  const [entryDate, setEntryDate] = useState(() => todayIST());
  const [entryTime, setEntryTime] = useState(() => new Date().toTimeString().slice(0, 5));
  const [fuelType, setFuelType] = useState<string>("Petrol");
  const [odometer, setOdometer] = useState<string>("");
  const [quantity, setQuantity] = useState<string>("");
  const [rate, setRate] = useState<string>("");
  const [amount, setAmount] = useState<string>("");
  const [paymentMode, setPaymentMode] = useState<string>("PetroCard");
  const [locationText, setLocationText] = useState("");
  const [geo, setGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [description, setDescription] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [notes, setNotes] = useState("");
  const [odoFile, setOdoFile] = useState<File | null>(null);
  const [pumpFile, setPumpFile] = useState<File | null>(null);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [fillingFile, setFillingFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [vehOpen, setVehOpen] = useState(false);

  useEffect(() => {
    if (open && editing) {
      setExpenseType(editing.expense_type || "fuel");
      setVehicleId(editing.vehicle_id);
      setEntryDate(editing.entry_date);
      setEntryTime(editing.entry_time ?? "");
      setFuelType(editing.fuel_type || "Petrol");
      setOdometer(editing.odometer_km ? String(editing.odometer_km) : "");
      setQuantity(editing.quantity ? String(editing.quantity) : "");
      setRate(editing.rate ? String(editing.rate) : "");
      setAmount(editing.amount ? String(editing.amount) : "");
      setPaymentMode(editing.payment_mode || "PetroCard");
      setLocationText(editing.location_text || "");
      setGeo(editing.geo_lat != null && editing.geo_lng != null ? { lat: editing.geo_lat, lng: editing.geo_lng } : null);
      setDescription(editing.description || "");
      setTagsInput((editing.tags || []).join(", "));
      setNotes(editing.notes || "");
      setOdoFile(null);
      setPumpFile(null);
      setReceiptFile(null);
      setFillingFile(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  useAssignedVehicle({ active: open && !editing, value: vehicleId, onChange: setVehicleId, options: vehicles });
  const isFuel = expenseType === "fuel";
  const minOdo = vehicleId ? (lastOdoByVehicle.get(vehicleId) ?? 0) : 0;
  const selectedVehicle = vehicles.find((v) => v.id === vehicleId);

  function pickVehicle(id: string) {
    setVehicleId(id);
    setVehOpen(false);
    const veh = vehicles.find((v) => v.id === id);
    const last = lastOdoByVehicle.get(id) ?? 0;
    if (last > 0) setOdometer(String(last));
    else setOdometer("");
    if (expenseType === "fuel" && veh?.fuel_type) {
      const matched = FUEL_TYPES.find((f) => f.toLowerCase() === veh.fuel_type!.trim().toLowerCase());
      setFuelType(matched ?? veh.fuel_type!);
    }
  }

  function recalcAmount(q: string, r: string) {
    const qn = Number(q);
    const rn = Number(r);
    if (!Number.isNaN(qn) && !Number.isNaN(rn) && qn > 0 && rn > 0) {
      setAmount((qn * rn).toFixed(2));
    }
  }

  function reset() {
    form.reset();
    setFailed(null);
    setExpenseType("fuel");
    setVehicleId("");
    setOdometer("");
    setQuantity("");
    setRate("");
    setAmount("");
    setLocationText("");
    setGeo(null);
    setNotes("");
    setDescription("");
    setTagsInput("");
    setOdoFile(null);
    setPumpFile(null);
    setReceiptFile(null);
    setFillingFile(null);
  }

  function captureLocation() {
    if (!navigator.geolocation) {
      toast.error("Geolocation not available");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo({ lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6) });
        toast.success("Location captured");
      },
      () => toast.error("Could not get location — enter manually"),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }



  async function uploadProof(file: File | null, label: string): Promise<string> {
    if (!file) return "";
    return uploadTransportFile(file, label, { kind: "vehicle", vehicleId, folder: "expenses" });
  }

  const missingPhotos = isFuel && !editing
    ? [!odoFile && "odometer", !pumpFile && "pump", !receiptFile && "receipt"].filter(Boolean)
    : [];
  const form = useFormErrors({
    vehicle: !vehicleId && "Choose the vehicle",
    odometer: isFuel && (!odometer
      ? "Enter the odometer reading"
      : minOdo > 0 && Number(odometer) < minOdo && `Must be at least ${minOdo.toLocaleString("en-IN")} km, the last recorded reading`),
    amount: !(Number(amount) > 0) && "Enter the amount",
    description: !isFuel && !description.trim() && "Say what this expense was for",
    photos: missingPhotos.length > 0 && `Add the ${missingPhotos.join(", ").replace(/, ([^,]*)$/, " and $1")} photo${missingPhotos.length > 1 ? "s" : ""}`,
  });

  async function handleSave() {
    if (!form.check()) return;
    setFailed(null);
    setBusy(true);
    try {
      const [odoUrl, pumpUrl, receiptUrl, fillingUrl] = await Promise.all([
        uploadProof(odoFile, "odometer"),
        uploadProof(pumpFile, "pump"),
        uploadProof(receiptFile, "receipt"),
        uploadProof(fillingFile, "filling"),
      ]);
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const payload = {
        vehicle_id: vehicleId,
        expense_type: expenseType,
        entry_date: entryDate,
        entry_time: entryTime || null,
        fuel_type: isFuel ? fuelType : "",
        odometer_km: Number(odometer) || 0,
        quantity: Number(quantity) || 0,
        rate: Number(rate) || 0,
        amount: Number(amount) || 0,
        payment_mode: paymentMode,
        location_text: locationText,
        geo_lat: geo?.lat ?? null,
        geo_lng: geo?.lng ?? null,
        odometer_photo_url: odoUrl || editing?.odometer_photo_url || "",
        pump_photo_url: pumpUrl || editing?.pump_photo_url || "",
        receipt_photo_url: receiptUrl || editing?.receipt_photo_url || "",
        filling_photo_url: fillingUrl || editing?.filling_photo_url || "",
        description,
        tags,
        notes,
      };
      let savedId: string;
      if (editing) {
        const { error } = await supabase
          .from(ENTITY as never)
          .update(payload as never)
          .eq("id", editing.id);
        if (error) throw error;
        savedId = editing.id;
      } else {
        const { data, error } = await supabase
          .from(ENTITY as never)
          .insert(payload as never)
          .select("id")
          .single();
        if (error) throw error;
        savedId = String((data as { id: string }).id);
      }
      const veh = vehicles.find((v) => v.id === vehicleId);
      await logActivity({
        module: MODULE,
        action: editing ? "update" : "create",
        entityType: ENTITY,
        entityId: savedId,
        entityLabel: `${veh?.vehicle_number ?? "Vehicle"} • ${expenseLabel(expenseType)} • ${fmtDate(entryDate)} • ${inr(Number(amount))}`,
        before: editing ? (editing as unknown as Record<string, unknown>) : undefined,
        after: payload as unknown as Record<string, unknown>,
      });
      toast.success(editing ? "Expense entry updated" : "Expense entry added");
      onSaved();
      reset();
      onOpenChange(false);
    } catch (e) {
      setFailed(errorText(e, "Could not save the expense"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
    >
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editing ? "Edit" : "Add"} {isFuel ? "fuel" : "expense"}
          </DialogTitle>
        </DialogHeader>

        <div className="modern-form-section">
          {/* Mode tabs: Fuel vs Other Expense */}
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1 w-full sm:w-auto">
            {([
              { value: "fuel", label: "Fuel" },
              { value: "other", label: "Other Expense" },
            ] as const).map((tab) => {
              const active = (tab.value === "fuel") === isFuel;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => {
                    if (tab.value === "fuel") setExpenseType("fuel");
                    else if (isFuel) setExpenseType("maintenance");
                  }}
                  className={cn(
                    "flex-1 sm:flex-none rounded-md px-4 py-1.5 text-sm font-medium transition",
                    active
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Category select shown only for non-fuel expenses */}
          {!isFuel && (
            <FormField label="Category" required>
              <Select value={expenseType} onValueChange={setExpenseType}>
                <SelectTrigger>
                  <SelectValue placeholder="Select category" />
                </SelectTrigger>
                <SelectContent>
                  {EXPENSE_TYPES.filter((t) => t.value !== "fuel").map((t) => {
                    const Icon = t.icon;
                    return (
                      <SelectItem key={t.value} value={t.value}>
                        <span className="inline-flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5" />
                          {t.label}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </FormField>
          )}


          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Vehicle" required error={form.errors.vehicle}>
              <Popover open={vehOpen} onOpenChange={setVehOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    className="w-full justify-between font-normal"
                  >
                    {selectedVehicle ? (
                      selectedVehicle.vehicle_number
                    ) : (
                      <span className="text-muted-foreground">Select vehicle</span>
                    )}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search vehicle number…" />
                    <CommandList>
                      <CommandEmpty>No vehicle found.</CommandEmpty>
                      <CommandGroup>
                        {vehicles.map((v) => (
                          <CommandItem
                            key={v.id}
                            value={v.vehicle_number}
                            onSelect={() => pickVehicle(v.id)}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                vehicleId === v.id ? "opacity-100" : "opacity-0",
                              )}
                            />
                            {v.vehicle_number}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </FormField>
            {isFuel && (
              <FormField label="Fuel Type">
                <Select value={fuelType} onValueChange={setFuelType}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FUEL_TYPES.map((f) => (
                      <SelectItem key={f} value={f}>
                        {f}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            )}
            <FormField label="Date">
              <Input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
            </FormField>
            <FormField label="Time">
              <Input type="time" value={entryTime} onChange={(e) => setEntryTime(e.target.value)} />
            </FormField>
            <FormField label="Odometer (km)" required={isFuel} error={form.errors.odometer} hint={minOdo > 0 && `Last recorded: ${minOdo.toLocaleString("en-IN")} km`}>
              <Input
                type="number"
                inputMode="numeric"
                min={minOdo || undefined}
                value={odometer}
                onChange={(e) => setOdometer(e.target.value)}
                placeholder={minOdo > 0 ? `≥ ${minOdo.toLocaleString("en-IN")}` : "e.g. 43250"}
              />
            </FormField>
            <FormField label="Payment Mode">
              <Select value={paymentMode} onValueChange={setPaymentMode}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_MODES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {PAYMENT_LABEL[p] ?? p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            {isFuel && (
              <>
                <FormField label={`Quantity (${fuelType === "CNG" ? "kg" : "L"})`}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    value={quantity}
                    onChange={(e) => {
                      setQuantity(e.target.value);
                      recalcAmount(e.target.value, rate);
                    }}
                    placeholder="0.00"
                  />
                </FormField>
                <FormField label="Rate (₹ per unit)">
                  <Input
                    type="number"
                    inputMode="decimal"
                    value={rate}
                    onChange={(e) => {
                      setRate(e.target.value);
                      recalcAmount(quantity, e.target.value);
                    }}
                    placeholder="0.00"
                  />
                </FormField>
              </>
            )}
            <FormField label="Amount (₹)" required error={form.errors.amount} className={isFuel ? "sm:col-span-2" : ""}>
              <Input
                type="number"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </FormField>
          </div>

          {!isFuel && (
            <FormField label="Description" required error={form.errors.description}>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Brake pad replacement, exterior wash"
              />
            </FormField>
          )}

          <FormField label="Tags" hint="Separate with commas.">
            <Input
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="urgent, warranty, vendor-xyz"
            />
          </FormField>

          <FormField label="Location">
            <div className="flex gap-2">
              <Input
                value={locationText}
                onChange={(e) => setLocationText(e.target.value)}
                placeholder="Place / area"
              />
              <Button type="button" variant="outline" onClick={captureLocation}>
                <MapPin className="mr-2 h-4 w-4" /> Geo-tag
              </Button>
            </div>
            {geo && (
              <div className="mt-1 text-xs text-muted-foreground flex items-center gap-1">
                <MapPin className="h-3 w-3" /> {geo.lat}, {geo.lng}
                <button
                  type="button"
                  aria-label="Remove location"
                  className="ml-1 text-destructive"
                  onClick={() => setGeo(null)}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </FormField>

          {isFuel ? (
            <FormField label="Photos" required={!editing} error={form.errors.photos}>
              <div className="grid gap-3 sm:grid-cols-4">
                <FileTile label="Odometer" required={!editing} file={odoFile} onChange={setOdoFile} />
                <FileTile label="Pump / clients" required={!editing} file={pumpFile} onChange={setPumpFile} />
                <FileTile label="Receipt" required={!editing} file={receiptFile} onChange={setReceiptFile} />
                <FileTile label="Filling" optional file={fillingFile} onChange={setFillingFile} />
              </div>
            </FormField>
          ) : (
            <FormField label="Receipt photo" optional>
              <FileTile label="Receipt / proof" file={receiptFile} onChange={setReceiptFile} />
            </FormField>
          )}

          <FormField label="Notes">
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional remarks"
              rows={2}
            />
          </FormField>
        </div>

        <FormFooter
          onCancel={() => onOpenChange(false)}
          onSubmit={() => void handleSave()}
          submitLabel={editing ? "Save changes" : "Add expense"}
          confirms={form.valid}
          saving={busy}
          error={failed}
        />
      </DialogContent>
    </Dialog>
  );
}

function FileTile({
  label,
  required,
  optional,
  file,
  onChange,
}: {
  label: string;
  required?: boolean;
  optional?: boolean;
  file: File | null;
  onChange: (f: File | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  return (
    <div className="rounded-lg border border-dashed border-border bg-muted/20 p-2">
      <Label className="text-xs">
        {label}
        {required && <span aria-hidden="true" className="ml-0.5 text-destructive">*</span>}
        {optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
      </Label>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {file ? (
        <div className="mt-2 flex items-center gap-2">
          <img
            src={previewUrl}
            alt={label}
            className="h-14 w-14 rounded object-cover border border-border"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs">{file.name}</div>
            <button
              type="button"
              aria-label={`Remove ${label} photo`}
              className="text-xs text-destructive hover:underline"
              onClick={() => onChange(null)}
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          aria-label={`Add ${label} photo`}
          onClick={() => ref.current?.click()}
          className={cn(
            "mt-2 flex h-14 w-full items-center justify-center gap-2 rounded border border-border bg-card text-xs text-muted-foreground hover:bg-accent/5",
          )}
        >
          <Upload className="h-4 w-4" /> Upload / Capture
        </button>
      )}
    </div>
  );
}

