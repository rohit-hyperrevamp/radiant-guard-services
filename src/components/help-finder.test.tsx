// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HelpFinder } from "./HelpFinder";

const film = (id: string, role_key: string, title: string, more = {}) => ({
  id, role_key, title, title_hi: null, description: null, file_path: `${role_key}/videos/${id}.mp4`, file_name: `${id}.mp4`,
  mime_type: "video/mp4", platform: "desktop", duration_seconds: 95, size_bytes: 1, sort_order: 1, ...more,
});
const state = vi.hoisted(() => ({ rows: [] as unknown[], path: "/admin/payroll", signed: [] as string[], filters: [] as unknown[][] }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) => select({ location: { pathname: state.path } }),
}));
vi.mock("@/lib/supabase-ready", () => ({ useHasSupabaseSession: () => true }));
vi.mock("@/lib/rbac", () => ({ useCurrentPermissions: () => ({ roleKey: "hr", can: () => true, isLoading: false, isSuperAdmin: false }) }));
vi.mock("@/integrations/supabase/client", () => {
  const q = {
    select: () => q, eq: () => q, order: () => q,
    not: (...a: unknown[]) => { state.filters.push(a); return q; },
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: state.rows, error: null }).then(ok),
  };
  return { supabase: { from: () => q, storage: { from: () => ({ createSignedUrl: async (p: string) => { state.signed.push(p); return { data: { signedUrl: `https://files.test/${p}` }, error: null }; } }) } } };
});

let root: Root;
const box = () => document.querySelector("#help-finder-window");
const input = () => document.querySelector<HTMLInputElement>("[data-testid='help-finder-input']")!;
const rows = () => [...document.querySelectorAll("[data-testid='help-finder-result']")];
const floating = () => document.querySelector<HTMLButtonElement>("[data-help-button]")!;
const key = (target: EventTarget, k: string) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const pointer = (name: string, x: number) => act(async () => {
  floating().dispatchEvent(Object.assign(new MouseEvent(name, { bubbles: true, clientX: x, button: 0 }), { pointerId: 1 }));
});

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
  Element.prototype.scrollIntoView = () => {};
  localStorage.clear();
  Object.assign(state, {
    path: "/admin/payroll", signed: [], filters: [],
    rows: [
      film("run", "payroll", "Payroll — 01 Process monthly salary"),
      film("less", "payroll", "Payroll — 02 Why a salary is less"),
      film("reopen", "attendance", "Attendance — 04 Reopen an approved sheet"),
      film("old", "attendance", "Attendance — 01 Old guide", { file_path: "attendance/guides/old.pdf", mime_type: "application/pdf" }),
    ],
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><HelpFinder /></QueryClientProvider>));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ""; });

it("opens with the ? key, but not while someone is typing", async () => {
  const field = document.body.appendChild(document.createElement("input"));
  await key(field, "?");
  expect(box()).toBeNull();
  await key(document.body, "?");
  await settle();
  expect(box()).not.toBeNull();
  expect(rows()[0].textContent).toContain("Process monthly salary");
  expect(document.body.textContent).not.toContain("Old guide");
  expect(state.filters).toEqual([["file_path", "ilike", "%.pdf"]]);
  await key(input(), "Escape");
  await settle();
  expect(box()).toBeNull();
});

it("finds a problem typed in Hindi words and plays the chosen video with the keyboard", async () => {
  await act(async () => { window.dispatchEvent(new Event("radiant:help-open")); });
  await settle();
  await type("salary kam aayi");
  await settle();
  expect(rows()[0].textContent).toContain("Why a salary is less");
  expect(rows()[0].textContent).toContain("1:35");
  expect(rows()[0].textContent).toContain("Computer");
  expect(rows()[0].textContent).toContain("Solves: “salary kam aayi”");
  await key(input(), "ArrowDown");
  expect(rows()[1].getAttribute("aria-selected")).toBe("true");
  await key(input(), "ArrowUp");
  await key(input(), "Enter");
  await settle();
  expect(box()).toBeNull();
  expect(document.querySelector("[data-training-video] video")?.getAttribute("src")).toBe("https://files.test/payroll/videos/less.mp4");
});

it("says a video is coming when there are none", async () => {
  state.rows = [];
  await act(async () => { floating().click(); });
  await settle();
  expect(box()!.textContent).toContain("Video coming soon");
});

it("moves to the side it is dragged to and remembers it; a drag never opens help", async () => {
  Object.defineProperty(window, "innerWidth", { value: 400, configurable: true });
  floating().getBoundingClientRect = () => ({ left: 20, width: 48 }) as DOMRect;
  await pointer("pointerdown", 360);
  await pointer("pointermove", 40);
  await pointer("pointerup", 40);
  await act(async () => { floating().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
  expect(box()).toBeNull();
  expect(floating().dataset.side).toBe("left");
  expect(localStorage.getItem("radiant.help.side")).toBe("left");
  expect(document.documentElement.getAttribute("data-help-side")).toBe("left");
  await pointer("pointerdown", 40);
  await pointer("pointerup", 40);
  await act(async () => { floating().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
  expect(box()).not.toBeNull();
});
