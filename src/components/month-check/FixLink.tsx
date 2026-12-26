import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FixPage } from "@/lib/month-check";
import { useCurrentPermissions } from "@/lib/rbac";

const FIX_LABEL: Record<FixPage, string> = { attendance: "Open attendance", payroll: "Open payroll", invoice: "Open invoice", client: "Open contract", employees: "Open employees" };

/** Link to the page where one difference is fixed; only for people who may open that page. */
export function FixLink({ unitId, start, end, fix, compact }: { unitId: string; start: string; end: string; fix: FixPage; compact?: boolean }) {
  const { can } = useCurrentPermissions();
  const module = fix === "client" ? "contracts" : fix;
  if (!can(module, "view")) return <span className="text-xs text-muted-foreground">{`Ask the ${module} team`}</span>;
  const content = <>{FIX_LABEL[fix]}<ArrowUpRight className="ml-1 h-3.5 w-3.5" aria-hidden /></>;
  const params = { unitId };
  const search = { start, end };
  return (
    <Button asChild size="sm" variant={compact ? "outline" : "default"} className="rounded-full">
      {fix === "attendance" ? <Link to="/admin/attendance/$unitId" params={params} search={search}>{content}</Link>
        : fix === "payroll" ? <Link to="/admin/payroll/$unitId" params={params} search={search}>{content}</Link>
          : fix === "invoice" ? <Link to="/admin/invoice/$unitId" params={params} search={search}>{content}</Link>
            : fix === "employees" ? <Link to="/admin/employees">{content}</Link>
              : <Link to="/admin/contracts/client-contracts" search={{ unit: unitId } as never}>{content}</Link>}
    </Button>
  );
}
