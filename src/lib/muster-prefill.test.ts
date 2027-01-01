import { describe, expect, it } from "vitest";
import { blankMusterHtml, isGreySunday, isUsualOff, MUSTER_LEGEND, MUSTER_LINES_NOTE, sheetTakesNames, suggestedLine } from "./muster-prefill";

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10));
const sheet = (people: Parameters<typeof blankMusterHtml>[0]["people"], emptyRows = 2) =>
  blankMusterHtml({ client: "Sample <Client>", address: "", provider: { name: "Radiant", address: "" }, month: "January 2027", period: "", dates: days("2027-01-01", 31), people, emptyRows });

describe("names on a sheet nobody has filled", () => {
  it("knows the usual weekly off, never before joining", () => {
    expect(isUsualOff({ weekly_off: 0 }, "2027-01-03")).toBe(true); // a Sunday
    expect(isUsualOff({ weekly_off: 2 }, "2027-01-03")).toBe(false);
    expect(isUsualOff({ weekly_off: 0, doj: "2027-01-05" }, "2027-01-03")).toBe(false);
    expect(isUsualOff({ weekly_off: null }, "2027-01-03")).toBe(false);
    expect(isUsualOff(undefined, "2027-01-03")).toBe(false);
  });
  it("greys every Sunday, except when that week's off is already marked", () => {
    const none = () => "";
    expect(days("2027-01-01", 31).filter((d) => isGreySunday(d, null, none))).toEqual(["2027-01-03", "2027-01-10", "2027-01-17", "2027-01-24", "2027-01-31"]);
    const friday = (d: string) => (d === "2027-01-08" ? "WO" : "P");
    expect(isGreySunday("2027-01-10", null, friday)).toBe(false); // off on Friday of that week
    expect(isGreySunday("2027-01-17", null, friday)).toBe(true);
    expect(isGreySunday("2027-01-03", "2027-01-05", none)).toBe(false); // before joining
  });
  it("fills names only while the sheet is being filled", () => {
    const o = { editable: true, status: "draft", periodEnd: "2027-01-31", today: "2027-01-10", marks: 5 };
    expect(sheetTakesNames(o)).toBe(true);
    expect(sheetTakesNames({ ...o, today: "2027-02-02" })).toBe(false); // finished and already marked
    expect(sheetTakesNames({ ...o, today: "2027-02-02", marks: 0 })).toBe(true);
    expect(sheetTakesNames({ ...o, editable: false })).toBe(false);
    expect(sheetTakesNames({ ...o, status: "submitted" })).toBe(false);
  });
  it("gives one line a person: last month's post and duty length", () => {
    const lines = [{ designation_id: "a", shift_hours: 8 }, { designation_id: "b", shift_hours: 8 }, { designation_id: "b", shift_hours: 12 }];
    expect(suggestedLine(lines, { designation_id: "b", shift_hours: 12 })).toEqual([lines[2]]);
    expect(suggestedLine(lines, { designation_id: "b", shift_hours: 9 })).toEqual([lines[1]]);
    expect(suggestedLine(lines, { designation_id: "x", shift_hours: 8 })).toEqual([lines[0]]);
    expect(suggestedLine([], { designation_id: "b", shift_hours: 8 })).toEqual([]);
  });
});

describe("blank sheet to print", () => {
  it("prints names, grey weekly offs, two lines a person, empty lines and the legend", () => {
    const html = sheet([{ code: "91001", name: "A & B", post: "Guard (8h)", weeklyOff: 0 }, { code: "91002", name: "C", post: "Guard", weeklyOff: null }]);
    expect(html.match(/class="wo"/g)).toHaveLength(5); // five Sundays in January 2027
    expect(html.match(/>Regular</g)).toHaveLength(4);
    expect(html.match(/OT \/ ED<br>hours/g)).toHaveLength(4);
    expect(html).toContain("A &amp; B");
    expect(html).toContain("Sample &lt;Client&gt;");
    for (const x of MUSTER_LEGEND) expect(html).toContain(x);
    expect(html).toContain(MUSTER_LINES_NOTE);
  });
  it("the scanner knows this sheet by its own words", async () => {
    for (const m of [await import("./attendance-ocr-v2.server"), await import("./attendance-ocr.server")]) {
      expect(m.SHEET_MARK_RULES).toContain("RADIANT'S PRINTED BLANK SHEET");
      expect(m.SHEET_MARK_RULES).toContain("Second line = OT / ED");
      expect(m.SHEET_MARK_RULES).toContain("NOT a worked weekly off");
    }
    expect(MUSTER_LINES_NOTE).toMatch(/Second line = OT \/ ED .*write HOURS only/);
  });
});
