import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { duplicateContractHeader } from "./contract-records";

describe("duplicate contract", () => {
  const src = {
    id: "old", created_at: "x", updated_at: "x", contract_code: "CON1", prospect_code: "P1", unit_id: "u", status: "active",
    start_date: "2026-01-01", end_date: "2026-12-31", gst_option: "igst_always", invoice_main_fills_posts: true,
    approval_status: "approved", approved_by: "boss", approved_at: "2026-01-01", signed_at: "2026-01-01",
    company_signature_data: "data:…", signed_pdf_url: "https://…", rejection_reason: "",
  };
  const copy = duplicateContractHeader(src, { contractCode: "CON2", prospectCode: "P2", createdBy: "me" });

  it("keeps every setting and takes the new codes", () => {
    expect(copy).toMatchObject({ contract_code: "CON2", prospect_code: "P2", created_by: "me", unit_id: "u", start_date: "2026-01-01", end_date: "2026-12-31", gst_option: "igst_always", invoice_main_fills_posts: true });
    for (const k of ["id", "created_at", "updated_at"]) expect(copy).not.toHaveProperty(k);
  });

  it("is inactive, unsigned and waits for its own approval", () => {
    expect(copy).toMatchObject({ status: "inactive", approval_status: "pending", approved_by: null, approved_at: null, signed_at: null });
  });

  it("never sends null to a column the database requires", () => {
    for (const k of ["company_signature_data", "signed_pdf_url", "rejection_reason"]) expect(copy[k]).toBe("");
  });
});
