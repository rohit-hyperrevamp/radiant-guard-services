import { describe, expect, it } from "vitest";
import { capDropdownOptions, DROPDOWN_CAP, filterDropdownOptions, indexDropdownOptions } from "./dropdown-search";

const options = [
  { value: "CLI4670", label: "Bank of Baroda Ram Nagar", hint: "Gujarat Ahmedabad" },
  { value: "CLI4091", label: "ANZ Acacia", hint: "Karnataka Bengaluru" },
  { value: "ITEM24", label: "Security Uniform Shirt", hint: "Large Blue" },
];
const indexed = indexDropdownOptions(options);

describe("smart dropdown matching", () => {
  it("finds client names in any word order and capitalization", () => {
    expect(filterDropdownOptions(indexed, "NAGAR bank")).toEqual([options[0]]);
  });
  it("finds clients by their client ID", () => {
    expect(filterDropdownOptions(indexed, "cli4091")).toEqual([options[1]]);
  });
  it("finds state and branch information with extra spaces and dots", () => {
    expect(filterDropdownOptions(indexed, " Ahmedabad.  Gujarat ")).toEqual([options[0]]);
  });
  it("finds inventory items by name and size", () => {
    expect(filterDropdownOptions(indexed, "large shirt")).toEqual([options[2]]);
  });
  it("requires every word and returns no unrelated options", () => {
    expect(filterDropdownOptions(indexed, "bank Karnataka")).toEqual([]);
  });
  it("clearing the search restores all options in the original order", () => {
    filterDropdownOptions(indexed, "uniform");
    expect(filterDropdownOptions(indexed, "")).toEqual(options);
    expect(indexed.map(({ option }) => option)).toEqual(options);
  });
  it("puts the exact name first, then names that start with the words", () => {
    const roles = indexDropdownOptions([
      { value: "d1", label: "Lady Security Guard" },
      { value: "d2", label: "Security Guard Supervisor" },
      { value: "d3", label: "Security Guard" },
    ]);
    expect(filterDropdownOptions(roles, "security guard").map((o) => o.value)).toEqual(["d3", "d2", "d1"]);
  });
});

describe("long dropdowns", () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ value: `v${i}`, label: `Site ${i}` }));
  it("draws at most 60 matches and says there are more", () => {
    const { shown, more } = capDropdownOptions(many, () => false);
    expect(shown).toEqual(many.slice(0, DROPDOWN_CAP));
    expect(more).toBe(true);
  });
  it("keeps the chosen value in the list even far down, in list order", () => {
    const { shown } = capDropdownOptions(many, (o) => o.value === "v400");
    expect(shown).toHaveLength(DROPDOWN_CAP);
    expect(shown.at(-1)?.value).toBe("v400");
    expect(shown[0].value).toBe("v0");
  });
  it("short lists stay whole", () => {
    expect(capDropdownOptions(many.slice(0, 60), () => false)).toEqual({ shown: many.slice(0, 60), more: false });
  });
});
