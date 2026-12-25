import { Link, useLocation } from "@tanstack/react-router";
import { CalendarDays, TrendingUp, TrendingDown, Building2, CalendarClock, HandCoins, Landmark } from "lucide-react";
import { useCurrentPermissions } from "@/lib/rbac";
import { useCanProcessPayroll } from "@/lib/bank-file-api";
import { cn } from "@/lib/utils";

const tabs = [
  { to: "/admin/payroll", label: "Payroll", icon: CalendarDays },
  // Only people who may process payroll (the same check the database makes).
  { to: "/admin/payroll/bank-file", label: "Bank file", icon: Landmark, process: true },
  { to: "/admin/additions", label: "Additions", icon: TrendingUp },
  { to: "/admin/deductions", label: "Deductions", icon: TrendingDown },
  { to: "/admin/employer-contributions", label: "Employer Contributions", icon: Building2 },
  // Leadership only by default (Access Control › Payroll › Allowance payable).
  { to: "/admin/payroll/held-pay", label: "Allowance payable", icon: CalendarClock, sub: "held_pay" },
  // What employees owe us (uniform, advances…): explicit row wins, else Payroll view.
  { to: "/admin/payroll/owed-to-us", label: "Penalties & recoveries", icon: HandCoins, switch: "owed_to_us" },
];

export function PayrollTabs() {
  const location = useLocation();
  const { canExplicit, canSwitch } = useCurrentPermissions();
  const canProcess = useCanProcessPayroll();
  const visible = tabs.filter(
    (t) =>
      ("process" in t ? canProcess.data === true : true) &&
      ("sub" in t ? canExplicit("payroll", String(t.sub)) : true) &&
      ("switch" in t ? canSwitch("payroll", String(t.switch)) : true),
  );

  return (
    <div className="scrollbar-hide flex w-full items-center gap-1.5 overflow-x-auto">
      {visible.map((tab) => {
        const Icon = tab.icon;
        const active =
          (location.pathname === tab.to || location.pathname.startsWith(tab.to + "/")) &&
          !visible.some(
            (o) =>
              o.to !== tab.to && o.to.length > tab.to.length && location.pathname.startsWith(o.to),
          );
        return (
          <Link
            key={tab.to}
            to={tab.to}
            className={cn(
              // Reference pills: grey inactive, blue active.
              "inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors sm:h-11 sm:px-5 sm:text-sm",
              active
                ? "bg-accent text-accent-foreground"
                : "bg-secondary text-foreground hover:bg-secondary/70",
            )}
          >
            <Icon className="h-4 w-4" />
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
