// Sales › Clients › one client — the same view the Clients list opens as a pop-up (ClientView).
// ?contract=<id> picks the contract; ?revise=1 (link in "Rate revision allowed") opens the revise-rates pop-up.
import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { ClientView } from "@/components/sales/ClientView";

export const Route = createFileRoute("/admin/sales/clients/$unitId")({
  head: () => ({ meta: [{ title: "Client — Radiant Sales" }] }),
  validateSearch: (search: Record<string, unknown>): { contract?: string; revise?: boolean } => ({
    contract: typeof search.contract === "string" ? search.contract : undefined,
    revise: search.revise === 1 || search.revise === "1" || search.revise === true || search.revise === "true" ? true : undefined,
  }),
  component: ClientDetailPage,
});

function ClientDetailPage() {
  const { unitId } = Route.useParams();
  const { contract, revise } = Route.useSearch();
  return (
    <div>
      <PageHeader eyebrow="Sales & Marketing" title="Client" crumbs={[{ label: "Sales & Marketing" }, { label: "Clients", to: "/admin/sales/clients" }, { label: "Client" }]} />
      <ClientView unitId={unitId} initialContractId={contract} openRevise={!!revise} />
    </div>
  );
}
