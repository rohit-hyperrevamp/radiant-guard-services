import { createFileRoute } from "@tanstack/react-router";
import { ClientDesk } from "@/components/control-room/ClientDesk";
import { PageHeader } from "@/components/PageHeader";
import { useCurrentPermissions } from "@/lib/rbac";

export const Route = createFileRoute("/admin/field-sense/clients")({
  validateSearch: (s: Record<string, unknown>): { unit?: string } => ({ unit: typeof s.unit === "string" && /^[0-9a-f-]{36}$/i.test(s.unit) ? s.unit : undefined }),
  head: () => ({ meta: [{ title: "Client requests | Radiant" }] }),
  component: ClientRequestsPage,
});
function ClientRequestsPage() {
  const { unit } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { isSuperAdmin, canExplicit, canSub } = useCurrentPermissions();
  return (
    <div className="space-y-4">
      <PageHeader title="Client requests" description="A client calls or writes: find the client, then ask for a visit or for people." />
      <ClientDesk unit={unit} onUnit={(x) => void navigate({ search: { unit: x ?? undefined } })} canSend={isSuperAdmin || (canExplicit("field_sense", "deployments") && canSub("field_sense", "deployments", "edit"))} />
    </div>
  );
}
