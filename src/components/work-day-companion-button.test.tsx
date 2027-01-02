// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const me = vi.hoisted(() => ({ roleKey: null as string | null, isLoading: false, allow: false, viewing: false, wd: undefined as unknown, state: "idle" }));
vi.mock("@/lib/rbac", () => ({ useCurrentPermissions: () => ({ ...me, can: () => me.allow }) }));
vi.mock("@/lib/impersonation", () => ({ readImpersonation: () => (me.viewing ? {} : null) }));
vi.mock("@/lib/my-workday", async (o) => ({ ...(await o<object>()), useMyWorkday: () => ({ data: me.wd }) }));
vi.mock("@/lib/use-self-punch", () => ({ useSelfPunch: () => ({ state: me.state, punch: me.state === "in" ? { check_in_at: new Date().toISOString(), punch_date: "2027-01-02" } : null, isLoading: false, shiftHours: 8, allowedUnits: [], logIn: vi.fn(), logOut: vi.fn(), firstName: "A" }) }));
vi.mock("@/components/PresenceCheckAlert", () => ({ PresenceCheckAlert: () => null, PresenceCheckPreview: () => null }));
vi.mock("@/components/SelfPunchUnitPicker", () => ({ SelfPunchUnitPicker: () => null }));
vi.mock("@/components/celebration/CelebrationHost", () => ({ CelebrationHost: () => null, EndSoonBanner: () => null, ShiftSoonBanner: () => null, ShiftStartScreen: () => null, shiftScreens: { useReady: () => {} } }));
vi.mock("@/integrations/supabase/client", () => {
  const q: Record<string, unknown> = { then: (r: (v: unknown) => void) => r({ data: [], error: null }) };
  for (const k of ["select", "eq", "gte", "not", "is", "limit"]) q[k] = () => q;
  return { supabase: { from: () => q, auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: null } }) } } };
});
import { WorkDayCompanion } from "./WorkDayCompanion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLElement;
const person = { candidate_id: "c1", eligible: false, server_now: new Date().toISOString() };
const show = async (mobile = false) => {
  await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><WorkDayCompanion mobile={mobile} /></QueryClientProvider>));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return host.querySelector<HTMLButtonElement>("[data-topbar-login]");
};
beforeEach(() => {
  Object.assign(me, { roleKey: "control_center_head", isLoading: false, allow: true, viewing: false, wd: person, state: "idle" });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("the control room has Start duty in the top bar before the first duty", async () => {
  expect((await show())?.disabled).toBe(false);
});
it("people without a role have it too", async () => {
  Object.assign(me, { roleKey: null, allow: false });
  expect(await show()).not.toBeNull();
});
it("a role with My Attendance switched off does not", async () => {
  Object.assign(me, { allow: false });
  expect(await show()).toBeNull();
});
it("keeps the place while the person is still being read", async () => {
  me.wd = undefined;
  expect(await show()).toBeNull();
  expect(host.querySelector("[data-duty-loading]")).not.toBeNull();
});
it("view as user shows the button but it cannot be pressed", async () => {
  me.viewing = true;
  const b = await show();
  expect(b?.textContent).toBe("Start duty");
  expect(b?.disabled).toBe(true);
});
it("phones on duty read End duty in the top bar, not only the time", async () => {
  Object.assign(me, { state: "in", wd: { ...person, eligible: true } });
  await show(true);
  expect(host.querySelector("[data-topbar-end]")?.textContent).toBe("End duty");
});
