import { Link } from "@tanstack/react-router";
import { Building2, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";

/** By client (the register) | By employee (one person, all sites, one sheet). The month goes along both ways. */
export function AttendanceViewSwitch({ active, month }: { active: "client" | "employee"; /** YYYY-MM */ month: string }) {
  const item = (on: boolean) =>
    cn("flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-[background-color,color,box-shadow] duration-200 sm:px-5",
      on ? "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.14)]" : "text-muted-foreground hover:text-foreground");
  return (
    <nav aria-label="How to look at attendance" data-attendance-view-switch className="grid w-full grid-cols-2 gap-1 rounded-full bg-secondary p-1 sm:inline-grid sm:w-auto">
      <Link to="/admin/attendance" search={{ month: Number(month.slice(5, 7)) - 1, year: Number(month.slice(0, 4)) }} aria-current={active === "client" ? "page" : undefined} className={item(active === "client")}><Building2 className="h-4 w-4 shrink-0" /> By client</Link>
      <Link to="/admin/attendance/employee" search={{ month }} aria-current={active === "employee" ? "page" : undefined} className={item(active === "employee")}><UserRound className="h-4 w-4 shrink-0" /> By employee</Link>
    </nav>
  );
}
