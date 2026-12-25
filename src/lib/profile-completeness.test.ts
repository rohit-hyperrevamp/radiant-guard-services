import { describe, expect, it } from "vitest";
import { profileCompleteness, readableOtherInfo, type MyItems, type MyPendingRow } from "./profile-completeness";

const full = {
  photo_url: "p", aadhaar_image_url: "a", aadhaar_back_image_url: "b", pan_image_url: "c", signature_url: "d",
  aadhaar_number: "x", pan_number: "x", bank_account_number: "x", bank_ifsc: "x", bank_name: "x", date_of_birth: "2000-01-01",
  present_address1: "x", permanent_address1: "x", emergency_contact_mobile: "x",
};
const ask = (missing: string[], missing_details: string[] = []): MyPendingRow[] => [{ id: "1", purpose: "onboarding", start_date: null, missing, missing_details, due: null }];
const sent = (files: [string, string][] = [], details: [string, string][] = []): MyItems => {
  const row = ([key, status]: [string, string]) => ({ key, status: status as "submitted", note: status === "rejected" ? "Blurred" : null, created_at: "", reviewed_at: null });
  return { files: files.map(row), details: details.map(row) };
};
const stateOf = (r: ReturnType<typeof profileCompleteness>, key: string) => r.items.find((i) => i.key === key)?.state;

describe("profile completeness", () => {
  it("is 100% only when everything is on record", () => {
    const r = profileCompleteness(full);
    expect(r).toMatchObject({ pct: 100, toDo: [], withHr: [] });
    expect(r.done).toBe(r.total);
    expect(profileCompleteness({ ...full, bank_name: " " }).pct).toBeLessThan(100);
  });
  it("lists the exact missing items, sent-back ones first with HR's note", () => {
    const r = profileCompleteness({ ...full, bank_name: "", pan_image_url: "" }, ask(["pan"]), sent([["pan", "rejected"]]));
    expect(r.toDo.map((i) => [i.key, i.state, i.how])).toEqual([["pan", "again", "file"], ["bank_name", "missing", "detail"]]);
    expect(r.toDo[0].note).toBe("Blurred");
  });
  it("something waiting for HR is neither missing nor done", () => {
    const r = profileCompleteness({ ...full, bank_ifsc: "", signature_url: "" }, [], sent([["signature", "submitted"]], [["bank_ifsc", "submitted"]]));
    expect(r.toDo).toEqual([]);
    expect(r.withHr.map((i) => i.key).sort()).toEqual(["bank_ifsc", "signature"]);
    expect(r.pct).toBeLessThan(100);
  });
  it("does not ask for a file HR's list does not ask for", () => {
    expect(stateOf(profileCompleteness({ ...full, signature_url: "" }), "signature")).toBeUndefined();
    expect(stateOf(profileCompleteness({ ...full, signature_url: "" }, ask(["signature"])), "signature")).toBe("missing");
  });
  it("letters go through the checklist and details a person cannot type go through HR", () => {
    const r = profileCompleteness(full, ask(["signed_offer"], ["exit_reason"]));
    expect(r.toDo.map((i) => [i.key, i.how])).toEqual([["exit_reason", "hr"], ["signed_offer", "checklist"]]);
  });
  it("other info shows only simple family details, never import data or hidden numbers", () => {
    expect(readableOtherInfo({ father_name: "A B", pages_uan: "1", pages_profile: { a: 1 }, spouse_name: null })).toEqual([{ label: "Father's name", value: "A B" }]);
  });
});
