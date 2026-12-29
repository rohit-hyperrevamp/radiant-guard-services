// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ check: vi.fn(), create: vi.fn(), same: vi.fn(async () => [] as unknown[]) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/person-check", async (original) => ({
  ...(await original<typeof import("@/lib/person-check")>()),
  checkPerson: api.check, createTemporaryEmployee: api.create, findSameName: api.same,
}));
vi.mock("@/lib/unit-designations", () => ({ useUnitDesignations: () => ({ data: [{ id: "r1", name: "Guard", inContract: true }], isLoading: false, isSuccess: true }) }));
vi.mock("@/components/SensitiveValue", () => ({
  SensitiveInput: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <input aria-label="Aadhaar" value={value} onChange={(e) => onChange(e.target.value)} />,
}));
vi.mock("@/components/RehireRequestDialog", () => ({ RehireRequestDialog: ({ open }: { open: boolean }) => (open ? <p>rehire form</p> : null) }));
vi.mock("@/components/CameraCaptureDialog", () => ({ CameraCaptureDialog: () => null }));

import { AddPersonDialog, type SheetPlace } from "./AddPersonDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = () => {};
let root: Root | null = null;
const cleanup = () => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (name: string | RegExp) => [...document.querySelectorAll("button")].find((b) => (typeof name === "string" ? b.textContent!.trim() === name : name.test(b.textContent!)));
const press = async (name: string | RegExp) => {
  const b = button(name);
  if (!b) throw new Error(`No button ${name}: ${document.body.textContent}`);
  act(() => b.click());
  await settle();
};
const text = () => document.body.textContent!;

const person = { id: "p1", full_name: "Test Person", employee_code: "101", candidate_code: null, status: "inactive", unit_id: null, last_site: "Test Site", left_on: null };
const show = (over: Partial<React.ComponentProps<typeof AddPersonDialog>> = {}) => {
  const props = { open: true, onOpenChange: vi.fn(), onRegular: vi.fn(), onOpenRecord: vi.fn(), temporaryReady: true, units: [{ id: "u1", name: "Test Site" }], ...over };
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root!.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AddPersonDialog {...props} /></QueryClientProvider>));
  return props;
};
const typeAadhaar = async () => {
  const box = document.querySelector<HTMLInputElement>('[aria-label="Aadhaar"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "900000000001");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};

beforeEach(() => { api.check.mockReset(); api.create.mockReset(); api.same.mockReset().mockResolvedValue([]); });
afterEach(cleanup);

it("a new person: the number is checked by itself and carried into the full form", async () => {
  api.check.mockResolvedValue({ verdict: "new", by: "aadhaar" });
  const p = show();
  await typeAadhaar();
  await press(/Permanent/);
  expect(p.onRegular).toHaveBeenCalledWith({ aadhaar: "900000000001", mobile: "", fullName: "" });
});

it("a person who left is shown with one button that opens the rehire request", async () => {
  api.check.mockResolvedValue({ verdict: "left", by: "aadhaar", person });
  show();
  await typeAadhaar();
  await press("Send for rehire");
  expect(text()).toContain("rehire form");
  expect(button(/different person/)).toBeUndefined();
});

it("a working or blacklisted person can never be added again", async () => {
  api.check.mockResolvedValue({ verdict: "active", by: "aadhaar", person: { ...person, status: "active" } });
  const p = show();
  await typeAadhaar();
  await press("View employee");
  expect(p.onOpenRecord).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }), "view");
  cleanup();
  api.check.mockResolvedValue({ verdict: "blocked", by: "aadhaar", person, block_reason: "Do not rehire" });
  show();
  await typeAadhaar();
  expect(text()).toContain("Cannot be hired");
  expect(button(/rehire|Regular|Temporary|View/)).toBeUndefined();
});

it("a failed check does not let the person through", async () => {
  api.check.mockRejectedValue(new Error("No connection"));
  show();
  await typeAadhaar();
  expect(document.querySelector('[role="alert"]')!.textContent).toContain("No connection");
  expect(button(/Temporary/)).toBeUndefined();
});

it("temporary asks for mobile and photo before saving", async () => {
  api.check.mockResolvedValue({ verdict: "new", by: "aadhaar" });
  show();
  await typeAadhaar();
  await press(/Temporary/);
  await press("Send request");
  expect(text()).toContain("Take a photo of the person");
  expect(text()).toContain("Choose for how long");
  expect(text()).toContain("Enter the address");
  expect(text()).toContain("Enter the mobile number");
  expect(api.create).not.toHaveBeenCalled();
});

it("from a sheet: created once with the sheet's details, then put on the sheet", async () => {
  api.create.mockResolvedValue({ id: "n1", employee_code: "TEMP008", full_name: "Sheet Person" });
  const onPlace = vi.fn(async () => {});
  const sheet: SheetPlace = { unitId: "u1", siteName: "Test Site", name: "Sheet Person", sheetCode: "777", designationId: "r1", reliever: false, startDate: "2026-12-02", onPlace };
  const p = show({ sheet });
  await press("Aadhaar not at hand");
  await press("Continue without a number");
  await press(/Regular/);
  await press("Create and put on sheet");
  expect(p.onOpenChange).toHaveBeenCalledWith(false);
  expect(api.create).toHaveBeenCalledTimes(1);
  expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ fullName: "Sheet Person", kind: "regular", fromAttendance: true, sheetCode: "777", startDate: "2026-12-02", unitId: "u1", designationId: "r1" }));
  expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: "n1", created: true }), "r1");
});

it("from a sheet: somebody with the same name can be used instead of a duplicate", async () => {
  api.same.mockResolvedValue([{ id: "p9", full_name: "Sheet Person", employee_code: "909", last_site: "Test Site", working: true, blocked: false }]);
  const onPlace = vi.fn(async () => {});
  show({ sheet: { unitId: "u1", siteName: "Test Site", name: "Sheet Person", designationId: "r1", reliever: false, startDate: "2026-12-02", onPlace } });
  await press("Aadhaar not at hand");
  await press("Continue without a number");
  await press(/Temporary/);
  await press("Use this person");
  expect(onPlace).toHaveBeenCalledWith({ id: "p9", full_name: "Sheet Person", employee_code: "909", created: false }, "r1");
  expect(api.create).not.toHaveBeenCalled();
});

it("a request sent back by Recruitment is corrected and sent again, not added twice", async () => {
  api.check.mockResolvedValue({ verdict: "in_progress", by: "aadhaar", person: { ...person, employee_code: null, status: "rejected", sent_back: { note: "Photo not clear" } } });
  show();
  await typeAadhaar();
  expect(text()).toContain("Photo not clear");
  await press("Correct and send again");
  expect(text()).toContain("For how long");
  expect([...document.querySelectorAll("input")].some((i) => i.value === "Test Person")).toBe(true);
});

it("the period says until when the app works", async () => {
  api.check.mockResolvedValue({ verdict: "new", by: "aadhaar" });
  show();
  await typeAadhaar();
  await press(/Temporary/);
  await press("3 days");
  expect(text()).toMatch(/App works from .+ to .+, then closes by itself/);
});
