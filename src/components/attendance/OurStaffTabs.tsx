import { Link } from "@tanstack/react-router";
import { Activity, CalendarCheck, Wallet } from "lucide-react";
import { useCanOpenLiveStaff } from "@/components/dashboard/LiveStaffLink";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

/** Radiant's own staff in one place (owner 30-Dec): daily log in | attendance sheets | payroll. No invoice — nobody is billed. */
export function OurStaffTabs({ active }: { active: "daily" | "sheets" | "payroll" }) {
  const { can } = useCurrentPermissions();
  const daily = useCanOpenLiveStaff();
  const tabs = [
    { key: "daily", show: daily, label: "Daily log in", icon: Activity, to: "/admin/live-staff", search: { status: "all" } },
    { key: "sheets", show: can("attendance", "view"), label: "Attendance sheets", icon: CalendarCheck, to: "/admin/attendance", search: { own: true } },
    { key: "payroll", show: can("payroll", "view"), label: "Payroll", icon: Wallet, to: "/admin/payroll", search: { own: true } },
  ].filter((t) => t.show);
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Our staff" className="scrollbar-hide flex w-full items-center gap-1 overflow-x-auto rounded-full bg-secondary p-1 sm:w-fit">
      {tabs.map((t) => (
        <Link key={t.key} to={t.to as never} search={t.search as never} aria-current={active === t.key ? "page" : undefined}
          className={cn("flex min-h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition-colors sm:flex-none sm:px-5 sm:text-sm",
            active === t.key ? "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.14)]" : "text-muted-foreground hover:text-foreground")}>
          <t.icon className="hidden h-4 w-4 shrink-0 sm:block" /> {t.label}
        </Link>
      ))}
    </nav>
  );
}
