import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { SiteMoney } from "@/lib/month-check";

vi.mock("@/lib/rbac", () => ({ useCurrentPermissions: () => ({ can: (m: string) => m !== "contracts" }) }));
vi.mock("@/lib/supabase-ready", () => ({ useHasSupabaseSession: () => true }));
vi.mock("@tanstack/react-router", () => ({ Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a> }));

import { PreApprovalCheck } from "./PreApprovalCheck";

const money = {
  internal: false, markedDuties: 60, countedDuties: 60, leftOut: { people: 0, duties: 0, names: [] }, payrollDuties: 60, payrollBlocked: null, unpaid: [], gaps: [],
  billedDuties: 60, otDuties: 0, rates: { perDay: [], monthly: [], ot: [] }, unbilled: [], amount: 0, parts: [{ key: "main", label: "", amount: 0 }],
} satisfies SiteMoney;
const html = (m?: SiteMoney) => {
  const qc = new QueryClient();
  if (m) qc.setQueryData(["pre-approval-check", "u", "2026-11-21", "2026-12-20", "1"], { money: m, payrollRows: [] });
  return renderToStaticMarkup(<QueryClientProvider client={qc}><PreApprovalCheck unitId="u" start="2026-11-21" end="2026-12-20" stage="payroll" version="1" /></QueryClientProvider>);
};

describe("the card on the page", () => {
  it("waits, then shows one green line or the amber list with its links", () => {
    expect(html()).toContain("Checking this month");
    const agreed = html({ ...money, markedDuties: 0, countedDuties: 0, payrollDuties: 0, billedDuties: 0 });
    expect(agreed).toContain("Checked:");
    expect(agreed).not.toContain("You can still go on");
    const amber = html({ ...money, markedDuties: 63, leftOut: { people: 1, duties: 3, names: ["Kiran Sample"] }, unbilled: [{ name: "Kiran Sample", designation: "Sample Guard", duties: 2 }] });
    expect(amber).toContain("Check before you approve");
    expect(amber).toContain("/admin/attendance/$unitId");
    expect(amber).toContain("Ask the contracts team");
    expect(amber).toContain("You can still go on");
  });
});
