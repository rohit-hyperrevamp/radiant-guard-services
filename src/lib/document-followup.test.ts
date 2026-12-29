import { describe, it, expect } from "vitest";
import { documentDateRange, documentStatus, documentEvidence, missingDocumentDetails, followupRequestText, type DocumentPolicy, itemsLeftText, itemTicks } from "./document-followup";
const policy: DocumentPolicy = { purpose: "onboarding", required_keys: Array.from({ length: 10 }, (_, i) => `doc${i}`), deadline_days: 10, owner_candidate_id: null };
const person = { id: "1", name: "Person", code: "42", purpose: "onboarding" as const, start: "2026-11-16", received: [] };
describe("required document follow-up", () => {
  it("keeps last working date and exit reason pending for a disabled employee with no exit details", () => {
    expect(missingDocumentDetails({ is_enabled: false }, ["last_working_date", "exit_reason"])).toEqual(["last_working_date", "exit_reason"]);
    expect(missingDocumentDetails({ offboarding_details: { date_of_last_working: "2026-11-17", reason_text: "Resigned" } }, ["last_working_date", "exit_reason"])).toEqual([]);
  });
  it("keeps exit details overdue even after all required files are received", () => {
    const exitPolicy: DocumentPolicy = { ...policy, purpose: "offboarding", required_keys: ["resignation", "id_card"] };
    const result = documentStatus({ ...person, purpose: "offboarding", received: ["resignation", "id_card"], missingDetails: ["last_working_date"] }, exitPolicy, "2026-11-27");
    expect(result.missing).toEqual([]); expect(result.overdue).toBe(true);
  });
  it("limits six months to the inclusive joining/action-date range", () => { expect(documentDateRange("6months", "2026-11-16")).toEqual({ from: "2026-05-16", to: "2026-11-16", valid: true }); });
  it("limits one year to the inclusive joining/action-date range", () => { expect(documentDateRange("1year", "2026-11-16")).toEqual({ from: "2025-11-16", to: "2026-11-16", valid: true }); });
  it("limits two years to the inclusive joining/action-date range", () => { expect(documentDateRange("2years", "2026-11-16")).toEqual({ from: "2024-11-16", to: "2026-11-16", valid: true }); });
  it("uses exactly the selected custom dates", () => { expect(documentDateRange("custom", "2026-11-16", "2026-01-01", "2026-03-31")).toEqual({ from: "2026-01-01", to: "2026-03-31", valid: true }); });
  it("rejects reversed, incomplete and invalid custom ranges", () => { for (const [from,to] of [["2026-03-31","2026-01-01"],["","2026-11-16"],["2026-02-30","2026-11-16"]]) expect(documentDateRange("custom", "2026-11-16", from, to).valid).toBe(false); });
  it("all dates includes records with no recorded action date", () => { expect(documentDateRange("all", "2026-11-16")).toEqual({ from: null, to: null, valid: true }); });
  it("clamps a leap-day year range to the last valid day", () => { expect(documentDateRange("1year", "2024-02-29").from).toBe("2023-02-28"); });
  it("shows all ten missing when no files exist", () => { expect(documentStatus(person, policy, "2026-11-16").missing).toHaveLength(10); });
  it("shows eight pending when two of ten are received", () => { expect(documentStatus({ ...person, received: ["doc0", "doc1", "doc1"] }, policy, "2026-11-16").missing).toHaveLength(8); });
  it("sets a ten-day deadline without becoming overdue on the due day", () => { const s = documentStatus(person, policy, "2026-11-26"); expect(s.due).toBe("2026-11-26"); expect(s.overdue).toBe(false); expect(documentStatus(person, policy, "2026-11-27").overdue).toBe(true); });
  it("supports a five-day submission policy", () => { expect(documentStatus(person, { ...policy, deadline_days: 5 }, "2026-11-16").due).toBe("2026-11-21"); });
  it("does not treat typed identity numbers as uploaded documents", () => { expect(documentEvidence({ aadhaar_number: "123456789012", pan_number: "ABCDE1234F" })).toEqual([]); });
  it("does not count an unsigned generated letter as a signed upload", () => {
    expect(documentEvidence({ rendered_body: "draft", signed_at: null })).not.toContain("signed_appointment");
    expect(documentStatus({ ...person, received: [] }, { ...policy, required_keys: ["signed_appointment"] }, "2026-11-16").missing).toEqual(["signed_appointment"]);
    expect(documentStatus({ ...person, received: ["signed_appointment"] }, { ...policy, required_keys: ["signed_appointment"] }, "2026-11-16").missing).toEqual([]);
  });
  it("reuses verified Aadhaar and real exit uploads for rehire", () => { expect(documentEvidence({ other_info: { digilocker_verified: true }, offboarding_details: { exit_documents: [{ key: "resignation_letter", collected: true, file_url: "private" }] } })).toEqual(["aadhaar_front", "aadhaar_back", "resignation"]); });
  it("does not invent a deadline when the lifecycle date is missing", () => { expect(documentStatus({ ...person, start: null }, policy, "2026-11-16").due).toBeNull(); });
  it("request message lists missing details and documents with the deadline", () => { const t = followupRequestText("Ravi", ["pan"], ["bank_ifsc"], "2026-11-26"); expect(t).toContain("- Bank IFSC"); expect(t).toContain("- PAN card (copy)"); expect(t).toContain("2026-11-26"); });
});

describe("what is left for a person", () => {
  const p = { id: "1", name: "A", code: "1", purpose: "temporary" as const, start: null, received: [], due: null, overdue: false,
    missing: ["photo"], missingDetails: ["bank_account", "bank_ifsc"], required: ["photo", "aadhaar_front"], requiredDetails: ["mobile", "bank_account", "bank_ifsc"] };
  it("counts documents and details", () => {
    expect(itemsLeftText(p)).toBe("1 document left · 2 details left");
    expect(itemsLeftText({ missing: [], missingDetails: [] })).toBeNull();
  });
  it("ticks what is done", () => {
    expect(itemTicks(p).map((x) => `${x.label}:${x.done}`)).toEqual(["Photograph:false", "Aadhaar front:true", "Mobile number:true", "Bank account number:false", "Bank IFSC:false"]);
  });
});
