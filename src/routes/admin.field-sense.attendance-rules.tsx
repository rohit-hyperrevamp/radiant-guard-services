import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { FieldSenseAdminGuard } from "@/components/FieldSenseAdminGuard";
import { PageHeader } from "@/components/PageHeader";
import { PresenceCheckSettingsSection } from "@/components/PresenceCheckSettings";
import { SiteLocationsSection } from "@/components/SiteLocationsSection";
import { OfficeNetworksSection } from "@/components/OfficeNetworksSection";
import { EmployeePicker } from "@/components/EmployeePicker";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { logActivity } from "@/lib/activity-log";
import { confirmAction } from "@/components/ConfirmProvider";
import { errorMessage, errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/field-sense/attendance-rules")({
  component: () => (
    <FieldSenseAdminGuard sub="day_patrol">
      <AttendanceRulesPage />
    </FieldSenseAdminGuard>
  ),
  head: () => ({
    meta: [
      { title: "Attendance Location Rules — Radiant Guard" },
      { name: "description", content: "Decide where each role or person may mark attendance: anywhere, their mapped site, or their home office." },
      { property: "og:title", content: "Attendance Location Rules" },
      { property: "og:description", content: "Decide where each role or person may mark attendance." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

type Mode = "anywhere" | "assigned_unit" | "home_unit";
const MODES: { value: Mode; label: string; hint: string }[] = [
  { value: "anywhere", label: "Anywhere", hint: "Any GPS location" },
  { value: "assigned_unit", label: "Mapped site only", hint: "Only at the client site(s) they are mapped to" },
  { value: "home_unit", label: "Home office only", hint: "Only at their home branch / office" },
];
const MODULE = "Attendance Location Rules";

/** They start duty anywhere, so their distance is the one for visits to a site. */
const VISIT_ROLES = ["field_officer", "operations_manager", "driver"];
type Policy = { role_key: string; mode: Mode; radius_m: number; capture_missing_coords: boolean; require_selfie: boolean; radar_track?: boolean; late_after?: string | null; visit_photo_required?: boolean; visit_checkout_at_site?: boolean; visit_signature_required?: boolean };
type Role = { key: string; name: string };
type Override = { candidate_id: string; mode: Mode; require_selfie: boolean | null; radar_track?: boolean | null; notes: string | null; updated_at: string };
type Cand = { id: string; full_name: string | null; employee_code: string | null; role_key: string | null };

function AttendanceRulesPage() {
  const qc = useQueryClient();

  const canEditQ = useQuery({
    queryKey: ["att-rules-can-edit"],
    queryFn: async () => {
      const { data } = await supabase.rpc("current_user_can_manage_attendance_location_rules" as never);
      return data === true;
    },
  });
  const canEdit = canEditQ.data === true;

  const rolesQ = useQuery({
    queryKey: ["att-rules-roles"],
    queryFn: async () => {
      const [r, p] = await Promise.all([
        supabase.from("roles").select("key, name").order("name"),
        supabase.from("attendance_location_policies" as never).select("*"),
      ]);
      if (r.error) throw r.error;
      if (p.error) throw p.error;
      const roles = (r.data ?? []) as Role[];
      const policies = (p.data ?? []) as Policy[];
      // Drivers sit under the Transport role but have their own rule (attendance_rule_key): give it a row too.
      if (policies.some((x) => x.role_key === "driver") && !roles.some((x) => x.key === "driver")) {
        roles.push({ key: "driver", name: "Driver" } as Role);
        roles.sort((a, b) => a.name.localeCompare(b.name));
      }
      return { roles, policies };
    },
  });

  const overridesQ = useQuery({
    queryKey: ["att-rules-overrides"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance_location_overrides" as never)
        .select("*")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      const rows = (data ?? []) as Override[];
      const ids = rows.map((r) => r.candidate_id);
      const cands: Record<string, Cand> = {};
      for (let i = 0; i < ids.length; i += 200) {
        const { data: c } = await supabase
          .from("candidates")
          .select("id, full_name, employee_code, role_key")
          .in("id", ids.slice(i, i + 200));
        for (const x of (c ?? []) as Cand[]) cands[x.id] = x;
      }
      return rows.map((r) => ({ ...r, cand: cands[r.candidate_id] ?? null }));
    },
  });

  const policyMap = useMemo(() => {
    const m: Record<string, Policy> = {};
    for (const p of rolesQ.data?.policies ?? []) m[p.role_key] = p;
    return m;
  }, [rolesQ.data]);

  const savePolicy = useMutation({
    mutationFn: async (p: Policy) => {
      const before = policyMap[p.role_key] ?? null;
      const { error } = await supabase
        .from("attendance_location_policies" as never)
        .upsert({ ...p, updated_at: new Date().toISOString() } as never, { onConflict: "role_key" });
      if (error) throw error;
      void logActivity({ module: MODULE, action: "update", entityType: "attendance_location_policies", entityLabel: p.role_key, before, after: p });
    },
    onSuccess: () => { toast.success("Rule saved"); void qc.invalidateQueries({ queryKey: ["att-rules-roles"] }); },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });

  const [pickId, setPickId] = useState("");
  const [pickMode, setPickMode] = useState<Mode>("anywhere");
  const saveOverride = useMutation({
    mutationFn: async ({ candidate_id, mode, require_selfie, radar_track }: { candidate_id: string; mode: Mode; require_selfie?: boolean | null; radar_track?: boolean | null }) => {
      const row: Record<string, unknown> = { candidate_id, mode, updated_at: new Date().toISOString() };
      if (require_selfie !== undefined) row.require_selfie = require_selfie;
      if (radar_track !== undefined) row.radar_track = radar_track;
      const { error } = await supabase
        .from("attendance_location_overrides" as never)
        .upsert(row as never, { onConflict: "candidate_id" });
      if (error) throw error;
      void logActivity({ module: MODULE, action: "update", entityType: "attendance_location_overrides", entityId: candidate_id, after: { mode, require_selfie, radar_track } });
    },
    onSuccess: () => { toast.success("Person rule saved"); setPickId(""); void qc.invalidateQueries({ queryKey: ["att-rules-overrides"] }); },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  const deleteOverride = useMutation({
    mutationFn: async (candidate_id: string) => {
      const { error } = await supabase.from("attendance_location_overrides" as never).delete().eq("candidate_id", candidate_id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: "attendance_location_overrides", entityId: candidate_id });
    },
    onSuccess: () => { toast.success("Person now follows the role rule"); void qc.invalidateQueries({ queryKey: ["att-rules-overrides"] }); },
    onError: (e: unknown) => toast.error(errorText(e, "Could not remove")),
  });

  // Drivers share the Transport role but follow their own line (attendance_rule_key).
  const roles = (rolesQ.data?.roles ?? []).flatMap((r) => (r.key === "transport" && policyMap.driver ? [{ key: "driver", name: "Drivers" }, { ...r, name: `${r.name} (office)` }] : [r]));
  const rolePg = usePagination(roles, 20);
  const overrides = overridesQ.data ?? [];
  const ovPg = usePagination(overrides, 20);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Location Rules"
        description="Where people may start and end duty (both are checked against the same site and distance). Sites without a saved location learn it from the first on-site check-in or client visit."
      />

      <section className="rounded-2xl border border-border/60 bg-card">
        <div className="border-b border-border/60 px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground">By role</h2>
          <p className="text-xs text-muted-foreground">Applies to everyone in the role unless a person rule is set below.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm max-md:block max-md:[&_tbody]:block max-md:[&_thead]:hidden">
            <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Where they can mark</th>
                <th className="px-3 py-2">Allowed distance (m)</th>
                <th className="px-3 py-2">Save new site locations</th>
                <th className="px-3 py-2">Face photo required</th>
                <th className="px-3 py-2" title="On: the place they started duty and live position (while Radiant is open) show on Radar">Show on Radar</th>
                <th className="px-3 py-2">Late after (IST)</th>
              </tr>
            </thead>
            <tbody>
              {rolePg.pageRows.map((r) => {
                const p: Policy = policyMap[r.key] ?? { role_key: r.key, mode: "home_unit", radius_m: 300, capture_missing_coords: true, require_selfie: r.key === "field_officer" || r.key === "guard", radar_track: r.key === "field_officer" || r.key === "guard" };
                const radarOn = p.radar_track ?? (r.key === "field_officer" || r.key === "guard");
                return (
                  <tr key={r.key} className="border-t border-border/50 max-md:block max-md:py-3">
                    <td className="px-3 py-2 font-medium text-foreground max-md:block max-md:text-[15px]">{r.name}</td>
                    <td data-label="Where they can mark" className="px-3 py-2 max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:before:text-[13px] max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]">
                      <Select value={p.mode} disabled={!canEdit} onValueChange={(v) => savePolicy.mutate({ ...p, mode: v as Mode })}>
                        <SelectTrigger className="h-9 w-44" aria-label={`Where ${r.name} can mark attendance`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </td>
                    <td data-label="Allowed distance (m)" className="px-3 py-2 max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:before:text-[13px] max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]">
                      <Input
                        type="number"
                        min={25}
                        max={5000}
                        defaultValue={p.radius_m}
                        disabled={!canEdit || (p.mode === "anywhere" && !VISIT_ROLES.includes(r.key))}
                        title={VISIT_ROLES.includes(r.key) ? "Used for client visits — duty itself may start anywhere" : undefined}
                        aria-label={`Allowed distance in metres for ${r.name}`}
                        className="h-9 w-24"
                        onBlur={(e) => {
                          const v = Math.round(Number(e.target.value));
                          if (!Number.isFinite(v) || v === p.radius_m) return;
                          if (v < 25 || v > 5000) { toast.error("Use 25 to 5000 m"); return; }
                          savePolicy.mutate({ ...p, radius_m: v });
                        }}
                      />
                    </td>
                    <td data-label="Save new site locations" className="px-3 py-2 max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:before:text-[13px] max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]">
                      <Switch
                        aria-label={`Save new site locations for ${r.name}`}
                        checked={p.capture_missing_coords}
                        disabled={!canEdit}
                        onCheckedChange={(v) => savePolicy.mutate({ ...p, capture_missing_coords: v })}
                      />
                    </td>
                    <td data-label="Face photo required" className="px-3 py-2 max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:before:text-[13px] max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]">
                      <Switch
                        aria-label={`Face photo required for ${r.name}`}
                        checked={p.require_selfie}
                        disabled={!canEdit}
                        onCheckedChange={(v) => savePolicy.mutate({ ...p, require_selfie: v })}
                      />
                    </td>
                    <td data-label="Show on Radar" className="px-3 py-2 max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:before:text-[13px] max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]">
                      <Switch
                        aria-label={`Show ${r.name} on Radar`}
                        checked={radarOn}
                        disabled={!canEdit}
                        onCheckedChange={(v) => savePolicy.mutate({ ...p, radar_track: v })}
                      />
                    </td>
                    <td data-label="Late after (IST)" className="px-3 py-2 max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:before:text-[13px] max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]">
                      {/* Log in after this time shows as Late on Staff Attendance; empty = not tracked. */}
                      <Input
                        type="time"
                        defaultValue={(p.late_after ?? "").slice(0, 5)}
                        disabled={!canEdit}
                        aria-label={`Late after time for ${r.name}`}
                        className="h-9 w-28"
                        onBlur={(e) => {
                          const v = e.target.value || null;
                          if (v === ((p.late_after ?? "").slice(0, 5) || null)) return;
                          savePolicy.mutate({ ...p, late_after: v });
                        }}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <DataPagination {...rolePg} label="roles" />
      </section>

      {policyMap.field_officer && (
        <section className="rounded-2xl border border-border/60 bg-card">
          <div className="border-b border-border/60 px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">Client visits (field officers)</h2>
            <p className="text-xs text-muted-foreground">
              A field officer starts duty from anywhere. Each visit starts within {policyMap.field_officer.radius_m} m of the client (or the
              site's own distance) and ends with a rating and notes.
            </p>
          </div>
          {(
            [
              ["visit_photo_required", "Photo at the client to finish a visit", "Camera only; name, place and time are written on it"],
              ["visit_signature_required", "Signature after a client meeting", "The person met signs on the phone; site visits need no signature"],
              ["visit_checkout_at_site", "Finish the visit only at the client", "The same distance is checked again at the end"],
            ] as const
          ).map(([key, label, hint]) => (
            <label key={key} className="flex items-center justify-between gap-4 border-b border-border/50 px-4 py-3 last:border-0">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{label}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </span>
              <Switch
                aria-label={label}
                checked={policyMap.field_officer[key] !== false}
                disabled={!canEdit}
                onCheckedChange={(v) => savePolicy.mutate({ ...policyMap.field_officer, [key]: v })}
              />
            </label>
          ))}
        </section>
      )}

      <SiteLocationsSection canEdit={canEdit} defaultRadius={policyMap.guard?.radius_m ?? 300} />

      <section className="rounded-2xl border border-border/60 bg-card">
        <div className="border-b border-border/60 px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground">By person</h2>
          <p className="text-xs text-muted-foreground">Exceptions for specific employees. Overrides their role rule.</p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3">
            <div className="min-w-64 flex-1"><EmployeePicker value={pickId} onChange={setPickId} placeholder="Search employee by name or ID" /></div>
            <Select value={pickMode} onValueChange={(v) => setPickMode(v as Mode)}>
              <SelectTrigger className="h-9 w-56" aria-label="Where this person can mark attendance"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button disabled={!pickId || saveOverride.isPending} onClick={() => saveOverride.mutate({ candidate_id: pickId, mode: pickMode })}>
              Add rule
            </Button>
          </div>
        )}
        {overrides.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">No person rules. Everyone follows their role rule.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2">Employee</th>
                  <th className="px-4 py-2">Where they can mark</th>
                  <th className="px-4 py-2">Face photo</th>
                  <th className="px-4 py-2">Show on Radar</th>
                  <th className="px-4 py-2 w-16" />
                </tr>
              </thead>
              <tbody>
                {ovPg.pageRows.map((o) => (
                  <tr key={o.candidate_id} className="border-t border-border/50">
                    <td className="px-4 py-2">
                      <div className="font-medium text-foreground">{o.cand?.full_name ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">{o.cand?.employee_code ?? ""}</div>
                    </td>
                    <td className="px-4 py-2">
                      <Select value={o.mode} disabled={!canEdit} onValueChange={(v) => saveOverride.mutate({ candidate_id: o.candidate_id, mode: v as Mode })}>
                        <SelectTrigger className="h-9 w-56" aria-label={`Where ${o.cand?.full_name ?? "this person"} can mark attendance`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-4 py-2">
                      <Select
                        value={o.require_selfie === null || o.require_selfie === undefined ? "default" : o.require_selfie ? "yes" : "no"}
                        disabled={!canEdit}
                        onValueChange={(v) =>
                          saveOverride.mutate({ candidate_id: o.candidate_id, mode: o.mode, require_selfie: v === "default" ? null : v === "yes" })
                        }
                      >
                        <SelectTrigger className="h-9 w-44" aria-label={`Face photo for ${o.cand?.full_name ?? "this person"}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="default">Role default</SelectItem>
                          <SelectItem value="yes">Required</SelectItem>
                          <SelectItem value="no">Not required</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-4 py-2">
                      <Select
                        value={o.radar_track === null || o.radar_track === undefined ? "default" : o.radar_track ? "yes" : "no"}
                        disabled={!canEdit}
                        onValueChange={(v) =>
                          saveOverride.mutate({ candidate_id: o.candidate_id, mode: o.mode, radar_track: v === "default" ? null : v === "yes" })
                        }
                      >
                        <SelectTrigger className="h-9 w-44" aria-label={`Show ${o.cand?.full_name ?? "this person"} on Radar`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="default">Role default</SelectItem>
                          <SelectItem value="yes">Show</SelectItem>
                          <SelectItem value="no">Hide</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-4 py-2">
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove rule for ${o.cand?.full_name ?? "this person"}`}
                          disabled={deleteOverride.isPending}
                          onClick={async () => {
                            const ok = await confirmAction({
                              title: "Remove this person rule?",
                              description: `${o.cand?.full_name ?? "This person"} will follow their role rule again.`,
                              confirmText: "Remove rule",
                              cancelText: "Keep rule",
                              destructive: true,
                            });
                            if (ok) deleteOverride.mutate(o.candidate_id);
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <DataPagination {...ovPg} label="people" />
      </section>

      <OfficeNetworksSection canEdit={canEdit} />

      <PresenceCheckSettingsSection />
    </div>
  );
}
