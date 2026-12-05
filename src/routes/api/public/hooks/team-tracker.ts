import { createFileRoute } from "@tanstack/react-router";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Read-only feed for the team's Google Sheet tracker (Apps Script pulls it on a timer).
 * Returns one row per client site for the month: statuses and counts only, no employee details.
 * Auth: header `x-tracker-key` (or `?key=`) must equal team_tracker_config.feed_key.
 */
export const Route = createFileRoute("/api/public/hooks/team-tracker")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const key = request.headers.get("x-tracker-key") ?? url.searchParams.get("key");
        if (!key || key.length > 256) return new Response("Unauthorized", { status: 401 });
        const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
        const { data, error } = await supabaseAdmin
          .from("team_tracker_config" as never)
          .select("feed_key,enabled")
          .eq("id", true)
          .maybeSingle();
        const config = data as { feed_key: string; enabled: boolean } | null;
        const hash = (value: string) => createHash("sha256").update(value).digest();
        if (error || !config?.enabled || !timingSafeEqual(hash(key), hash(config.feed_key)))
          return new Response("Unauthorized", { status: 401 });
        const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") ?? "") ? `${url.searchParams.get("month")}-01` : "2026-09-01";
        const { data: rows, error: rowsError } = await supabaseAdmin.rpc("team_tracker_rows" as never, { p_month: month } as never);
        if (rowsError) return Response.json({ error: "Tracker data could not be read" }, { status: 503 });
        return Response.json({ month, generated_at: new Date().toISOString(), rows }, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
