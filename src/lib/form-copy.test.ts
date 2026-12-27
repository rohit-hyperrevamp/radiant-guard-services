import { describe, expect, it } from "vitest";
import { plainDbError, saveConfirmCopy } from "./form-copy";

describe("saveConfirmCopy", () => {
  it("asks to create a new record without edit wording", () => {
    const copy = saveConfirmCopy("Create organization");
    expect(copy.title).toBe("Create this organization?");
    expect(copy.description).not.toMatch(/applied to this record/);
    expect(copy.confirmText).toBe("Yes, create");
  });
  it("handles add and bare labels", () => {
    expect(saveConfirmCopy("Add rule").title).toBe("Add this rule?");
    expect(saveConfirmCopy("Create").title).toBe("Create this record?");
  });
  it("uses save wording for edits", () => {
    expect(saveConfirmCopy("Save changes").title).toBe("Save changes?");
    // New entries are not "edits applied to this record".
    expect(saveConfirmCopy("Save record").title).toBe("Save this record?");
    expect(saveConfirmCopy("Save", "Add toll").title).toBe("Add this toll?");
    expect(saveConfirmCopy("Save", "Edit PUC").title).toBe("Save changes?");
    expect(saveConfirmCopy("Update").title).toBe("Save changes?");
  });
  it("has specific wording for submit and approve", () => {
    expect(saveConfirmCopy("Submit").title).toBe("Submit now?");
    expect(saveConfirmCopy("Approve").confirmText).toBe("Yes, approve");
  });
});

describe("plainDbError", () => {
  it("hides raw Postgres errors", () => {
    const msg = plainDbError("UPDATE requires a WHERE clause", "organization");
    expect(msg).not.toMatch(/WHERE/);
    expect(msg).toMatch(/organization/);
  });
  it("maps common causes", () => {
    expect(plainDbError("new row violates row-level security policy")).toMatch(/permission/);
    expect(plainDbError('duplicate key value violates unique constraint "customers_code_key"', "organization")).toMatch(/already exists/);
    expect(plainDbError("TypeError: Failed to fetch")).toMatch(/connection/);
    expect(plainDbError('null value in column "name" violates not-null constraint')).toMatch(/required/);
  });
  it("keeps messages that are already plain", () => {
    expect(plainDbError("Organisation ID already exists")).toBe("Organisation ID already exists");
    expect(plainDbError("You do not have permission to change clients")).toBe("You do not have permission to change clients");
  });
  it("keeps the real reason when it carries an employee ID, odometer reading or amount", () => {
    for (const m of ["End km cannot be less than start km (45210)", "Employee 42501 already has a login", "Serial WT-1 is with employee 57014", "Principal 95000.00 is more than the outstanding 90832.78 on this loan", "Site CLI4401 has no contract"])
      expect(plainDbError(m)).toBe(m);
    expect(plainDbError("ERROR: 42501")).toMatch(/permission/);
    expect(plainDbError("SQLSTATE 57014")).toMatch(/too long/);
  });
  it("has a fallback for empty input", () => {
    expect(plainDbError("", "client")).toMatch(/client/);
  });
});

describe("saveConfirmCopy plural nouns", () => {
  it("asks about 'these client details', not 'this client details'", () => {
    const c = saveConfirmCopy("Save client details");
    expect(c.title).toBe("Save these client details?");
    expect(c.description.startsWith("These client details will be saved")).toBe(true);
    expect(saveConfirmCopy("Save toll").title).toBe("Save this toll?");
  });
});
