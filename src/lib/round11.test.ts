import { createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { fitPush } from "./push-permissions";
import { openPushLink, setPushRouter } from "./push-deeplink";

describe("phone notices", () => {
  it("keeps a short text and cuts a long Hindi one below 4 KB", () => {
    expect(fitPush("Duty at 8")).toBe("Duty at 8");
    const long = fitPush("वेतन ".repeat(700));
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(2400);
    expect(long.endsWith("…")).toBe(true);
  });
  it("opens a known page with its details and sends an unknown one home", () => {
    vi.stubGlobal("window", { dispatchEvent: () => true, location: { assign: () => undefined } });
    const root = createRootRoute();
    const admin = createRoute({ getParentRoute: () => root, path: "/admin/tasks" });
    const home = createRoute({ getParentRoute: () => root, path: "/" });
    const router = createRouter({ routeTree: root.addChildren([admin, home]), history: createMemoryHistory() });
    const went: string[] = [];
    router.history.push = ((h: string) => { went.push(h); }) as never;
    setPushRouter(router);
    openPushLink("/admin/tasks?task=1"); openPushLink("/admin/nope");
    expect(went).toEqual(["/admin/tasks?task=1", "/"]);
    vi.unstubAllGlobals();
  });
});
