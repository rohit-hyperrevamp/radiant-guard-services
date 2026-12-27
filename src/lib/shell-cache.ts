/**
 * The first file of every /admin page is the same empty shell for everyone (`ssr: false`; the person and
 * their data are only known in the browser), so Vercel may answer it from its own store: a sleeping
 * function no longer holds the opening. Each release has its own store; browsers still ask every time.
 */
export function withShellCache(request: Request, response: Response): Response {
  if (request.method !== "GET" || response.status !== 200 || response.headers.has("set-cookie")) return response;
  if (!(response.headers.get("content-type") ?? "").includes("text/html")) return response;
  if (!/^\/admin(\/|$)/.test(new URL(request.url).pathname)) return response;
  const headers = new Headers(response.headers);
  headers.set("vercel-cdn-cache-control", "max-age=600, stale-while-revalidate=86400");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
