import { describe, expect, it } from "vitest";
import { employeeCodePrefix, employeePickerSearchFilters, mergeEmployeeMatches } from "./employee-picker-search";

describe("employee picker search", () => {
  it("searches employee 28199 by employee ID as well as phone", () => {
    expect(employeePickerSearchFilters("28199")).toEqual([
      "employee_code.ilike.%28199%,mobile.ilike.%28199%",
    ]);
  });
  it("normalizes an Indian phone without discarding employee ID search", () => {
    expect(employeePickerSearchFilters("+91 98765 43210")).toEqual([
      "employee_code.ilike.%919876543210%,mobile.ilike.%9876543210%",
    ]);
  });
  it("keeps any-word-order name searches", () => {
    expect(employeePickerSearchFilters("Kumar Satheesh")).toEqual([
      "full_name.ilike.%kumar%,employee_code.ilike.%kumar%,mobile.ilike.%kumar%",
      "full_name.ilike.%satheesh%,employee_code.ilike.%satheesh%,mobile.ilike.%satheesh%",
    ]);
  });
});

describe("exact employee ID", () => {
  const person = (id: string, employee_code: string, full_name = "Asha Test", mobile = "") => ({ id, employee_code, full_name, mobile });
  it("asks for the ID on its own only when the text can be one", () => {
    expect(employeeCodePrefix(" 281 ")).toBe("281");
    expect(employeeCodePrefix("TEMP001")).toBe("TEMP001");
    expect(employeeCodePrefix("asha")).toBeNull();
    expect(employeeCodePrefix("asha 28")).toBeNull();
    expect(employeeCodePrefix("28%")).toBeNull();
  });
  it("puts the exact ID first even when the limited search missed it, or it is inactive", () => {
    const bySearch = [person("a", "128199"), person("b", "5", "Asha", "9828199000")];
    const byCode = [person("x", "28199"), person("y", "281990")];
    const out = mergeEmployeeMatches("28199", byCode, bySearch, (p) => (p.id === "x" ? 1 : 0));
    expect(out[0].id).toBe("x");
    expect(out.map((p) => p.id).sort()).toEqual(["a", "b", "x", "y"]);
  });
  it("lists nobody twice and keeps the order without a search", () => {
    const rows = [person("a", "1"), person("b", "2")];
    expect(mergeEmployeeMatches("", [], rows)).toEqual(rows);
    expect(mergeEmployeeMatches("1", [rows[0]], rows)).toHaveLength(2);
  });
  it("searches the caller's extra columns too", () => {
    expect(employeePickerSearchFilters("c12", ["candidate_code"])).toEqual([
      "full_name.ilike.%c12%,employee_code.ilike.%c12%,mobile.ilike.%c12%,candidate_code.ilike.%c12%",
    ]);
  });
});
