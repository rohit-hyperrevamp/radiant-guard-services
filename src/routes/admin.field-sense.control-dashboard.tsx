import { createFileRoute } from "@tanstack/react-router";
import { ControlDashboard } from "@/components/control-room/ControlDashboard";
import { PageHeader } from "@/components/PageHeader";

export const Route = createFileRoute("/admin/field-sense/control-dashboard")({
  head: () => ({ meta: [{ title: "Control room dashboard | Radiant" }] }),
  component: () => (
    <div className="space-y-4">
      <PageHeader title="Control room" description="Who works today, temporary deployments and client visits." />
      <ControlDashboard />
    </div>
  ),
});
