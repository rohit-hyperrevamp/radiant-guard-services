import type { ComponentType } from "react";
import { Link } from "@tanstack/react-router";
import {
  Banknote,
  BadgeCheck,
  CalendarCheck,
  CalendarClock,
  CalendarX2,
  Car,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Files,
  FileText,
  FolderOpen,
  Fuel,
  Gavel,
  HandCoins,
  Landmark,
  ListTodo,
  MapPin,
  PackageCheck,
  PhoneCall,
  Receipt,
  Route as RouteIcon,
  ShieldCheck,
  Sunrise,
  UserPlus,
  Users,
} from "lucide-react";
import { useCanProcessPayroll } from "@/lib/bank-file-api";
import { dailyJobs, type DailyJobKey } from "@/lib/daily-jobs";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

const ICON: Record<DailyJobKey, ComponentType<{ className?: string }>> = {
  approvals: BadgeCheck,
  attendance: CalendarCheck,
  attendance_missing: CalendarX2,
  payroll_ready: ClipboardCheck,
  payroll_process: Banknote,
  bank_file: Landmark,
  allowance: HandCoins,
  invoice_ready: Receipt,
  invoice_list: FileText,
  month_check: ClipboardList,
  compliance: ShieldCheck,
  add_joiner: UserPlus,
  documents: FolderOpen,
  employees: Users,
  new_prospect: UserPlus,
  follow_ups: PhoneCall,
  clients: Files,
  new_case: Gavel,
  hearings: CalendarClock,
  notices: FileText,
  book_trip: RouteIcon,
  expenses: Fuel,
  vehicles: Car,
  fastag: CreditCard,
  site_visits: MapPin,
  uniform_requests: ClipboardList,
  give_to_guard: PackageCheck,
  brief: Sunrise,
  tasks: ListTodo,
};

/** One slim row of the role's everyday jobs; each opens the right list or form directly. Nothing to show = nothing drawn. */
export function DailyJobs() {
  const { can, canSub, canAction, canSwitch, canExplicit, canWidget, isLoading, roleKey } =
    useCurrentPermissions();
  const process = useCanProcessPayroll();
  const canProcessPayroll = process.data === true;
  const jobs = isLoading
    ? []
    : dailyJobs(roleKey, {
        can,
        canSub,
        canAction,
        canSwitch,
        canExplicit,
        canWidget,
        canProcessPayroll,
      });
  if (!jobs.length) return null;
  // Phones: three tiles a row, and the last row always closes (no blank cell).
  const span = (i: number) => {
    const n = jobs.length;
    if (n === 1) return "col-span-6";
    if (n === 2 || n === 4) return "col-span-3";
    return n % 3 === 2 && i >= n - 2 ? "col-span-3" : "col-span-2";
  };
  return (
    <nav aria-label="Daily jobs" className="grid min-w-0 grid-cols-6 gap-2 sm:flex sm:flex-wrap">
      {jobs.map((j, i) => {
        const Icon = ICON[j.key];
        return (
          <Link
            key={j.key}
            to={j.to as never}
            search={(j.search ?? {}) as never}
            data-panel
            className={cn(
              span(i),
              "flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-2xl bg-card px-1.5 py-2 text-center text-[12px] font-medium leading-tight text-foreground outline-none transition-colors hover:bg-accent/10 focus-visible:ring-2 focus-visible:ring-ring sm:min-h-11 sm:flex-row sm:gap-2 sm:rounded-full sm:px-4 sm:text-left sm:text-[13px]",
            )}
          >
            <Icon className="h-[18px] w-[18px] shrink-0 text-accent sm:h-4 sm:w-4" />
            <span className="min-w-0">{j.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
