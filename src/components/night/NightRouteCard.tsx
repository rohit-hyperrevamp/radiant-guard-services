import { Link } from "@tanstack/react-router";
import { MoonStar } from "lucide-react";
import { useMyNightRoute } from "@/components/night/NightRouteAlert";
import { nightProgress } from "@/lib/night-route";
import { istTimeLabel } from "@/lib/workday";

/** Officer's dashboard: only there while a night route is assigned (or its reason is still missing). */
export function NightRouteCard() {
  const r = useMyNightRoute().data;
  if (!r) return null;
  const p = nightProgress(r);
  const next = r.stops.find((s) => s.status === "pending");
  return (
    <Link to={"/admin/field-sense/night-route" as never} className="mb-3 flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-white shadow-sm">
      <span className="min-w-0">
        <span className="block text-base font-semibold">Night route · {p.done} of {p.all} sites</span>
        <span className="mt-0.5 block break-words text-sm text-white/80">{r.reason_needed ? "Tell why some sites were not checked" : r.status === "sent" ? "Waiting for your answer" : next ? `${Date.now() < Date.parse(r.starts_at) ? `Starts ${istTimeLabel(r.starts_at)}. First` : next.urgent ? "Urgent" : "Next"}: ${next.site}` : "All sites done. Finish the route."}</span>
      </span>
      <MoonStar className="h-6 w-6 shrink-0" />
    </Link>
  );
}
