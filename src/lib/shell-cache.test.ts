import { describe, expect, it } from "vitest";
import { withShellCache } from "./shell-cache";

const html = (init: ResponseInit = {}) =>
  new Response("<html></html>", { status: 200, ...init, headers: { "content-type": "text/html; charset=utf-8", ...(init.headers as Record<string, string>) } });
const kept = (r: Response) => r.headers.get("vercel-cdn-cache-control");
const get = (path: string, method = "GET") => new Request(`https://x.test${path}`, { method });

describe("withShellCache", () => {
  it("keeps the empty admin shell near the user", async () => {
    const r = withShellCache(get("/admin/payroll?month=12"), html());
    expect(kept(r)).toContain("stale-while-revalidate");
    expect(await r.text()).toBe("<html></html>");
  });
  it("never keeps anything else", () => {
    expect(kept(withShellCache(get("/login"), html()))).toBeNull();
    expect(kept(withShellCache(get("/administrator"), html()))).toBeNull();
    expect(kept(withShellCache(get("/admin/x", "POST"), html()))).toBeNull();
    expect(kept(withShellCache(get("/admin/x"), html({ status: 500 })))).toBeNull();
    expect(kept(withShellCache(get("/admin/x"), html({ headers: { "set-cookie": "a=b" } })))).toBeNull();
    expect(kept(withShellCache(get("/admin/x"), html({ headers: { "content-type": "application/json" } })))).toBeNull();
  });
});
