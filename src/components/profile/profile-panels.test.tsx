// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/SensitiveValue", () => ({ SensitiveValue: ({ field }: { field: string }) => <span data-hidden={field}>masked</span>, useSensitiveAccess: () => ({ canViewSensitive: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/components/assets/AssetsHeld", () => ({ AssetsHeld: () => null }));
vi.mock("@/components/EmployeeDocuments", () => ({ EmployeeDocuments: () => null }));

import { AboutPanel, PayPanel } from "./ProfilePanels";
import { CompletenessBand, type ProfileItems } from "./ProfileCompleteness";
import type { ProfileData } from "./types";
import { profileCompleteness } from "@/lib/profile-completeness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const empty = {
  id: "1", full_name: "Test Person", mobile: "9000000000", contacts: [], nominations: [], references: [], languages: [], experiences: [], educations: [],
  extra_curricular: [], criminal_history: {}, physical_health_full: {}, other_info: { pages_uan: "SECRET-UAN" }, compliance: { uan: "SECRET-UAN" }, bank_account_number: "SECRET-ACC",
} as unknown as ProfileData;
const itemsFor = (p: ProfileData, act_ = vi.fn()): ProfileItems => ({ summary: profileCompleteness(p as unknown as Record<string, unknown>), act: act_, busy: null });

let host: HTMLDivElement; let root: Root;
const draw = (node: React.ReactNode) => act(() => root.render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>));
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("profile panels", () => {
  it("empty parts collapse to one line and a one-tap add, never empty boxes", () => {
    const tapped = vi.fn();
    draw(<AboutPanel profile={empty} items={itemsFor(empty, tapped)} />);
    expect(host.textContent).toContain("Not added yet: email, gender");
    expect(host.textContent).not.toMatch(/Nothing recorded|No nominees|—/);
    const add = [...host.querySelectorAll("button")].find((b) => b.textContent === "Add present address")!;
    act(() => add.click());
    expect(tapped).toHaveBeenCalledWith(expect.objectContaining({ key: "present_address", how: "detail" }));
  });
  it("hidden numbers only ever go through SensitiveValue", () => {
    draw(<><AboutPanel profile={empty} items={itemsFor(empty)} /><PayPanel profile={empty} items={itemsFor(empty)} salary={{ isLoading: false, isError: false, data: null }} /></>);
    expect(host.innerHTML).not.toContain("SECRET");
    expect([...host.querySelectorAll("[data-hidden]")].map((n) => n.getAttribute("data-hidden"))).toEqual(["bank_account_number", "uan"]);
  });
  it("the ring lists the first missing items and opens the rest", () => {
    draw(<CompletenessBand items={itemsFor(empty)} />);
    const more = [...host.querySelectorAll("button")].find((b) => /more$/.test(b.textContent ?? ""))!;
    const before = host.querySelectorAll("button").length;
    act(() => more.click());
    expect(host.querySelectorAll("button").length).toBeGreaterThan(before);
  });
});
