import { describe, expect, it } from "vitest";
import { otDuties, otHours, otHoursText, parseOtHours } from "./attendance-ot";

describe("extra duty as typed and as saved", () => {
  it("turns hours into duties by the person's own duty length, exactly", () => {
    expect(otDuties(5, "hours", 8)).toBe(0.625);
    expect(otDuties(5, "hours", 12)).toBe(0.4167);
    expect(otDuties(8, "hours", 8)).toBe(1);
    for (const shift of [8, 9, 12]) for (let h = 1; h <= 24; h++) expect(otHours(otDuties(h, "hours", shift), shift)).toBe(h);
  });
  it("half, one and two duties do not depend on the duty length", () => {
    for (const shift of [8, 12]) expect([0.5, 1, 2].map((d) => otDuties(d, "duties", shift))).toEqual([0.5, 1, 2]);
  });
  it("reads typed hours and refuses what is not a time", () => {
    expect(["5", "5.5", "5,5", "5:30", " 12 "].map(parseOtHours)).toEqual([5, 5.5, 5.5, 5.5, 12]);
    expect(["", "0", "-2", "25", "abc", "5:75", "."].map(parseOtHours)).toEqual([null, null, null, null, null, null, null]);
  });
  it("says hours in plain words", () => {
    expect([4, 1.5, 0.75].map(otHoursText)).toEqual(["4 h", "1 h 30 min", "45 min"]);
  });
});
