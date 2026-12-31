import { createFileRoute } from "@tanstack/react-router";
import { MyDeployments } from "@/components/control-room/MyDeployments";
import { PageHeader } from "@/components/PageHeader";

export const Route = createFileRoute("/admin/deployment")({
  // `duty` = the alert a ringing phone opened; the full screen answers it.
  validateSearch: (s: Record<string, unknown>): { duty?: string } => ({ duty: typeof s.duty === "string" ? s.duty : undefined }),
  head: () => ({ meta: [{ title: "Control room alerts | Radiant" }] }),
  component: () => (
    <div className="space-y-4">
      <PageHeader title="Control room alerts" description="Clients the control room sent you to." />
      <MyDeployments />
    </div>
  ),
});
