// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({ select: () => ({ order: async () => ({ data: [], error: null }) }) }), rpc: async () => ({ data: null, error: null }) } }));
vi.mock("@/lib/supabase-batch", () => ({ fetchAllPages: async () => [] }));
vi.mock("@/lib/use-fo-unit-scope", () => ({ useFieldOfficerUnitScope: () => ({ isFieldOfficer: false, unitIds: new Set(), candidateId: null }) }));
vi.mock("@/lib/platform-settings", () => ({ useEmployeeVerificationEnabled: () => ({ enabled: false }) }));
vi.mock("@/lib/workflows", () => ({ fetchRehireBlockReason: async () => null, createRehireRequest: vi.fn(), uploadRehireDocument: vi.fn() }));
vi.mock("@/lib/onboarding-followups", async (orig) => ({
  ...(await orig<object>()),
  fetchRehireOfficers: async () => [],
  fetchOldDetails: async () => ({ employee_code: "1234", site: "Sample Client", designation: "Security Guard", field_officer: "Sample Officer", joined_on: "2025-03-01", left_on: "2026-01-30", reason: "Resignation", uniform_pieces: 2 }),
}));
import { RehireRequestDialog } from "./RehireRequestDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
describe("Rehire form", () => {
  it("shows who the person was, and asks for the new joining date and field officer", async () => {
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => root.render(<QueryClientProvider client={new QueryClient()}><RehireRequestDialog open confirmed onOpenChange={() => {}}
      match={{ id: "x", full_name: "Sample Guard", employee_code: "1234", candidate_code: null, mobile: null, status: "inactive", aadhaar_number: null }} /></QueryClientProvider>));
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    const box = document.querySelector('[data-testid="rehire-old-job"]')!.textContent!;
    for (const t of ["1234", "Sample Client", "Security Guard", "Sample Officer", "01 Mar 2025 to 30 Jan 2026", "Resignation", "2 pieces"]) expect(box).toContain(t);
    expect(document.querySelector("#rehire-joining")!.textContent).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(document.querySelector('[aria-label="Field officer"]')).toBeTruthy();
    expect(document.body.textContent).toContain("new employee ID");
    act(() => root.unmount());
  });
});
