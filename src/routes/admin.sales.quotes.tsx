import { createFileRoute, redirect } from "@tanstack/react-router";
import type { ProposalFilter } from "@/lib/crm";

// Proposals live on each prospect (versions, sending, client's answer). The old Proposals register duplicated
// the Prospects list, so this address now opens Prospects filtered by proposal status (old links keep working).
const STATUSES: ProposalFilter[] = ["draft", "sent", "changes", "signed"];

export const Route = createFileRoute("/admin/sales/quotes")({
  validateSearch: (s: Record<string, unknown>): { status?: string } => ({ status: typeof s.status === "string" ? s.status : undefined }),
  beforeLoad: ({ search }) => {
    const proposal = STATUSES.includes(search.status as ProposalFilter) ? (search.status as ProposalFilter) : undefined;
    throw redirect({ to: "/admin/sales/prospects", search: proposal ? { tab: "all", proposal } : {}, replace: true });
  },
});
