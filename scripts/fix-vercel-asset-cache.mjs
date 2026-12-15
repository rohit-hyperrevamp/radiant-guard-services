// Vercel routing fix (16-Dec): Nitro stamps every /assets/* response "immutable, 1 year" BEFORE the
// filesystem check, so a chunk requested a moment before the new deployment serves it got a 404 that
// browsers then cached for a year — the app stayed blank on that device. Cache only real files (the
// "hit" phase, as Next.js does) and answer a missing asset with an uncacheable 404.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const file = ".vercel/output/config.json";
if (!existsSync(file)) {
  console.log("[fix-vercel-asset-cache] no Vercel output — skipped");
  process.exit(0);
}
const config = JSON.parse(readFileSync(file, "utf8"));
const isAssetHeaderRoute = (r) =>
  r && typeof r.src === "string" && /^\^?\/assets\//.test(r.src) && r.headers && /immutable/.test(String(r.headers["cache-control"] ?? "")) && !r.dest && !r.handle;
const routes = (config.routes ?? []).filter((r) => !isAssetHeaderRoute(r));
const fsIndex = routes.findIndex((r) => r.handle === "filesystem");
if (fsIndex < 0) throw new Error("[fix-vercel-asset-cache] no filesystem phase in " + file);
routes.splice(fsIndex + 1, 0, {
  src: "^/assets/(.*)$",
  status: 404,
  headers: { "cache-control": "no-store, max-age=0" },
});
routes.push({ handle: "hit" }, {
  src: "^/assets/(.*)$",
  headers: { "cache-control": "public, max-age=31536000, immutable" },
  continue: true,
});
// Skew protection (16-Dec): Nitro refreshes the deployment pin cookie (__vdpl) only on top-level page
// loads. A page loaded in an iframe (the phone preview) kept a pin to an OLDER deployment while getting
// the NEW page, so every /assets file 404'd and the frame stayed blank. Refresh the pin on iframe loads too.
for (let i = routes.length - 1; i >= 0; i--) {
  const r = routes[i];
  const pin = r && r.headers && String(r.headers["Set-Cookie"] ?? "").startsWith("__vdpl=");
  const doc = pin && Array.isArray(r.has) && r.has.some((h) => h.type === "header" && /sec-fetch-dest/i.test(h.key) && h.value === "document");
  if (doc) routes.splice(i + 1, 0, { ...r, has: [{ type: "header", key: "Sec-Fetch-Dest", value: "iframe" }] });
}
config.routes = routes;
writeFileSync(file, JSON.stringify(config, null, 2));
console.log("[fix-vercel-asset-cache] routes:", JSON.stringify(routes));
