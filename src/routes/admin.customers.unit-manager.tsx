import { statusRank, rankBySearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { ClientRecordDialog } from "@/components/ClientRecordView";
import { notifySaved } from "@/components/ConfirmProvider";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { MultiSelectFilter } from "@/components/MultiSelectFilter";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Download, Eye, MapPin, Plus, Warehouse } from "lucide-react";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { DeleteGuardButton } from "@/components/DeleteGuardButton";
import { csvDate, csvJoin, csvMapLink, csvStatus, csvYesNo, downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { logActivity } from "@/lib/activity-log";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useBranches, useCustomers, useStates, useUnits, type Unit } from "@/lib/admin-data";
import { CopyableId } from "@/components/CopyableId";
import { cn } from "@/lib/utils";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";
import { useCurrentPermissions } from "@/lib/rbac";
import { ROLE_KEYS } from "@/lib/role-keys";
import { errorText } from "@/lib/form-copy";
import { useSessionState } from "@/lib/use-session-state";
import { TemporaryClientsToggle } from "@/components/TemporaryClientsToggle";
import { pickTemporary, useTemporaryClientIds } from "@/lib/temporary-clients";
import { UnitFormDialog } from "@/components/clients/UnitFormDialog";


export const Route = createFileRoute("/admin/customers/unit-manager")({
  validateSearch: (search: Record<string, unknown>) => ({
    client: typeof search.client === "string" ? search.client : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Clients | Radiant Guard Services" },
      { name: "description", content: "Manage client locations, organization links, and deployment details." },
      { property: "og:title", content: "Clients | Radiant Guard Services" },
      { property: "og:description", content: "Manage client locations, organization links, and deployment details." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: UnitManagerPage,
});

function UnitManagerPage() {
  const { client } = Route.useSearch();
  const { units, addUnit, updateUnit, setUnitStatus, deleteUnit } = useUnits();
  const { branches } = useBranches();
  const { customers } = useCustomers();
  const { states } = useStates();
  const foScope = useOperationalUnitScope();
  const { roleKey, canSub } = useCurrentPermissions();
  const canEditClients = canSub("organizations", "unit_manager", "edit");
  const isHrExecutive = roleKey === ROLE_KEYS.HR_EXECUTIVE;

  // Field officers only ever see the clients they are mapped to.
  const scopedUnits = useMemo(
    () => (foScope.isScoped ? units.filter((u) => foScope.unitIds.has(u.id)) : units),
    [units, foScope.isScoped, foScope.unitIds],
  );
  const scopedCustomers = useMemo(
    () => (foScope.isScoped ? customers.filter((c) => foScope.customerIds.has(c.id)) : customers),
    [customers, foScope.isScoped, foScope.customerIds],
  );

  const [queryInput, setQuery] = useState(client ?? "");
  const query = useDeferredValue(queryInput);
  const [statusFilter, setStatusFilter] = useSessionState<string>("admin.customers.unit-manager:statusFilter", "active");
  const [orgFilter, setOrgFilter] = useSessionState<string[]>("admin.customers.unit-manager:orgFilter", []);
  const [stateFilter, setStateFilter] = useSessionState<string[]>("admin.customers.unit-manager:stateFilter", []);
  const [cityFilter, setCityFilter] = useSessionState<string[]>("admin.customers.unit-manager:cityFilter", []);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Unit | null>(null);
  // View = the shared read-only client record (Edit at its top right opens the same form).
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Unit | null>(null);
  const [statusChange, setStatusChange] = useState<{ unit: Unit; next: "active" | "inactive" } | null>(null);
  const [statusSaving, setStatusSaving] = useState(false);

  useEffect(() => {
    if (client) setQuery(client);
  }, [client]);

  const branchById = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const stateById = useMemo(() => new Map(states.map((s) => [s.id, s])), [states]);

  const [onlyTemporary, setOnlyTemporary] = useSessionState<boolean>("admin.customers.unit-manager:temporary", false);
  const temporaryIds = useTemporaryClientIds();
  const temporaryCount = useMemo(() => scopedUnits.filter((u) => temporaryIds.has(u.id)).length, [scopedUnits, temporaryIds]);
  const rows = useMemo(() => {
    const list = pickTemporary([...scopedUnits], onlyTemporary, temporaryIds, (u) => u.id)
      .map((u) => {
        const br = u.branchId ? branchById.get(u.branchId) : undefined;
        const stName = br ? stateById.get(br.stateId)?.name ?? "" : "";
        return {
          ...u,
          branchLabel: br ? `${br.code} – ${stName}` : "—",
          customerLabel: u.customerId ? customerById.get(u.customerId)?.name ?? "—" : "—",
          stateLabel: (u.clientState || u.billingState || "").trim(),
          cityLabel: (u.clientCity || u.billingCity || "").trim(),
        };
      })
      .sort((a, b) => {
        const r = statusRank(a.status) - statusRank(b.status);
        if (r) return r;
        const na = parseInt(a.code.replace(/\D/g, ""), 10) || 0;
        const nb = parseInt(b.code.replace(/\D/g, ""), 10) || 0;
        return na - nb;
      });
    const orgSet = new Set(orgFilter);
    const stateSet = new Set(stateFilter);
    const citySet = new Set(cityFilter);
    const filtered = list.filter((u) => {
      if (statusFilter !== "all" && u.status !== statusFilter) return false;
      if (orgSet.size && (!u.customerId || !orgSet.has(u.customerId))) return false;
      if (stateSet.size && !stateSet.has(u.stateLabel)) return false;
      if (citySet.size && !citySet.has(u.cityLabel)) return false;
      return true;
    });
    if (!query.trim()) return filtered;
    return rankBySearch(filtered, query, (u) => [
        u.code,
        u.name,
        u.aliasName,
        u.location,
        u.branchLabel,
        u.customerLabel,
        u.stateLabel,
        u.cityLabel,
        u.zone,
        u.branchSapCode,
      ], (u) => statusRank(u.status));
  }, [scopedUnits, branchById, customerById, stateById, query, statusFilter, orgFilter, stateFilter, cityFilter, onlyTemporary, temporaryIds]);

  const pg = usePagination(rows);

  const orgOptions = useMemo(
    () => [...scopedCustomers]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((customer) => ({ value: customer.id, label: customer.name })),
    [scopedCustomers],
  );

  // State / city come from the client's billing address, which is already
  // populated for almost every client.
  const unitsForSelectedOrganizations = useMemo(() => {
    const selected = new Set(orgFilter);
    return scopedUnits.filter((unit) => {
      if (statusFilter !== "all" && unit.status !== statusFilter) return false;
      if (selected.size && (!unit.customerId || !selected.has(unit.customerId))) return false;
      return true;
    });
  }, [scopedUnits, orgFilter, statusFilter]);

  const stateOptions = useMemo(() => {
    const set = new Set<string>();
    for (const u of unitsForSelectedOrganizations) {
      const st = (u.clientState || u.billingState || "").trim();
      if (st) set.add(st);
    }
    return [...set].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));
  }, [unitsForSelectedOrganizations]);

  const cityOptions = useMemo(() => {
    const picked = new Set(stateFilter);
    const set = new Set<string>();
    for (const u of unitsForSelectedOrganizations) {
      if (picked.size && !picked.has((u.clientState || u.billingState || "").trim())) continue;
      const ct = (u.clientCity || u.billingCity || "").trim();
      if (ct) set.add(ct);
    }
    return [...set].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));
  }, [unitsForSelectedOrganizations, stateFilter]);

  // Drop selections that are no longer possible for the current organisation/status/state.
  useEffect(() => {
    const ok = new Set(stateOptions.map((o) => o.value));
    setStateFilter((cur) => (cur.every((s) => ok.has(s)) ? cur : cur.filter((s) => ok.has(s))));
  }, [stateOptions]);
  useEffect(() => {
    const ok = new Set(cityOptions.map((o) => o.value));
    setCityFilter((cur) => (cur.every((s) => ok.has(s)) ? cur : cur.filter((s) => ok.has(s))));
  }, [cityOptions]);

  const activeCount = scopedUnits.filter((u) => u.status === "active").length;

  const exportClients = () =>
    downloadCsv(
      "units",
      rows.map((u) => ({
        unitCode: u.code,
        unitName: u.name,
        customer: u.customerLabel,
        branch: u.branchLabel,
        location: u.location,
        state: u.stateLabel,
        city: u.cityLabel,
        zone: u.zone,
        branchSapCode: u.branchSapCode,
        description: u.description,
        status: csvStatus(u.status),
        contractStartDate: csvDate(u.contractStartDate),
        contractEndDate: csvDate(u.contractEndDate),
        pan: u.panNumber,
        gstPayable: csvYesNo(u.gstPayable),
        gstType: u.gstType,
        gst: u.gstNumber,
        billingContact: csvJoin([u.billingSalutation, u.billingName], " "),
        billingAddress: csvJoin(
          [
            u.billingAddress1,
            u.billingAddress2,
            u.billingCity,
            u.billingDistrict,
            u.billingState,
            u.billingPincode,
            u.billingCountry,
          ],
        ),
        shippingSameAsBilling: csvYesNo(u.shippingSameAsBilling),
        shippingSameAsOrganisation: csvYesNo(u.shippingSameAsOrg),
        shippingContact: csvJoin([u.shippingSalutation, u.shippingName], " "),
        shippingAddress: csvJoin(
          [
            u.shippingAddress1,
            u.shippingAddress2,
            u.shippingCity,
            u.shippingDistrict,
            u.shippingState,
            u.shippingPincode,
            u.shippingCountry,
          ],
        ),
        reportingOfficers: csvJoin(
          u.reportingOfficers.map((officer) =>
            csvJoin(
              [
                officer.name,
                officer.isPrimary ? "Primary" : "Secondary",
                officer.isActive ? "Active" : "Inactive",
              ],
              " | ",
            ),
          ),
          " ; ",
        ),
        emergencyContact: csvJoin(
          [u.emergencyContactName, u.emergencyContactMobile],
          " | ",
        ),
        nearbyHospital: csvJoin(
          [u.nearbyHospitalName, u.nearbyHospitalMobile],
          " | ",
        ),
        ambulance: csvJoin([u.ambulanceName, u.ambulanceMobile], " | "),
        latitude: u.latitude,
        longitude: u.longitude,
        mapLink: csvMapLink(u.latitude, u.longitude),
      })),
      [
        { key: "unitCode", header: "Client code" },
        { key: "unitName", header: "Client name" },
        { key: "customer", header: "Organization" },
        { key: "branch", header: "Branch" },
        { key: "location", header: "Location" },
        { key: "state", header: "State" },
        { key: "city", header: "City" },
        { key: "zone", header: "Zone" },
        { key: "branchSapCode", header: "Branch SAP code" },
        { key: "description", header: "Description" },
        { key: "status", header: "Status" },
        { key: "contractStartDate", header: "Contract start" },
        { key: "contractEndDate", header: "Contract end" },
        { key: "pan", header: "PAN" },
        { key: "gstPayable", header: "GST payable" },
        { key: "gstType", header: "GST type" },
        { key: "gst", header: "GST" },
        { key: "billingContact", header: "Billing contact" },
        { key: "billingAddress", header: "Billing address" },
        { key: "shippingSameAsBilling", header: "Shipping same as billing" },
        { key: "shippingSameAsOrganisation", header: "Shipping same as organisation" },
        { key: "shippingContact", header: "Shipping contact" },
        { key: "shippingAddress", header: "Shipping / Deployment address" },
        { key: "reportingOfficers", header: "Reporting officers" },
        { key: "emergencyContact", header: "Emergency contact" },
        { key: "nearbyHospital", header: "Nearby hospital" },
        { key: "ambulance", header: "Ambulance" },
        { key: "latitude", header: "Latitude" },
        { key: "longitude", header: "Longitude" },
        { key: "mapLink", header: "Map link" },
      ],
    );
  const stateCount = new Set(scopedUnits.map((u) => (u.clientState || u.billingState || "").trim()).filter(Boolean)).size;

  return (
    <div>
      <PageHeader
        title="Clients"
        eyebrow="Organizations"
        icon={Warehouse}
        description="Track operational clients deployed across branches."
        crumbs={[{ label: "Organizations", to: "/admin/customers/customer-manager" }]}
        actions={
          !isHrExecutive ? (
            <>
              <Button
                variant="outline"
                className="rounded-full"
                onClick={exportClients}
                disabled={rows.length === 0}
              >
                <Download className="mr-1.5 h-4 w-4" />
                Export
              </Button>
              <Button
                className="rounded-full"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Add client
              </Button>
            </>
          ) : undefined
        }
        kpis={
          <>
            <PageStat label="Total clients" value={scopedUnits.length} icon={Warehouse} />
            <PageStat label="Active" value={activeCount} tone="accent" />
            <PageStat label="Inactive" value={scopedUnits.length - activeCount} tone="destructive" />
          </>
        }
      />

      <RegisterCard
        title="Client register"
        subtitle={`${scopedUnits.length.toLocaleString("en-IN")} clients · ${stateCount.toLocaleString("en-IN")} states`}
        tabs={
          <RegisterTabs
            label="Client status"
            value={statusFilter}
            onChange={setStatusFilter}
            items={[
              { value: "all", label: "All", count: scopedUnits.length },
              { value: "active", label: "Active", count: activeCount },
              { value: "inactive", label: "Inactive", count: scopedUnits.length - activeCount },
            ]}
          />
        }
        filters={
          <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <TemporaryClientsToggle on={onlyTemporary} count={temporaryCount} onChange={setOnlyTemporary} />
            <MultiSelectFilter
              options={orgOptions}
              selected={orgFilter}
              onChange={(next) => {
                setOrgFilter(next);
                const selectedOrganizations = new Set(next);
                const eligibleUnits = next.length === 0
                  ? scopedUnits
                  : scopedUnits.filter((unit) => unit.customerId && selectedOrganizations.has(unit.customerId));
                const eligibleStates = new Set(
                  eligibleUnits.map((unit) => (unit.clientState || unit.billingState || "").trim()).filter((value): value is string => Boolean(value)),
                );
                const nextStates = stateFilter.filter((state) => eligibleStates.has(state));
                setStateFilter(nextStates);
                const selectedStates = new Set(nextStates);
                const eligibleCities = new Set(
                  eligibleUnits
                    .filter((unit) => selectedStates.size === 0 || selectedStates.has((unit.clientState || unit.billingState || "").trim()))
                    .map((unit) => (unit.clientCity || unit.billingCity || "").trim())
                    .filter((value): value is string => Boolean(value)),
                );
                setCityFilter((current) => current.filter((city) => eligibleCities.has(city)));
              }}
              allLabel="All organizations"
              className="h-10 w-full shrink-0 rounded-full sm:w-auto sm:min-w-52"
            />
            <MultiSelectFilter
              options={stateOptions}
              selected={stateFilter}
              onChange={(next) => {
                setStateFilter(next);
                const selectedStates = new Set(next);
                const eligibleCities = new Set(
                  unitsForSelectedOrganizations
                    .filter((unit) => selectedStates.size === 0 || selectedStates.has((unit.clientState || unit.billingState || "").trim()))
                    .map((unit) => (unit.clientCity || unit.billingCity || "").trim())
                    .filter((value): value is string => Boolean(value)),
                );
                setCityFilter((current) => current.filter((city) => eligibleCities.has(city)));
              }}
              allLabel="All states"
              className="h-10 w-full shrink-0 rounded-full sm:w-auto sm:min-w-36"
            />
            <MultiSelectFilter
              options={cityOptions}
              selected={cityFilter}
              onChange={setCityFilter}
              allLabel="All cities"
              className="h-10 w-full shrink-0 rounded-full sm:w-auto sm:min-w-36"
            />
          </div>
        }
        search={
          <RegisterSearch
            value={queryInput}
            onChange={setQuery}
            placeholder="Search by code, name, branch, organization…"
          />
        }
        count={`${rows.length.toLocaleString("en-IN")} ${rows.length === 1 ? "client" : "clients"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-sm">
            <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3.5 font-medium">Client</th>
                <th className="px-5 py-3.5 font-medium">Location</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 text-right font-medium" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((u) => (
                <tr key={u.id} className="hover:bg-secondary/70">
                  <td data-label="Client" className="px-5 py-3">
                    <RegisterNameCell
                      name={u.name || u.code}
                      avatarText={u.name || u.code}
                      secondary={
                        <>
                          <CopyableId value={u.code} label="Client ID" className="text-[12px]" />
                          {u.customerLabel !== "—" ? ` · ${u.customerLabel}` : ""}
                        </>
                      }
                    />
                  </td>
                  <td data-label="Location" className="px-5 py-3 text-muted-foreground">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">
                        {[u.cityLabel, u.stateLabel].filter(Boolean).join(" · ") || "—"}
                      </span>
                      {(u.latitude != null && u.longitude != null) && (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${u.latitude},${u.longitude}`}
                          target="_blank"
                          rel="noreferrer"
                          className="cell-pill"
                          title="Open in Google Maps"
                        >
                          <MapPin className="h-3 w-3" />
                          <span>Map</span>
                        </a>
                      )}
                    </div>
                  </td>
                  <td data-label="Status" className="px-5 py-3">
                    {canEditClients ? (
                      <StatusSwitch
                        active={u.status === "active"}
                        label={u.code}
                        onRequest={(next) => setStatusChange({ unit: u, next })}
                      />
                    ) : (
                      <StatusBadge active={u.status === "active"} />
                    )}
                  </td>
                  <td data-label="Actions" className="px-5 py-3 text-right" data-col="actions">
                    <div className="inline-flex items-center gap-1">
                      <Button size="sm" variant="outline" className="h-8 rounded-full px-3 text-xs" onClick={() => setViewingId(u.id)} aria-label="View client">
                        <Eye className="mr-1.5 h-3.5 w-3.5" /> View
                      </Button>
                      {!isHrExecutive && <DeleteGuardButton
                        id={u.id}
                        entityLabel="unit"
                        checks={[
                          { table: "client_contracts", column: "unit_id", label: "client contracts" },
                          { table: "candidates", column: "unit_id", label: "candidates" },
                          { table: "candidate_units", column: "unit_id", label: "candidate links" },
                        ]}
                        onDelete={() => setDeleting(u)}
                      />}
                    </div>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    <Warehouse className="mx-auto mb-2 h-6 w-6 opacity-50" />
                    {units.length === 0
                      ? "No clients yet. Add your first client to get started."
                      : "No clients match your search."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <ClientRecordDialog unitId={viewingId} open={!!viewingId} onOpenChange={(o) => { if (!o) setViewingId(null); }} />

      <UnitFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
        units={units}
        onSubmit={async (data, opened) => {
          if (!canEditClients) return { error: "You do not have permission to change clients", id: null };
          const r = editing ? await updateUnit(editing.id, data, opened ?? editing) : await addUnit(data);
          if (!r.ok) return { error: r.error, id: null };
          void logActivity({ module: "Clients", action: editing ? "update" : "create", entityType: "units", entityId: editing?.id, entityLabel: String((data as Record<string, unknown>).code ?? (data as Record<string, unknown>).name ?? ""), details: data as Record<string, unknown> });
          void notifySaved({ title: "Saved", description: editing ? "Client updated" : "Client added" });
          return { error: null, id: editing ? editing.id : (("id" in r ? r.id : undefined) ?? null) };
        }}
      />

      <AlertDialog open={!!statusChange} onOpenChange={(o) => { if (!o && !statusSaving) setStatusChange(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{statusChange?.next === "active" ? "Activate client?" : "Make client inactive?"}</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-mono font-semibold text-foreground">{statusChange?.unit.code}</span>
              {statusChange?.unit.name ? <> – {statusChange.unit.name}</> : null}
              {statusChange?.next === "active"
                ? " will move to the Active list and appear again on attendance, payroll and invoices for the months its client contract covers."
                : " will move to the Inactive list and stop appearing on attendance, payroll and invoices. Saved records are kept, and you can activate it again at any time."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={statusSaving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={statusSaving}
              className={statusChange?.next === "inactive" ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : undefined}
              onClick={async (e) => {
                e.preventDefault();
                if (!statusChange || statusSaving) return;
                if (!canEditClients) { toast.error("You do not have permission to change clients"); return; }
                setStatusSaving(true);
                const { unit, next } = statusChange;
                const r = await setUnitStatus(unit.id, next, unit.code || unit.name);
                setStatusSaving(false);
                if (!r.ok) { toast.error(r.error); return; }
                setStatusChange(null);
                toast.success(`${unit.code} is now ${next === "active" ? "active" : "inactive"}`);
              }}
            >
              {statusSaving ? "Saving…" : statusChange?.next === "active" ? "Activate" : "Make inactive"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete client?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove <span className="font-mono font-semibold text-foreground">{deleting?.code}</span>
              {deleting?.name ? <> – {deleting.name}</> : null} from the directory.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try {
                  const _delId = deleting.id;
                  const _delLabel = String((deleting as Record<string, unknown>).name ?? (deleting as Record<string, unknown>).code ?? _delId);
                  await deleteUnit(_delId);
                  void logActivity({ module: "Clients", action: "delete", entityType: "units", entityId: _delId, entityLabel: _delLabel });
                  toast.success("Client deleted");
                  setDeleting(null);
                } catch (e) {
                  toast.error(errorText(e, "Delete failed"));
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** One-click Active / Inactive switch for the Clients list (asks for confirmation before saving). */
function StatusSwitch({ active, label, onRequest }: { active: boolean; label: string; onRequest: (next: "active" | "inactive") => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={active}
      aria-label={`${label}: ${active ? "active, click to make inactive" : "inactive, click to activate"}`}
      title={active ? "Click to make this client inactive" : "Click to activate this client"}
      onClick={() => onRequest(active ? "inactive" : "active")}
      className={cn(
        "group inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full py-1 pl-1 pr-3 text-[11px] font-semibold uppercase tracking-wider transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        active ? "bg-accent/15 text-accent hover:bg-accent/25" : "bg-rose-500/15 text-rose-700 dark:text-rose-300 hover:bg-rose-500/25",
      )}
    >
      <span className={cn("relative block h-4 w-7 min-w-7 shrink-0 rounded-full transition-colors", active ? "bg-accent" : "bg-rose-400/70")}>
        <span className={cn("absolute left-0 top-0.5 block h-3 w-3 rounded-full bg-white shadow transition-transform", active ? "translate-x-3.5" : "translate-x-0.5")} />
      </span>
      {active ? "active" : "inactive"}
    </button>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider",
        active ? "bg-accent/15 text-accent" : "bg-rose-500/15 text-rose-700 dark:text-rose-300",
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", active ? "bg-accent" : "bg-rose-500")} />
      {active ? "active" : "inactive"}
    </span>
  );
}
