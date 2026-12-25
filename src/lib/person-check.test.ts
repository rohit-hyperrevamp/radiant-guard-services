import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
const old = vi.hoisted(() => ({ find: vi.fn(), block: vi.fn() }));
vi.mock("@/lib/workflows", () => ({ findCandidateByAadhaar: old.find, fetchRehireBlockReason: old.block }));

import {
  checkPerson, employeeSection, fetchCreateFromAttendance, fetchTemporaryPeople, isAadhaar, isMobile, personCheckText, sheetStartDate, temporaryStateText, type PersonCheck, type TemporaryState,
} from "./person-check";

const missingFn = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
const person = { id: "p1", full_name: "Test Person", employee_code: "101", candidate_code: null, status: "inactive", unit_id: null, last_site: "Test Site", left_on: null };
beforeEach(() => { rpc.mockReset(); old.find.mockReset(); old.block.mockReset(); });

describe("numbers", () => {
  it("accepts an Aadhaar typed with spaces and only real mobile numbers", () => {
    expect(isAadhaar("9000 0000 0001")).toBe(true);
    expect(isAadhaar("90000000000")).toBe(false);
    expect(isMobile("6000000001")).toBe(true);
    expect(isMobile("1234567890")).toBe(false);
  });
});

describe("checkPerson", () => {
  it("asks by Aadhaar alone, or by mobile when there is no Aadhaar", async () => {
    rpc.mockResolvedValue({ data: { verdict: "new", by: "aadhaar" }, error: null });
    await checkPerson({ aadhaar: "9000 0000 0001", mobile: "6000000001" });
    expect(rpc).toHaveBeenLastCalledWith("person_check", { _aadhaar: "900000000001", _mobile: null, _exclude: null });
    await checkPerson({ mobile: "6000000001" });
    expect(rpc).toHaveBeenLastCalledWith("person_check", { _aadhaar: null, _mobile: "6000000001", _exclude: null });
  });
  it("uses the older lookup while the database is not updated, still stopping blacklisted and working people", async () => {
    rpc.mockResolvedValue(missingFn);
    old.find.mockResolvedValue(person);
    old.block.mockResolvedValue(null);
    expect((await checkPerson({ aadhaar: "900000000001" })).verdict).toBe("left");
    old.block.mockResolvedValue("Blacklisted");
    expect((await checkPerson({ aadhaar: "900000000001" })).verdict).toBe("blocked");
    old.block.mockResolvedValue(null);
    old.find.mockResolvedValue({ ...person, status: "active" });
    expect((await checkPerson({ aadhaar: "900000000001" })).verdict).toBe("active");
    old.find.mockResolvedValue(null);
    expect((await checkPerson({ aadhaar: "900000000001" })).verdict).toBe("new");
  });
  it("never turns a failed check into a new person", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "Too many checks" } });
    await expect(checkPerson({ aadhaar: "900000000001" })).rejects.toMatchObject({ message: "Too many checks" });
  });
});

describe("what the screen says", () => {
  const say = (c: Partial<PersonCheck>) => personCheckText({ verdict: "left", by: "aadhaar", person, ...c });
  it("names the person, the ID and the last site", () => {
    expect(say({}).detail).toBe("Test Person (101) last worked at Test Site.");
    expect(say({ verdict: "active" })).toMatchObject({ tone: "stop", title: "Already working with us" });
    expect(say({ verdict: "blocked", block_reason: "Do not rehire" })).toMatchObject({ tone: "stop", title: "Cannot be hired" });
    expect(say({ open_rehire: { id: "r", request_number: "RH-1" } }).title).toBe("Rehire already sent");
  });
});

describe("Employees page sections", () => {
  const at = (p: object) => employeeSection({ status: "active", is_enabled: true, employee_code: "101", ...p });
  it("puts each person in exactly one section", () => {
    expect(at({})).toBe("active");
    expect(at({ employee_code: "TEMP008" })).toBe("temporary");
    expect(at({ employee_code: "TEMP009", onboarding_details: { hire_kind: "regular" } })).toBe("to_complete");
    expect(at({ employee_code: "TEMP009", status: "inactive" })).toBe("inactive");
    expect(at({ is_enabled: false })).toBe("inactive");
    // Regular now: the note of how they started does not hold them back.
    expect(at({ onboarding_details: { hire_kind: "regular" } })).toBe("active");
  });
  it("says exactly what is missing, or who it waits on", () => {
    const s: TemporaryState = { candidate_id: "c", kind: "to_complete", missing: ["Photo", "Signature"], request_id: null, step_name: null, waiting_on: [], can_act: false, sent_back_note: null };
    expect(temporaryStateText(s)).toBe("2 missing: Photo, Signature");
    expect(temporaryStateText({ ...s, missing: [] })).toBe("All details filled");
    expect(temporaryStateText({ ...s, sent_back_note: "Photo not clear" })).toBe("Sent back: Photo not clear");
    expect(temporaryStateText({ ...s, request_id: "r", waiting_on: ["Test Head"] })).toBe("Waiting for approval · Test Head");
  });
});

describe("before the database is updated", () => {
  it("hides temporary hiring and the attendance button", async () => {
    rpc.mockResolvedValue(missingFn);
    expect(await fetchTemporaryPeople()).toBeNull();
    expect(await fetchCreateFromAttendance()).toBe("legacy");
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await fetchCreateFromAttendance()).toBe("off");
  });
});

it("starts a sheet person on their first marked day, never in the future", () => {
  expect(sheetStartDate([{ entry_date: "2026-12-05" }, { entry_date: "2026-12-02" }], "2026-11-21", "2026-12-26")).toBe("2026-12-02");
  expect(sheetStartDate([], "2026-11-21", "2026-12-26")).toBe("2026-11-21");
  expect(sheetStartDate([], "2027-01-01", "2026-12-26")).toBe("2026-12-26");
});
