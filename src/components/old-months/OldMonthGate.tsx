import type { ReactNode } from "react";
import { PageSkeleton } from "@/components/Skeletons";
import { isOldMonth, useOldMonths, type OldMonth } from "@/lib/old-months";
import { OldMuster } from "@/components/old-months/OldMuster";
import { OldPayslips } from "@/components/old-months/OldPayslips";

/** Opens a month before December 2026 from the old records; any other month, or one with Radiant's own sheet, opens the live page. */
export function OldMonthGate({ client, ym, what, children }: { client: string; /** YYYY-MM, null = the running month */ ym: string | null; what: "attendance" | "payroll" | "invoice"; children: ReactNode }) {
  const old = !!ym && isOldMonth(ym);
  const q = useOldMonths(client, old);
  if (!old) return children;
  if (q.isPending) return <div role="status" aria-label="Loading"><PageSkeleton /></div>;
  const months: OldMonth[] = q.data ?? [];
  const month = months.find((m) => `${m.y}-${String(m.m).padStart(2, "0")}` === ym);
  if (q.error && !q.data) return <div role="alert" className="p-6 text-sm">This month did not load. <button type="button" className="underline" onClick={() => void q.refetch()}>Try again</button></div>;
  if (!month || month.own) return children;
  return what === "attendance" ? <OldMuster key={ym} client={client} month={month} months={months} /> : <OldPayslips key={ym} client={client} month={month} months={months} what={what} />;
}
