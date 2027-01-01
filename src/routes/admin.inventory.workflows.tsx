import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";

export const Route = createFileRoute("/admin/inventory/workflows")({
  head: () => ({ meta: [{ title: "How uniforms move — Radiant" }] }),
  component: InventoryWorkflowsPage,
});

// Plain-words guide to the real Uniform Manager flows. Every step names the
// page where it happens; the rules (who may act, no negative stock, guard code)
// are enforced by the database, not by this page.
type Step = { text: string; to?: string; page?: string };
type Flow = { title: string; note?: string; steps: Step[] };

const FLOWS: Flow[] = [
  {
    title: "Buy new stock",
    steps: [
      { text: "Make a purchase order for the vendor (sizes, quantities, delivery dates). It is sent for approval if needed.", to: "/admin/inventory/purchase-orders", page: "Purchase orders" },
      { text: "When the parcel arrives, open the order and press Receive delivery. Count what is good and what is rejected.", to: "/admin/inventory/purchase-orders", page: "Purchase orders" },
      { text: "Good pieces go straight into the HQ store. Rejected pieces are not added.", to: "/admin/inventory/stock", page: "Stock" },
    ],
  },
  {
    title: "Send stock (HQ, branch, field officer)",
    steps: [
      { text: "Choose where it goes from and to, add the items and press Send. Stock leaves the sender and shows as On the way.", to: "/admin/inventory/transfers", page: "Send stock" },
      { text: "The receiver opens it and presses Receive. He can reject pieces with a reason.", to: "/admin/inventory/transfers", page: "Send stock" },
      { text: "Accepted pieces join the receiver's stock. Rejected pieces go back to the sender (damaged ones to the sender's damaged stock; missing ones are written off).", to: "/admin/inventory/stock", page: "Stock" },
    ],
  },
  {
    title: "Give to a guard",
    steps: [
      { text: "Find the guard, pick the items and sizes, and press Give.", to: "/admin/inventory/issuances", page: "Give to guard" },
      { text: "The guard sees a 6-digit code in his app. Type that code to finish. Without the code nothing is given.", to: "/admin/inventory/issuances", page: "Give to guard" },
    ],
  },
  {
    title: "Take back or exchange",
    steps: [
      { text: "On the same Give to guard screen, add the pieces he hands back with a reason (wrong size, torn, lost). The guard confirms with his code.", to: "/admin/inventory/issuances", page: "Give to guard" },
      { text: "Wrong size goes back to stock, torn or defective goes to damaged stock, lost is written off.", to: "/admin/inventory/stock", page: "Stock" },
      { text: "Money: for a wrong size, torn or defective piece the guard pays only the extra amount when the new piece costs more. The screen shows it before the code. A lost piece is charged in full.", to: "/admin/inventory/issuances", page: "Give to guard" },
      { text: "When someone leaves, collect everything he holds.", to: "/admin/inventory/collections", page: "Collections" },
    ],
  },
  {
    title: "Requests",
    note: "A request moves up only when the person below cannot fill it.",
    steps: [
      { text: "A guard asks his field officer. The officer gives from his own stock, or sends the request up.", to: "/admin/inventory/demands", page: "Requests" },
      { text: "The branch sends stock to the officer, or sends the request up to HQ.", to: "/admin/inventory/demands", page: "Requests" },
      { text: "HQ sends stock, or orders from a vendor and links the purchase order to the request.", to: "/admin/inventory/demands", page: "Requests" },
    ],
  },
  {
    title: "Damaged stock",
    steps: [
      { text: "Open Stock → Damaged stock. For each item choose Repaired — back to stock, or Write off.", to: "/admin/inventory/stock", page: "Stock" },
      { text: "To send pieces back to the vendor, use the return option on the delivery.", to: "/admin/inventory/goods-receipts", page: "Deliveries" },
    ],
  },
  {
    title: "Money",
    note: "Only people given the Money permission in Access Control see prices, cost and profit.",
    steps: [
      { text: "See what was bought, what was charged to staff, transport and profit for any month.", to: "/admin/inventory/money", page: "Money" },
    ],
  },
  {
    title: "Check who got what",
    steps: [
      { text: "Every movement, and totals per branch, officer and employee.", to: "/admin/inventory/stock-ledger", page: "Who got what" },
    ],
  },
];

function InventoryWorkflowsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="How uniforms move"
        description="The steps the system follows, in plain words. Tap a step to open its page."
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {FLOWS.map((f) => (
          <section key={f.title} className="min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-5">
            <h2 className="text-base font-medium text-foreground">{f.title}</h2>
            {f.note && <p className="mt-1 text-[13px] text-muted-foreground">{f.note}</p>}
            <ol className="mt-3 space-y-2">
              {f.steps.map((s, i) => (
                <li key={i}>
                  <Link
                    to={s.to as "/admin/inventory/stock"}
                    data-panel
                    className="flex items-start gap-3 rounded-2xl border border-border p-3 transition hover:bg-secondary/60"
                  >
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-secondary text-xs font-medium tabular-nums">{i + 1}</span>
                    <span className="min-w-0 flex-1 text-sm">
                      {s.text}
                      {s.page && <span className="mt-1 block text-xs text-muted-foreground">Open: {s.page}</span>}
                    </span>
                    <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
}
