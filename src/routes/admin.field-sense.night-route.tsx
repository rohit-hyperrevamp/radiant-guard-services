import { useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { NightRouteManager, nightOf } from "@/components/night/NightRouteManager";
import { NightRouteOfficer } from "@/components/night/NightRouteOfficer";
import { VisitRouteSwitch } from "@/components/night/VisitRouteSwitch";
import { useMyWorkday } from "@/lib/my-workday";
import { useCurrentPermissions } from "@/lib/rbac";
import { NIGHT_ROLES } from "@/lib/role-keys";

type Search = { date?: string; route?: string; night?: string };
const text = (v: unknown) => (typeof v === "string" ? v : undefined);

export const Route = createFileRoute("/admin/field-sense/night-route")({
  validateSearch: (s: Record<string, unknown>): Search => ({ date: /^\d{4}-\d{2}-\d{2}$/.test(String(s.date)) ? String(s.date) : undefined, route: text(s.route), night: text(s.night) }),
  head: () => ({ meta: [{ title: "Night route — Radiant Guard" }] }),
  component: NightRoutePage,
});

function NightRoutePage() {
  const { isLoading, isSuperAdmin, roleKey } = useCurrentPermissions();
  const navigate = useNavigate();
  const search = Route.useSearch();
  const me = useMyWorkday().data;
  const officer = !isSuperAdmin && roleKey === "field_officer";
  const manager = isSuperAdmin || (!!roleKey && NIGHT_ROLES.has(roleKey));
  useEffect(() => { if (!isLoading && !officer && !manager) void navigate({ to: "/admin/dashboard", replace: true }); }, [isLoading, officer, manager, navigate]);
  if (isLoading || (!officer && !manager)) return null;
  return (
    <div className="space-y-4">
      <PageHeader title={officer ? "My visits" : "Night route"} description={officer ? "Check each site, take a photo and give your feedback." : "Officers check each other's sites at night."} />
      {officer && <VisitRouteSwitch now="night" />}
      {officer ? (me?.candidate_id ? <NightRouteOfficer candidateId={me.candidate_id} name={me.full_name ?? "Field officer"} /> : null)
        : <NightRouteManager date={search.date ?? nightOf()} focus={search.route} onDate={(date) => void navigate({ to: "/admin/field-sense/night-route", search: { date }, replace: true })} />}
    </div>
  );
}
