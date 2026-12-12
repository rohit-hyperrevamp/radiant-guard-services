import { createFileRoute } from "@tanstack/react-router";
import { createHash, timingSafeEqual } from "node:crypto";

// Presence-check pushes. pg_cron runs presence_checks_tick() every 2 minutes; it rings
// due checks (notification rows + queued pushes) and then calls this endpoint with the
// key kept in presence_check_dispatch_config (same pattern as finance-refresh). Here we
// take the queued pushes once and deliver them: guard alerts ring with the presence
// alarm sound (Android channel radiant_presence, iOS presence_alarm.caf), supervisor
// notices use the normal alert sound.

type QueuedPush = {
  id: number;
  user_id: string;
  title: string;
  body: string;
  link: string | null;
  alarm: boolean;
};

export const Route = createFileRoute("/api/public/hooks/presence-checks")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const key = request.headers.get("x-presence-key");
        if (!key || key.length > 256) return new Response("Unauthorized", { status: 401 });
        const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
        const { data, error } = await supabaseAdmin
          .from("presence_check_dispatch_config" as never)
          .select("hook_key,enabled")
          .eq("id", true)
          .maybeSingle();
        const config = data as { hook_key: string; enabled: boolean } | null;
        const hash = (value: string) => createHash("sha256").update(value).digest();
        if (error || !config?.enabled || !timingSafeEqual(hash(key), hash(config.hook_key))) {
          return new Response("Unauthorized", { status: 401 });
        }

        const { sendNativePushToUsersServer } = await import("@/lib/push-delivery.server");
        let delivered = 0;
        let claimed = 0;
        // Drain the queue in batches (each claim marks rows taken, so nothing is sent twice).
        for (let round = 0; round < 10; round += 1) {
          const { data: rows, error: claimError } = await supabaseAdmin.rpc(
            "presence_check_claim_pushes" as never,
            { _limit: 200 } as never,
          );
          if (claimError) {
            return Response.json(
              { error: "Could not read queued presence pushes" },
              { status: 503, headers: { "Cache-Control": "no-store" } },
            );
          }
          const batch = (rows as unknown as QueuedPush[] | null) ?? [];
          if (!batch.length) break;
          claimed += batch.length;
          for (const push of batch) {
            const result = await sendNativePushToUsersServer([push.user_id], {
              title: push.title,
              body: push.body,
              link: push.link ?? undefined,
              ...(push.alarm
                ? {
                    sound: "presence_alarm.caf",
                    channelId: "radiant_presence",
                    androidSound: "presence_alarm",
                  }
                : {}),
            }).catch((err: unknown) => {
              console.warn("presence push failed", err);
              return null;
            });
            delivered += result?.sent ?? 0;
          }
        }
        return Response.json(
          { ok: true, claimed, delivered },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
