import { describe, expect, it } from "vitest";
import { hiringSides } from "./recruitment";

const access = (on: string[]) => (_m: string, s: string) => on.includes(s);

describe("sides of hiring", () => {
  it("limits a person to the side that is switched on", () => {
    expect(hiringSides(access(["staff_hiring"]))).toEqual(["non_billable"]);
    expect(hiringSides(access(["field_hiring"]))).toEqual(["billable"]);
  });
  it("gives both sides when neither or both are switched on", () => {
    expect(hiringSides(access([]))).toEqual(["billable", "non_billable"]);
    expect(hiringSides(access(["staff_hiring", "field_hiring"]))).toEqual(["billable", "non_billable"]);
  });
});
