import { createFileRoute, Outlet, useLocation } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { InventoryOwnerDashboard } from "@/components/inventory/InventoryOwnerDashboard";
import { FieldOfficerInventoryDashboard } from "@/components/FieldOfficerInventoryDashboard";
import { useCurrentUserRole } from "@/lib/use-current-user-role";

export const Route = createFileRoute("/admin/inventory")({
  component: InventoryLayout,
});

function InventoryLayout() {
  const location = useLocation();
  const isHub = location.pathname === "/admin/inventory" || location.pathname === "/admin/inventory/";
  if (!isHub) return <Outlet />;
  return <InventoryDashboard />;
}

function InventoryDashboard() {
  const role = useCurrentUserRole();
  if (role.isLoading) return <div className="min-h-[40vh] animate-pulse rounded-2xl bg-muted" />;
  if (role.isFieldOfficer) return <FieldOfficerInventoryDashboard />;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Uniform Command Center"
        description="Order, send, hand over and take back uniforms."
        crumbs={[{ label: "Uniform Manager" }]}
      />
      <InventoryOwnerDashboard />
    </div>
  );
}
