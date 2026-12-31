import { createFileRoute } from "@tanstack/react-router";
import { DeploymentsRegister } from "@/components/control-room/DeploymentsRegister";
import { PageHeader } from "@/components/PageHeader";
import { useCurrentPermissions } from "@/lib/rbac";

export const Route = createFileRoute("/admin/field-sense/deployments")({
  validateSearch: (s: Record<string, unknown>): { id?: string } => ({ id: typeof s.id === "string" && /^[0-9a-f-]{36}$/i.test(s.id) ? s.id : undefined }),
  head: () => ({ meta: [{ title: "Temporary deployments | Radiant" }] }),
  component: DeploymentsPage,
});
function DeploymentsPage() {
  const { id } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { isSuperAdmin, canExplicit, canSub } = useCurrentPermissions();
  return (
    <div className="space-y-4">
      <PageHeader title="Temporary deployments" description="Send somebody to a client that needs guards, and follow the answer." />
      <DeploymentsRegister openId={id} onOpenId={(x) => void navigate({ search: { id: x ?? undefined }, replace: true })} canSend={isSuperAdmin || (canExplicit("field_sense", "deployments") && canSub("field_sense", "deployments", "edit"))} />
    </div>
  );
}
