import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mapUrl, placeFromText, type LatLng } from "./map-link";

/** A short map link (maps.app.goo.gl/…) says nothing itself: follow it, only from one Google address to another. */
export async function followMapLink(link: string, get: typeof fetch = fetch): Promise<LatLng | null> {
  let url = mapUrl(link);
  for (let i = 0; url && i < 6; i += 1) {
    const here = placeFromText(url.href);
    if (here) return here;
    // Google's consent page carries the real address inside.
    const res = await get(url.href, { redirect: "manual", signal: AbortSignal.timeout(8_000), headers: { "user-agent": "Mozilla/5.0", "accept-language": "en" } });
    const to = res.headers.get("location");
    if (!to) {
      // The place page itself names its pin; a few hundred KB are enough.
      const page = (await res.text()).slice(0, 600_000);
      return placeFromText(page.match(/https:\/\/www\.google\.com\/maps\/preview\/place[^"'\\]+/)?.[0] ?? "") ?? placeFromText(page.match(/[?&;]center=[\d.]+%2C[\d.]+/)?.[0]?.replace(/^[;&]/, "?") ?? "");
    }
    const next: URL = new URL(to, url);
    url = mapUrl(next.searchParams.get("continue") ?? next.href);
    if (!url) return placeFromText(next.href);
  }
  return null;
}

export const resolveMapLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ link: z.string().max(2000) }).parse(i))
  .handler(async ({ data }): Promise<LatLng | null> => {
    try { return await followMapLink(data.link); } catch { return null; }
  });
