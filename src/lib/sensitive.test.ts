import { describe, expect, it } from "vitest";
import { maskRecord, maskSensitive, sensitiveAccessFor, sensitiveFieldOf, type SensitiveAccessRow } from "./sensitive";
import { permissionTargetForPath } from "./rbac-modules";

describe("maskSensitive", () => {
  it("masks Aadhaar to the last four", () => {
    expect(maskSensitive("aadhaar_number", "1234 5678 9012")).toBe("XXXX XXXX 9012");
    expect(maskSensitive("aadhaar_number", "123456789012")).toBe("XXXX XXXX 9012");
  });
  it("masks PAN, account, UAN and ESIC to the last four", () => {
    expect(maskSensitive("pan_number", "ABCDE1234F")).toBe("XXXXXX234F");
    expect(maskSensitive("bank_account_number", "001234567890")).toBe("XXXXXXXX7890");
    expect(maskSensitive("uan", "101234567890")).toBe("XXXXXXXX7890");
    expect(maskSensitive("esic_number", "3100123456")).toBe("XXXXXX3456");
  });
  it("never reveals a short value", () => {
    expect(maskSensitive("bank_account_number", "1234")).toBe("XXXX");
    expect(maskSensitive("pan_number", "AB")).toBe("XXXX");
  });
  it("keeps only the bank code of an IFSC and the year of a birth date", () => {
    expect(maskSensitive("bank_ifsc", "SBIN0001234")).toBe("SBINXXXXXXX");
    expect(maskSensitive("date_of_birth", "1990-05-17")).toBe("XX-XX-1990");
    expect(maskSensitive("date_of_birth", "17/05/1990")).toBe("XX-XX-1990");
    expect(maskSensitive("date_of_birth", "unknown")).toBe("XX-XX-XXXX");
  });
  it("leaves empty values empty", () => {
    expect(maskSensitive("aadhaar_number", "")).toBe("");
    expect(maskSensitive("aadhaar_number", null)).toBe("");
    expect(maskSensitive("pan_number", "   ")).toBe("");
  });
  it("never contains the full value", () => {
    for (const v of ["123456789012", "ABCDE1234F", "SBIN0001234", "001234567890"]) {
      for (const f of ["aadhaar_number", "pan_number", "bank_ifsc", "bank_account_number"] as const) {
        expect(maskSensitive(f, v)).not.toContain(v);
      }
    }
  });
});

describe("sensitiveFieldOf / maskRecord", () => {
  it("recognises field names and aliases", () => {
    expect(sensitiveFieldOf("aadhaar_number")).toBe("aadhaar_number");
    expect(sensitiveFieldOf("DOB")).toBe("date_of_birth");
    expect(sensitiveFieldOf("ifsc")).toBe("bank_ifsc");
    expect(sensitiveFieldOf("mobile")).toBeNull();
    expect(sensitiveFieldOf("full_name")).toBeNull();
  });
  it("masks every hidden key of a record and nothing else", () => {
    const out = maskRecord({ full_name: "Ram", mobile: "9876543210", aadhaar_number: "123456789012", pan_number: "", bank_ifsc: "HDFC0000123" });
    expect(out).toEqual({ full_name: "Ram", mobile: "9876543210", aadhaar_number: "XXXX XXXX 9012", pan_number: "", bank_ifsc: "HDFCXXXXXXX" });
  });
});

describe("sensitiveAccessFor", () => {
  const now = Date.parse("2026-12-12T10:00:00Z");
  const row = (p: Partial<SensitiveAccessRow>): SensitiveAccessRow => ({
    request_id: "r1", kind: "employee", subject_id: "e1", field: "aadhaar_number", status: "pending",
    expires_at: null, decision_note: null, created_at: "2026-12-12T09:00:00Z", ...p,
  });
  const base = { field: "aadhaar_number" as const, kind: "employee" as const, subjectId: "e1", isSelf: false, canViewSensitive: false, now };

  it("lets people see their own details and permission holders see everyone's", () => {
    expect(sensitiveAccessFor({ ...base, isSelf: true, rows: [] })).toEqual({ state: "allowed", basis: "self" });
    expect(sensitiveAccessFor({ ...base, canViewSensitive: true, rows: [] })).toEqual({ state: "allowed", basis: "permission" });
  });
  it("opens only the approved field of the approved person while the grant lasts", () => {
    const grant = row({ status: "approved", expires_at: "2026-12-13T09:00:00Z" });
    expect(sensitiveAccessFor({ ...base, rows: [grant] }).state).toBe("allowed");
    expect(sensitiveAccessFor({ ...base, field: "pan_number", rows: [grant] }).state).toBe("none");
    expect(sensitiveAccessFor({ ...base, subjectId: "e2", rows: [grant] }).state).toBe("none");
    expect(sensitiveAccessFor({ ...base, kind: "recruit", rows: [grant] }).state).toBe("none");
    const old = row({ status: "approved", expires_at: "2026-12-12T09:59:00Z" });
    expect(sensitiveAccessFor({ ...base, rows: [old] }).state).toBe("none");
  });
  it("reports a waiting request and the latest refusal with its reason", () => {
    expect(sensitiveAccessFor({ ...base, rows: [row({})] })).toEqual({ state: "pending", requestId: "r1" });
    expect(sensitiveAccessFor({ ...base, rows: [row({ status: "rejected", decision_note: "Not needed" })] })).toEqual({ state: "rejected", note: "Not needed" });
  });
  it("never grants access without a subject", () => {
    expect(sensitiveAccessFor({ ...base, subjectId: null, rows: [row({ status: "approved", expires_at: "2026-12-13T00:00:00Z" })] }).state).toBe("none");
  });
});

describe("permissionTargetForPath", () => {
  it("finds the sub-module that owns a page, else the module", () => {
    expect(permissionTargetForPath("/admin/duty-manager")?.sub).toBe("duty_manager");
    expect(permissionTargetForPath("/admin/customers/unit-manager")?.sub).toBe("unit_manager");
    expect(permissionTargetForPath("/admin/hr/recruitment/candidates/abc")).toEqual({ module: "recruitment", sub: "candidates" });
    expect(permissionTargetForPath("/admin/employees")).toEqual({ module: "employees", sub: null });
    expect(permissionTargetForPath("/nowhere")).toBeNull();
  });
});
