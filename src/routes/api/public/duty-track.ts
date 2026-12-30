import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

// The phone app sends the location here during a duty, also with the screen off, when no sign-in is
// available. The key belongs to one open duty (duty_track_start) and stops working when it ends.

const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000), at: z.string().datetime({ offset: true }) });
const body = z.object({
  key: z.string().regex(/^[0-9a-f]{64}$/),
  points: z.array(point).max(500).default([]),
  last: point.nullish(),
  battery: z.number().int().min(0).max(100).nullish(),
  charging: z.boolean().nullish(),
  network: z.string().max(20).nullish(),
});

export const Route = createFileRoute("/api/public/duty-track")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = await request.text();
        const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
        if (raw.length > 120_000) return reply({ error: "Too large" }, 413);
        let parsed;
        try {
          parsed = body.safeParse(JSON.parse(raw));
        } catch {
          return reply({ error: "Not valid" }, 400);
        }
        if (!parsed.success) return reply({ error: "Not valid" }, 400);
        const v = parsed.data;
        const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
        const { data, error } = await supabaseAdmin.rpc("duty_track_push" as never, {
          _key: v.key, _points: v.points, _last: v.last ?? null, _battery: v.battery ?? null, _charging: v.charging ?? null, _network: v.network ?? null,
        } as never);
        // The phone keeps its points and tries again.
        if (error) return reply({ error: "Try again" }, 503);
        return reply(data);
      },
    },
  },
});
