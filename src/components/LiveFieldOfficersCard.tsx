import { useQuery } from "@tanstack/react-query";
import { CardInfo } from "@/components/WhyHint";
import { Battery, BatteryCharging, ExternalLink, MapPin, Radio, Signal, Wifi } from "lucide-react";
import { pollMs } from "@/lib/device-perf";
import { supabase } from "@/integrations/supabase/client";
import { mapsUrl } from "@/lib/self-attendance";
import { cn } from "@/lib/utils";

type LivePunch = {
  id: string;
  candidate_id: string;
  check_in_at: string | null;
  check_out_at: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_seen_at: string | null;
  battery_pct: number | null;
  battery_charging: boolean | null;
  network_type: string | null;
  candidate?: {
    full_name: string | null;
    employee_code: string | null;
    role_key: string | null;
    mobile: string | null;
  } | null;
};

function today() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function seenLabel(iso: string | null): string {
  if (!iso) return "no ping";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export const LIVE_FIELD_OFFICERS_QK = "live-field-officers";

/**
 * Field officers checked in today and not checked out. Shared by the
 * "Field officers on duty" card and the dashboard's live count (same key,
 * one request). Polls once a minute (punches are not streamed over realtime).
 */
export function useLiveFieldOfficers(enabled = true) {
  return useQuery({
    queryKey: [LIVE_FIELD_OFFICERS_QK, today()],
    enabled,
    staleTime: 30_000,
    refetchInterval: () => (enabled ? pollMs(60_000) : false),
    placeholderData: (previous: LivePunch[] | undefined) => previous,
    queryFn: async (): Promise<LivePunch[]> => {
      const { data, error } = await supabase
        .from("self_attendance_punches" as never)
        .select(
          "id, candidate_id, check_in_at, check_out_at, last_lat, last_lng, last_seen_at, battery_pct, battery_charging, network_type, candidate:candidates!inner(full_name, employee_code, role_key, mobile)",
        )
        .eq("punch_date", today())
        .not("check_in_at", "is", null)
        .is("check_out_at", null)
        .eq("candidate.role_key", "field_officer")
        .order("last_seen_at", { ascending: false, nullsFirst: false });
      if (error) throw error;
      return (data ?? []) as unknown as LivePunch[];
    },
  });
}

export function LiveFieldOfficersCard() {
  const q = useLiveFieldOfficers();

  // self_attendance_punches is not in the realtime publication (high volume);
  // useLiveFieldOfficers polls once a minute instead.

  const rows = q.data ?? [];

  return (
    <section className="overflow-hidden rounded-[var(--r-card)] bg-card">
      <header className="flex items-center justify-between gap-3 px-5 pb-2 pt-5">
        <div className="min-w-0">
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground/75">Live now</div>
          <h3 className="mt-0.5 text-lg font-normal leading-tight text-foreground">
            Field officers on duty<CardInfo k="live_people" />
          </h3>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-400">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          {rows.length}
        </span>
      </header>

      <ul className="mx-3 mb-3 divide-y divide-border">
        {q.isLoading && (
          <li className="px-4 py-6 text-center text-xs text-muted-foreground">Loading live status…</li>
        )}
        {!q.isLoading && rows.length === 0 && (
          <li className="px-4 py-6 text-center text-xs text-muted-foreground">
            No field officers are on duty right now.
          </li>
        )}
        {rows.map((r) => {
          const url = mapsUrl(r.last_lat, r.last_lng);
          const bat = r.battery_pct;
          const batTone =
            bat == null
              ? "text-muted-foreground"
              : bat <= 20
              ? "text-rose-600 dark:text-rose-400"
              : bat <= 40
              ? "text-amber-600 dark:text-amber-400"
              : "text-emerald-700 dark:text-emerald-400";
          const net = r.network_type;
          const NetIcon = net === "WiFi" ? Wifi : net === "5G" || net === "4G" ? Signal : Radio;
          return (
            <li key={r.id} className="rounded-xl px-2 py-3 transition-colors hover:bg-secondary">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-medium text-foreground">
                    {r.candidate?.full_name ?? "Field officer"}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {r.candidate?.employee_code ?? "—"} · in {seenLabel(r.check_in_at)}
                  </div>
                </div>
                {url ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-1.5 text-[11px] font-medium text-ink-foreground hover:bg-ink/90"
                  >
                    <MapPin className="h-3 w-3" />
                    Live
                    <ExternalLink className="h-2.5 w-2.5 opacity-80" />
                  </a>
                ) : (
                  <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    no gps
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  </span>
                  {seenLabel(r.last_seen_at)}
                </span>
                <span className={cn("inline-flex items-center gap-1", batTone)}>
                  {r.battery_charging ? <BatteryCharging className="h-3.5 w-3.5" /> : <Battery className="h-3.5 w-3.5" />}
                  {bat == null ? "n/a" : `${bat}%${r.battery_charging ? " ⚡" : ""}`}
                </span>
                <span className="inline-flex items-center gap-1 text-foreground">
                  <NetIcon className="h-3.5 w-3.5" />
                  {net ?? "n/a"}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
