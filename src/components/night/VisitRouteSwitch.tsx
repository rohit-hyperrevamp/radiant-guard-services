import { Link } from "@tanstack/react-router";
import { MoonStar, Sun } from "lucide-react";
import { useMyNightRoute } from "@/components/night/NightRouteAlert";
import { cn } from "@/lib/utils";

/** What still needs the officer on the night route: "New" to answer, "Reason" to give, or the number of sites left. */
export function useNightBadge(): string | null {
  const r = useMyNightRoute().data;
  if (!r) return null;
  if (r.reason_needed) return "Reason";
  if (r.status === "sent") return "New";
  const left = r.stops.filter((s) => s.status === "pending").length;
  return left ? String(left) : null;
}

/** Top of the officer's Visits (owner 31-Dec): day and night side by side, the night one always there. */
export function VisitRouteSwitch({ now }: { now: "day" | "night" }) {
  const badge = useNightBadge();
  const tab = (on: boolean) => cn("flex min-h-12 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[15px] font-semibold transition-colors max-[359px]:text-[13px]", on ? "bg-accent text-white shadow-sm" : "text-muted-foreground");
  return (
    <nav aria-label="Day or night route" className="mx-auto grid w-full max-w-2xl grid-cols-2 gap-1 rounded-full border border-border bg-card p-1">
      <Link to="/admin/field-sense" replace aria-current={now === "day" ? "page" : undefined} className={tab(now === "day")}><Sun className="h-5 w-5 shrink-0" /> Day route</Link>
      <Link to="/admin/field-sense/night-route" replace aria-current={now === "night" ? "page" : undefined} className={tab(now === "night")}>
        <MoonStar className="h-5 w-5 shrink-0" /> Night route
        {badge && <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-xs font-semibold", now === "night" ? "bg-white text-accent" : "bg-destructive text-white")}>{badge}</span>}
      </Link>
    </nav>
  );
}

/** Red mark on "Visits" in the phone's bottom menu while a night route needs the officer. */
export function NightNavBadge() {
  const badge = useNightBadge();
  if (!badge) return null;
  return <span aria-label="Night route" className="absolute left-1/2 top-1 ml-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-white">{/^\d+$/.test(badge) ? badge : "!"}</span>;
}
