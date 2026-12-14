// Sales › Clients › one client — the same view the Clients list opens as a pop-up (ClientView).
import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { ClientView } from "@/components/sales/ClientView";

export const Route = createFileRoute("/admin/sales/clients/$unitId")({
  head: () => ({ meta: [{ title: "Client — Radiant Sales" }] }),
  component: ClientDetailPage,
});

function ClientDetailPage() {
  const { unitId } = Route.useParams();
  return (
    <div>
      <PageHeader eyebrow="Sales & Marketing" title="Client" crumbs={[{ label: "Sales & Marketing" }, { label: "Clients", to: "/admin/sales/clients" }, { label: "Client" }]} />
      <ClientView unitId={unitId} />
    </div>
  );
}
