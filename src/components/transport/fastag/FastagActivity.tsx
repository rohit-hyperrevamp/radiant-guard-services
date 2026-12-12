// FASTag page tabs 2 and 3: the toll / recharge log (from drivers' toll-message
// screenshots) and drivers' recharge requests (Acknowledge → Recharged).
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, Image as ImageIcon, Plus, X, IndianRupee } from "lucide-react";
import { downloadCsv } from "@/lib/csv-export";
import { proofExportChoice } from "@/lib/transport-history-pdf";
import { useCurrentPermissions } from "@/lib/rbac";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { RegisterCard, RegisterNameCell, RegisterSearch, RowActionsMenu } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { matchesSearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { fmtDate } from "@/lib/vehicle-helpers";
import { cn } from "@/lib/utils";
import { fastagRechargeAction, logFastagToll, openTransportFile, rupees, uploadTransportFile } from "@/lib/transport";
import { errorText } from "@/lib/form-copy";

type VehicleLite = { id: string; vehicle_number: string };
type Person = { full_name: string; employee_code: string | null } | null;

export const FASTAG_LOG_QK = ["admin", "fastag-transactions"] as const;
export const FASTAG_REQUESTS_QK = ["admin", "fastag-recharge-requests"] as const;

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

type Txn = {
  id: string; vehicle_id: string; kind: "toll" | "recharge"; amount: number; happened_at: string; toll_plaza: string;
  balance_after: number | null; screenshot_path: string; reference: string; submitter: Person;
};

export function FastagLogTab({ tabs, vehicles, canEdit }: { tabs: ReactNode; vehicles: VehicleLite[]; canEdit: boolean }) {
  const qc = useQueryClient();
  const vMap = useMemo(() => new Map(vehicles.map((v) => [v.id, v.vehicle_number])), [vehicles]);
  const [q, setQ] = useSessionState("admin.vehicles.fastags:logQuery", "");
  const [kind, setKind] = useSessionState<string>("admin.vehicles.fastags:logKind", "all");
  const [vehicle, setVehicle] = useSessionState<string>("admin.vehicles.fastags:logVehicle", "all");
  const deferred = useDeferredValue(q);
  const [addOpen, setAddOpen] = useState(false);
  const logQ = useQuery({
    queryKey: FASTAG_LOG_QK,
    queryFn: async (): Promise<Txn[]> => {
      const { data, error } = await supabase
        .from("fastag_transactions" as never)
        .select("id,vehicle_id,kind,amount,happened_at,toll_plaza,balance_after,screenshot_path,reference,submitter:candidates!submitted_by(full_name,employee_code)")
        .order("happened_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return ((data ?? []) as unknown as Txn[]).map((t) => ({ ...t, amount: Number(t.amount), balance_after: t.balance_after == null ? null : Number(t.balance_after) }));
    },
  });
  const rows = useMemo(() => (logQ.data ?? []).filter((t) =>
    (kind === "all" || t.kind === kind) && (vehicle === "all" || t.vehicle_id === vehicle) &&
    matchesSearch(deferred, [vMap.get(t.vehicle_id), t.toll_plaza, t.reference, t.submitter?.full_name, t.submitter?.employee_code])), [logQ.data, kind, vehicle, deferred, vMap]);
  const pg = usePagination(rows, 50);
  const tolls = rows.filter((t) => t.kind === "toll").reduce((s, t) => s + t.amount, 0);
  const canExport = useCurrentPermissions().canExport("vehicles");
  const exportLog = () => downloadCsv("fastag-tolls-and-recharges", rows.map((t) => ({
    vehicle: vMap.get(t.vehicle_id) ?? "", kind: t.kind === "toll" ? "Toll" : "Recharge", amount: t.amount, when: when(t.happened_at),
    toll_plaza: t.toll_plaza, balance_after: t.balance_after ?? "", by: t.submitter?.full_name ?? "", reference: t.reference,
  })), [
    { key: "vehicle", header: "Vehicle" }, { key: "kind", header: "What" }, { key: "amount", header: "Amount" }, { key: "when", header: "When" },
    { key: "toll_plaza", header: "Toll plaza" }, { key: "balance_after", header: "Balance after" }, { key: "by", header: "By" }, { key: "reference", header: "Reference" },
  ], proofExportChoice({
    title: "FASTag tolls & recharges", subtitle: `${rows.length} entries`, fileBase: "fastag-tolls-and-recharges",
    head: ["Vehicle", "What", "Amount", "When", "Toll plaza / ref", "Balance after", "By"],
    rows: () => rows.map((t) => {
      const vn = vMap.get(t.vehicle_id) ?? "-";
      return {
        cells: [vn, t.kind === "toll" ? "Toll" : "Recharge", rupees(t.amount), when(t.happened_at), t.toll_plaza || t.reference || "-", t.balance_after == null ? "-" : rupees(t.balance_after), t.submitter?.full_name ?? "-"],
        caption: `${vn} · ${t.kind === "toll" ? "Toll" : "Recharge"} ${rupees(t.amount)} · ${when(t.happened_at)}`,
        proofs: t.screenshot_path ? [{ label: "Screenshot", value: t.screenshot_path }] : [],
      };
    }),
  }));
  return (
    <>
      <RegisterCard
        title="Tolls & recharges"
        subtitle={`Tolls ${rupees(tolls)} · recharges ${rupees(rows.filter((t) => t.kind === "recharge").reduce((s, t) => s + t.amount, 0))} in this view`}
        tabs={tabs}
        actions={(canEdit || canExport) ? (
          <div className="flex flex-wrap gap-2">
            {canExport && <Button variant="outline" className="rounded-full" disabled={rows.length === 0} onClick={exportLog}><Download className="mr-1.5 h-4 w-4" />Export</Button>}
            {canEdit && <Button className="rounded-full" onClick={() => setAddOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Add toll</Button>}
          </div>
        ) : undefined}
        filters={
          <div className="flex flex-wrap gap-2">
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-40" aria-label="Kind"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tolls and recharges</SelectItem>
                <SelectItem value="toll">Tolls only</SelectItem>
                <SelectItem value="recharge">Recharges only</SelectItem>
              </SelectContent>
            </Select>
            <Select value={vehicle} onValueChange={setVehicle}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Vehicle"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All vehicles</SelectItem>
                {vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.vehicle_number}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search vehicle, toll plaza, driver" />}
        count={`${rows.length.toLocaleString("en-IN")} ${rows.length === 1 ? "entry" : "entries"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Vehicle", "What", "Amount", "When", "Balance after", "By", "Screenshot"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {pg.pageRows.map((t) => (
                <tr key={t.id} className="border-t border-border hover:bg-secondary/60">
                  <td data-label="Vehicle" className="px-4 py-3"><RegisterNameCell name={vMap.get(t.vehicle_id) ?? "—"} secondary={t.toll_plaza || t.reference || undefined} /></td>
                  <td data-label="What" className="px-4 py-3"><Badge variant="secondary" className={cn("font-normal", t.kind === "recharge" && "bg-success/15 text-success")}>{t.kind === "toll" ? "Toll" : "Recharge"}</Badge></td>
                  <td data-label="Amount" className="whitespace-nowrap px-4 py-3 tabular-nums">{t.kind === "toll" ? "−" : "+"}{rupees(t.amount)}</td>
                  <td data-label="When" className="whitespace-nowrap px-4 py-3">{when(t.happened_at)}</td>
                  <td data-label="Balance after" className="whitespace-nowrap px-4 py-3 tabular-nums">{t.balance_after == null ? "—" : rupees(t.balance_after)}</td>
                  <td data-label="By" className="px-4 py-3">{t.submitter?.full_name ?? (t.kind === "recharge" ? "Transport Manager" : "Office")}</td>
                  <td data-label="Screenshot" className="px-4 py-3">
                    {t.screenshot_path ? (
                      <Button size="sm" variant="outline" className="h-8 rounded-full px-2.5 text-[12px]" onClick={() => void openTransportFile(t.screenshot_path, "Toll screenshot").catch(() => toast.error("Screenshot could not be opened"))}>
                        <ImageIcon className="mr-1 h-3.5 w-3.5" /> View
                      </Button>
                    ) : <span className="text-[12px] text-muted-foreground">—</span>}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{logQ.isLoading ? "Loading…" : logQ.error ? "The log could not be loaded." : "No tolls or recharges yet."}</td></tr>}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>
      <AddTollDialog open={addOpen} onOpenChange={setAddOpen} vehicles={vehicles} onSaved={() => { void qc.invalidateQueries({ queryKey: FASTAG_LOG_QK }); void qc.invalidateQueries({ queryKey: ["admin", "vehicle_fastags"] }); }} />
    </>
  );
}

function AddTollDialog({ open, onOpenChange, vehicles, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; vehicles: VehicleLite[]; onSaved: () => void }) {
  const [vehicleId, setVehicleId] = useState("");
  const [amount, setAmount] = useState("");
  const [at, setAt] = useState("");
  const [plaza, setPlaza] = useState("");
  const [balance, setBalance] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setVehicleId(""); setAmount(""); setPlaza(""); setBalance(""); setFile(null);
    const now = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 16);
    setAt(now);
  }, [open]);
  const save = async () => {
    if (!vehicleId) return toast.error("Choose the vehicle");
    if (!(Number(amount) > 0)) return toast.error("Enter the toll amount");
    setBusy(true);
    try {
      const shot = file ? await uploadTransportFile(file, "toll", { kind: "vehicle", vehicleId, folder: "fastag" }) : "";
      await logFastagToll({
        vehicle_id: vehicleId, amount: Number(amount), toll_plaza: plaza.trim(),
        happened_at: at ? new Date(`${at}:00+05:30`).toISOString() : null,
        balance_after: balance.trim() ? Number(balance) : null, screenshot_path: shot,
      });
      toast.success("Toll added");
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, "Toll could not be saved"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add toll</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label>Vehicle</Label>
            <Select value={vehicleId} onValueChange={setVehicleId}>
              <SelectTrigger><SelectValue placeholder="Choose vehicle" /></SelectTrigger>
              <SelectContent>{vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.vehicle_number}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label htmlFor="toll-amt">Amount (₹)</Label><Input id="toll-amt" inputMode="decimal" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div><Label htmlFor="toll-at">Time</Label><Input id="toll-at" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></div>
          <div><Label htmlFor="toll-plaza">Toll plaza (optional)</Label><Input id="toll-plaza" value={plaza} onChange={(e) => setPlaza(e.target.value)} /></div>
          <div><Label htmlFor="toll-bal">Balance in message (optional)</Label><Input id="toll-bal" inputMode="decimal" type="number" value={balance} onChange={(e) => setBalance(e.target.value)} /></div>
          <div className="sm:col-span-2"><Label htmlFor="toll-shot">Screenshot (optional)</Label><Input id="toll-shot" type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save toll"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type RechargeRequest = {
  id: string; vehicle_id: string; balance_seen: number | null; note: string; status: "requested" | "acknowledged" | "recharged" | "cancelled";
  acknowledged_at: string | null; recharged_amount: number | null; recharged_reference: string; recharged_at: string | null; created_at: string;
  requester: Person;
};
const REQUEST_LABEL: Record<RechargeRequest["status"], string> = { requested: "New", acknowledged: "Seen", recharged: "Recharged", cancelled: "Not needed" };
const REQUEST_TONE: Record<RechargeRequest["status"], string> = {
  requested: "bg-warning/15 text-warning", acknowledged: "bg-accent/15 text-accent", recharged: "bg-success/15 text-success", cancelled: "bg-secondary text-muted-foreground",
};

export function useOpenRechargeCount(enabled: boolean) {
  return useQuery({
    queryKey: [...FASTAG_REQUESTS_QK, "open-count"],
    enabled,
    queryFn: async () => {
      const { count, error } = await supabase.from("fastag_recharge_requests" as never).select("id", { count: "exact", head: true }).in("status", ["requested", "acknowledged"]);
      if (error) throw error;
      return count ?? 0;
    },
  });
}

export function FastagRequestsTab({ tabs, vehicles, canEdit, highlightId }: { tabs: ReactNode; vehicles: VehicleLite[]; canEdit: boolean; highlightId?: string }) {
  const qc = useQueryClient();
  const vMap = useMemo(() => new Map(vehicles.map((v) => [v.id, v.vehicle_number])), [vehicles]);
  const [show, setShow] = useSessionState<string>("admin.vehicles.fastags:requestsShow", "open");
  const [q, setQ] = useSessionState("admin.vehicles.fastags:requestsQuery", "");
  const deferred = useDeferredValue(q);
  const [recharging, setRecharging] = useState<RechargeRequest | null>(null);
  useEffect(() => { if (highlightId) setShow("all"); }, [highlightId, setShow]);
  const reqQ = useQuery({
    queryKey: FASTAG_REQUESTS_QK,
    queryFn: async (): Promise<RechargeRequest[]> => {
      const { data, error } = await supabase
        .from("fastag_recharge_requests" as never)
        .select("id,vehicle_id,balance_seen,note,status,acknowledged_at,recharged_amount,recharged_reference,recharged_at,created_at,requester:candidates!requested_by(full_name,employee_code)")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as unknown as RechargeRequest[];
    },
  });
  const act = useMutation({
    mutationFn: (v: { id: string; action: "acknowledge" | "recharged" | "cancel"; amount?: number | null; reference?: string }) =>
      fastagRechargeAction(v.id, v.action, v.amount ?? null, v.reference ?? ""),
    onSuccess: (_r, v) => {
      toast.success(v.action === "acknowledge" ? "Marked as seen — the driver is told" : v.action === "recharged" ? "Recharge saved — the driver is told and the expense is recorded" : "Request closed");
      setRecharging(null);
      for (const k of [FASTAG_REQUESTS_QK, FASTAG_LOG_QK, ["admin", "vehicle_fastags"], ["admin", "vehicle-expense-entries"]]) void qc.invalidateQueries({ queryKey: k });
    },
    onError: (e) => toast.error(errorText(e, "Could not update the request")),
  });
  const rows = useMemo(() => (reqQ.data ?? []).filter((r) =>
    (show === "all" || (show === "open" ? r.status === "requested" || r.status === "acknowledged" : r.status === show)) &&
    matchesSearch(deferred, [vMap.get(r.vehicle_id), r.requester?.full_name, r.requester?.employee_code, r.note, r.recharged_reference])), [reqQ.data, show, deferred, vMap]);
  useEffect(() => {
    if (!highlightId || !rows.some((r) => r.id === highlightId)) return;
    const t = window.setTimeout(() => document.getElementById(`recharge-${highlightId}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 250);
    return () => window.clearTimeout(t);
  }, [highlightId, rows]);
  return (
    <>
      <RegisterCard
        title="Recharge requests"
        subtitle="Drivers ask from their phone when the FASTag balance is low. Mark it seen, then recharged with the amount and reference."
        tabs={tabs}
        filters={
          <Select value={show} onValueChange={setShow}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Show"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="recharged">Recharged</SelectItem>
              <SelectItem value="cancelled">Not needed</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search vehicle or driver" />}
        count={`${rows.length.toLocaleString("en-IN")} ${rows.length === 1 ? "request" : "requests"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Vehicle", "Asked by", "Asked on", "Balance seen", "Status"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}
                <th className="px-4 py-3" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const open = r.status === "requested" || r.status === "acknowledged";
                return (
                  <tr key={r.id} id={`recharge-${r.id}`} className={cn("border-t border-border hover:bg-secondary/60", highlightId === r.id && "bg-accent/10 ring-2 ring-inset ring-accent")}>
                    <td data-label="Vehicle" className="px-4 py-3"><RegisterNameCell name={vMap.get(r.vehicle_id) ?? "—"} secondary={r.note || undefined} /></td>
                    <td data-label="Asked by" className="px-4 py-3">{r.requester?.full_name ?? "—"}<div className="text-[12px] text-muted-foreground">{r.requester?.employee_code ?? ""}</div></td>
                    <td data-label="Asked on" className="whitespace-nowrap px-4 py-3">{when(r.created_at)}</td>
                    <td data-label="Balance seen" className="whitespace-nowrap px-4 py-3 tabular-nums">{r.balance_seen == null ? "—" : rupees(r.balance_seen)}</td>
                    <td data-label="Status" className="px-4 py-3">
                      <Badge variant="secondary" className={cn("font-normal", REQUEST_TONE[r.status])}>{REQUEST_LABEL[r.status]}</Badge>
                      {r.status === "recharged" && <div className="mt-1 text-[12px] text-muted-foreground">{rupees(r.recharged_amount)} · {r.recharged_reference} · {fmtDate(r.recharged_at)}</div>}
                    </td>
                    <td data-label="Actions" data-col="actions" className="px-4 py-3 text-right">
                      {canEdit && open && (
                        <div className="flex items-center justify-end gap-1">
                          {r.status === "requested"
                            ? <Button size="sm" variant="outline" className="rounded-full" disabled={act.isPending} onClick={() => act.mutate({ id: r.id, action: "acknowledge" })}><Check className="mr-1 h-4 w-4" />Acknowledge</Button>
                            : <Button size="sm" className="rounded-full" disabled={act.isPending} onClick={() => setRecharging(r)}><IndianRupee className="mr-1 h-4 w-4" />Mark recharged</Button>}
                          <RowActionsMenu actions={[
                            { label: "Mark recharged", icon: IndianRupee, hidden: r.status !== "requested", onClick: () => setRecharging(r) },
                            { label: "Not needed", icon: X, destructive: true, onClick: () => act.mutate({ id: r.id, action: "cancel" }) },
                          ]} />
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{reqQ.isLoading ? "Loading…" : reqQ.error ? "Requests could not be loaded." : "No recharge requests here."}</td></tr>}
            </tbody>
          </table>
        </div>
      </RegisterCard>
      <RechargeDialog request={recharging} vehicle={recharging ? vMap.get(recharging.vehicle_id) ?? "" : ""} busy={act.isPending}
        onClose={() => setRecharging(null)} onSubmit={(amount, reference) => recharging && act.mutate({ id: recharging.id, action: "recharged", amount, reference })} />
    </>
  );
}

function RechargeDialog({ request, vehicle, busy, onClose, onSubmit }: {
  request: RechargeRequest | null; vehicle: string; busy: boolean; onClose: () => void; onSubmit: (amount: number, reference: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  useEffect(() => { if (request) { setAmount(""); setReference(""); } }, [request]);
  const ok = Number(amount) > 0 && reference.trim().length > 0;
  return (
    <Dialog open={!!request} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Recharged · {vehicle}</DialogTitle></DialogHeader>
        <div className="grid gap-3">
          <div><Label htmlFor="rc-amt">Amount added (₹)</Label><Input id="rc-amt" type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div><Label htmlFor="rc-ref">Payment / transaction reference</Label><Input id="rc-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / transaction ID" /></div>
          <p className="text-[13px] text-muted-foreground">The balance goes up, the recharge is saved under Fuel &amp; Expenses as FASTag, and the driver is told.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button disabled={busy || !ok} onClick={() => onSubmit(Number(amount), reference.trim())}>{busy ? "Saving…" : "Save recharge"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
