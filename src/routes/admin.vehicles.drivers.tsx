import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Phone, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { EmployeeAvatar } from "@/components/EmployeeAvatar";
import { EmployeePicker } from "@/components/EmployeePicker";
import { WorkTeamMap } from "@/components/WorkTeamMap";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch } from "@/lib/search-match";
import { TRANSPORT, TRIP_STATUS_LABEL, fetchDriversRegister, rupees, type DriverRegisterRow, type TripStatus } from "@/lib/transport";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/vehicles/drivers")({
  head: () => ({ meta: [{ title: "Drivers | Radiant Guard Services" }] }),
  component: DriversPage,
});

type Tab = "all" | "present" | "absent" | "trip";
const QK = ["transport", "drivers-register"] as const;
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");

function DriversPage() {
  const session = useHasSupabaseSession();
  const perms = useCurrentPermissions();
  const canEdit = perms.canSub("vehicles", "drivers", "edit");
  const [tab, setTab] = useSessionState<Tab>("admin.vehicles.drivers:tab", "all");
  const [search, setSearch] = useSessionState("admin.vehicles.drivers:search", "");
  const deferred = useDeferredValue(search);
  const [managing, setManaging] = useState(false);

  const regQ = useQuery({ queryKey: QK, enabled: session, queryFn: fetchDriversRegister, refetchInterval: 60_000 });
  const drivers = regQ.data?.drivers ?? [];
  const managers = regQ.data?.managers ?? [];
  const searched = drivers.filter((d) => matchesSearch(deferred, [d.full_name, d.employee_code, d.mobile, d.unit_name, ...d.managers.map((m) => m.full_name)]));
  const present = searched.filter((d) => d.present);
  const onTrip = searched.filter((d) => d.trip?.status === "started");
  const shown = tab === "present" ? present : tab === "absent" ? searched.filter((d) => !d.present) : tab === "trip" ? onTrip : searched;
  const owed = drivers.reduce((t, d) => t + Number(d.owed || 0), 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title={TRANSPORT.drivers}
        description="Who drives, who is present today, who is on a trip, and what the company owes them."
        crumbs={[{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.drivers }]}
        primaryAction={canEdit ? { label: "Manage team", icon: Users, onClick: () => setManaging(true) } : undefined}
        kpis={
          <>
            <PageStat label="Drivers" value={drivers.length.toLocaleString("en-IN")} onClick={() => setTab("all")} />
            <PageStat label="Present today" value={drivers.filter((d) => d.present).length.toLocaleString("en-IN")} onClick={() => setTab("present")} />
            <PageStat label="On a trip now" value={drivers.filter((d) => d.trip?.status === "started").length.toLocaleString("en-IN")} onClick={() => setTab("trip")} />
            <PageStat label="Money owed" value={rupees(owed)} sub="Approved, not yet paid back" />
          </>
        }
      />

      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="text-sm font-medium">{TRANSPORT.manager}</h2>
        {managers.length ? (
          <ul className="mt-2 flex flex-wrap gap-3">
            {managers.map((m) => (
              <li key={m.id} className="flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2 text-sm">
                <span><span className="font-medium">{m.full_name}</span><span className="block text-[12px] text-muted-foreground">{[m.designation, `${m.drivers} ${m.drivers === 1 ? "driver" : "drivers"}`].filter(Boolean).join(" · ")}</span></span>
                {m.mobile && <a href={`tel:${m.mobile}`} className="inline-flex items-center gap-1 text-primary"><Phone className="h-4 w-4" />{m.mobile}</a>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">No Transport Manager set yet.{canEdit ? " Use “Manage team” to choose one." : ""}</p>
        )}
      </section>

      <RegisterCard
        title="Drivers register"
        subtitle="Today’s attendance and trips update every minute."
        tabs={<RegisterTabs label="Driver view" value={tab} onChange={(v) => setTab(v as Tab)} items={[
          { value: "all", label: "All", count: searched.length },
          { value: "present", label: "Present", count: present.length },
          { value: "absent", label: "Absent", count: searched.length - present.length },
          { value: "trip", label: "On a trip", count: onTrip.length },
        ]} />}
        search={<RegisterSearch value={search} onChange={setSearch} placeholder="Search driver, code, phone or manager" />}
        count={`${shown.length.toLocaleString("en-IN")} ${shown.length === 1 ? "driver" : "drivers"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead><tr className="border-b border-border text-[12px] text-muted-foreground">
              {["Driver", TRANSPORT.manager, "Today", "Current trip", "Trips (30 days)", "To review / Owed"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}
            </tr></thead>
            <tbody>
              {shown.map((d) => <DriverRow key={d.id} d={d} />)}
              {shown.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{regQ.error ? "Drivers could not be loaded." : regQ.isLoading ? "Loading…" : "No drivers in this view."}</td></tr>}
            </tbody>
          </table>
        </div>
      </RegisterCard>

      <WorkTeamMap mode="transport" />

      {managing && <ManageTeamDialog drivers={drivers} onClose={() => setManaging(false)} />}
    </div>
  );
}

function DriverRow({ d }: { d: DriverRegisterRow }) {
  return (
    <tr className="border-t border-border hover:bg-secondary/60">
      <td data-label="Driver" className="px-4 py-3">
        <RegisterNameCell
          name={d.full_name}
          secondary={<>{d.employee_code ?? ""}{d.mobile && <> · <a href={`tel:${d.mobile}`} className="text-primary">{d.mobile}</a></>}</>}
          avatar={d.photo_thumb_url ? <EmployeeAvatar id={d.id} thumbUrl={d.photo_thumb_url} className="h-9 w-9" /> : undefined}
          avatarText={d.full_name}
        />
      </td>
      <td data-label={TRANSPORT.manager} className="px-4 py-3">{d.managers.map((m) => m.full_name).join(", ") || <span className="text-muted-foreground">Not set</span>}</td>
      <td data-label="Today" className="px-4 py-3 whitespace-nowrap">
        {d.present
          ? <Badge variant="outline" className="border-transparent bg-secondary text-foreground">Present{d.check_in_at ? ` · in ${time(d.check_in_at)}` : ""}{d.check_out_at ? ` · out ${time(d.check_out_at)}` : ""}</Badge>
          : <Badge variant="outline" className="text-muted-foreground">Absent</Badge>}
      </td>
      <td data-label="Current trip" className="px-4 py-3">
        {d.trip ? (
          <Link to="/admin/vehicles/trips" search={{ trip: d.trip.id }} className="hover:underline">
            → {d.trip.to_location || "—"}
            <span className="block text-[12px] text-muted-foreground">{[d.trip.vehicle_number, d.trip.start_time?.slice(0, 5), TRIP_STATUS_LABEL[d.trip.status as TripStatus] ?? d.trip.status].filter(Boolean).join(" · ")}</span>
          </Link>
        ) : <span className="text-muted-foreground">None</span>}
      </td>
      <td data-label="Trips (30 days)" className="px-4 py-3 tabular-nums">{d.trips_30d.toLocaleString("en-IN")}</td>
      <td data-label="To review / Owed" className="px-4 py-3 tabular-nums">
        <Link to="/admin/vehicles/expense-manager" className="hover:underline">
          {d.to_review ? `${d.to_review} to review` : "Nothing to review"}
          <span className={d.owed ? "block text-[12px] font-medium text-warning" : "block text-[12px] text-muted-foreground"}>{d.owed ? `Owed ${rupees(d.owed)}` : "Nothing owed"}</span>
        </Link>
      </td>
    </tr>
  );
}

function ManageTeamDialog({ drivers, onClose }: { drivers: DriverRegisterRow[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [managerId, setManagerId] = useState("");
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [search, setSearch] = useState("");
  const membersQ = useQuery({
    queryKey: ["transport", "team-members", managerId],
    enabled: !!managerId,
    queryFn: async () => {
      const { data, error } = await supabase.from("transport_team_members" as never).select("driver_id").eq("manager_id", managerId);
      if (error) throw error;
      return new Set(((data as unknown as Array<{ driver_id: string }>) ?? []).map((r) => r.driver_id));
    },
  });
  const current = membersQ.data ?? new Set<string>();
  const chosen = picked ?? current;
  const list = useMemo(() => drivers.filter((d) => d.id !== managerId && matchesSearch(search, [d.full_name, d.employee_code])), [drivers, managerId, search]);

  const save = useMutation({
    mutationFn: async () => {
      if (!managerId) throw new Error("Choose the Transport Manager");
      const add = [...chosen].filter((id) => !current.has(id));
      const remove = [...current].filter((id) => !chosen.has(id));
      if (add.length) {
        const { error } = await supabase.from("transport_team_members" as never).insert(add.map((driver_id) => ({ manager_id: managerId, driver_id })) as never);
        if (error) throw error;
      }
      if (remove.length) {
        const { error } = await supabase.from("transport_team_members" as never).delete().eq("manager_id", managerId).in("driver_id", remove);
        if (error) throw error;
      }
      return add.length + remove.length;
    },
    onSuccess: (n) => {
      toast.success(n ? "Team saved" : "No changes");
      void qc.invalidateQueries({ queryKey: QK });
      void qc.invalidateQueries({ queryKey: ["transport", "team-members"] });
      onClose();
    },
    onError: (e) => toast.error(errorText(e, "Could not save the team")),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage team</DialogTitle>
          <DialogDescription>Choose a Transport Manager, then tick the drivers who report to them.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label>{TRANSPORT.manager}</Label>
          <EmployeePicker value={managerId} onChange={(id) => { setManagerId(id ?? ""); setPicked(null); }} placeholder="Choose the manager" activeOnly />
        </div>
        {managerId && (
          <div className="grid gap-2">
            <Label>Drivers</Label>
            <input className="h-9 rounded-md border border-input bg-background px-3 text-sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search driver" />
            <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {list.map((d) => (
                <li key={d.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                    <Checkbox
                      checked={chosen.has(d.id)}
                      onCheckedChange={(v) => {
                        const next = new Set(chosen);
                        if (v) next.add(d.id); else next.delete(d.id);
                        setPicked(next);
                      }}
                    />
                    <span>{d.full_name}<span className="block text-[12px] text-muted-foreground">{[d.employee_code, d.unit_name].filter(Boolean).join(" · ")}</span></span>
                  </label>
                </li>
              ))}
              {list.length === 0 && <li className="p-3 text-sm text-muted-foreground">No drivers found.</li>}
            </ul>
            <p className="text-xs text-muted-foreground">{chosen.size} ticked. A driver can have more than one manager.</p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !managerId || membersQ.isLoading}>{save.isPending ? "Saving…" : "Save team"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
