import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { BankFilePage } from "@/components/payroll/BankFilePage";

const searchSchema = z.object({
  /** Opened from one client's payroll page: that payroll is ticked. */
  run: z.string().optional().catch(undefined),
  month: z.string().regex(/^\d{4}-\d{2}$/).optional().catch(undefined),
});

export const Route = createFileRoute("/admin/payroll/bank-file")({
  validateSearch: (s) => searchSchema.parse(s),
  head: () => ({ meta: [{ title: "Bank File | Radiant Guard Services" }, { name: "description", content: "Make the salary file for the bank from processed payrolls." }] }),
  component: function BankFileRoute() {
    const search = Route.useSearch();
    return <BankFilePage run={search.run} month={search.month} />;
  },
});
