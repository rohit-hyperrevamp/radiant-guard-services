import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { compareMis, guessMisColumns, misNumber, readMisFile, readMisRows, type MisSite } from "./month-check-mis";

const site = (id: string, over: Partial<MisSite> = {}): MisSite => ({
  id, code: `CLI${id}`, name: `Site ${id}`, alias: null, sap: null, customerId: "org", customer: "Sample Org",
  duties: 30, ot: 0, amount: 30000, rates: [1000], ...over,
});
const row = (over: object) => ({ line: 2, code: "", sap: "", name: "", duties: 30, ot: null, rate: 1000, amount: 30000, ...over });

describe("reading the client's file", () => {
  it("finds the header row below a title and guesses the columns, never GST or month days", () => {
    const g = guessMisColumns([
      ["Billing for the month"],
      [],
      ["S.No", "Employee Name", "Location/Branch Name", "Branch SAP Code", "Month\nDays", "Billing Rate", "Per day Rate", "Working days", "OT & Night Duties", "OT & Night Amount", "Total     Billing Amt", "CGST @9%", "Grand Total"],
      [1, "Person A", "River Park", "X1", 26, 26000, 1000, 26, 2, 2000, 26000, 2340, 30680],
    ]);
    expect(g).toEqual({ headerRow: 2, columns: { sap: 3, name: 2, ot: 8, duties: 7, rate: 6, amount: 10, otAmount: 9 } });
  });
  it("adds a separate OT amount only when the rows prove the amount leaves it out", () => {
    const sheet = (amount: number) => [["Site Names", "Days Worked", "OT Days", "Day Rate", "Amount Without Tax", "OT Amount", "Amount With GST"], ["River Park", 26, 2, 1000, amount, 2000, 30680]];
    const read = (amount: number) => { const g = guessMisColumns(sheet(amount))!; return { col: g.columns.otAmount, amount: readMisRows({ rows: sheet(amount) }, g.headerRow, g.columns).rows[0].amount }; };
    expect(read(26000)).toEqual({ col: 5, amount: 28000 });
    expect(read(28000)).toEqual({ col: undefined, amount: 28000 });
  });
  it("knows a claimed amount before GST from one with GST", () => {
    expect(guessMisColumns([["Branch Name", "Worked Days", "Basic Billing Claimed", "GST@18%", "With GST Invoice Value"]])?.columns).toEqual({ name: 0, duties: 1, amount: 2 });
  });
  it("says so when nothing looks like a header", () => {
    expect(guessMisColumns([["a", "b"], [1, 2]])).toBeNull();
  });
  it("reads Indian number formats and leaves words alone", () => {
    expect(["₹1,23,456.50", "(120)", "-", "", "Rs. 90/-", "n/a", 0].map(misNumber)).toEqual([123456.5, -120, null, null, 90, null, 0]);
  });
  it("skips totals and counts number cells it could not read", () => {
    const r = readMisRows({ rows: [["Branch", "Days", "Amount"], ["River Park", 26, "abc"], ["Total", 26, 100], [null, 26, 100]] }, 0, { name: 0, duties: 1, amount: 2 });
    expect(r.rows).toEqual([{ line: 2, code: "", sap: "", name: "River Park", duties: 26, ot: null, rate: null, amount: null }]);
    expect(r.skipped).toBe(2);
    expect(r.unread).toBe(1);
  });
  it("repeats a merged branch name but never a merged amount", async () => {
    const ws = XLSX.utils.aoa_to_sheet([["Branch", "Duties", "Amount"], ["River Park", 10, 500], [null, 12, null]]);
    ws["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }, { s: { r: 1, c: 2 }, e: { r: 2, c: 2 } }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "MIS");
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const [sheet] = await readMisFile({ arrayBuffer: async () => bytes } as File);
    const r = readMisRows(sheet, 0, { name: 0, duties: 1, amount: 2 });
    expect(r.rows.map((x) => [x.name, x.duties, x.amount, x.line])).toEqual([["River Park", 10, 500, 2], ["River Park", 12, null, 3]]);
  });
});

describe("a sheet stretched by empty formatted cells", () => {
  it("keeps only the used rows and columns", async () => {
    const ws = XLSX.utils.aoa_to_sheet([["Branch", "Duties"], ["River Park", 10]]);
    ws["XFD40"] = { t: "s", v: " " };
    ws["!ref"] = "A1:XFD40";
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "MIS");
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const [sheet] = await readMisFile({ arrayBuffer: async () => bytes } as File);
    expect(sheet.rows).toEqual([["Branch", "Duties"], ["River Park", 10]]);
    // Still 16,384 columns wide; 40 rows keep the test quick on a busy machine.
  }, 30_000);
});

describe("matching", () => {
  const one = (r: object, sites: MisSite[]) => {
    const res = compareMis([row(r)], sites);
    return res.compared[0]?.site.id ?? res.onlyInMis[0].reason;
  };
  it("goes by our code, then SAP code, then the exact name or nickname", () => {
    const sites = [site("1", { sap: "0042" }), site("2", { alias: "Old Mill" }), site("3", { name: "Sample Org - HILL VIEW" })];
    expect(one({ code: "cli1" }, sites)).toBe("1");
    expect(one({ sap: "42" }, sites)).toBe("1");
    expect(one({ code: "42" }, sites)).toBe("1");
    expect(one({ name: "old  mill" }, sites)).toBe("2");
    expect(one({ name: "Hill View" }, sites)).toBe("3");
  });
  it("takes a branch name alone only inside the company the file is from", () => {
    const sites = [
      site("1", { name: "ABC FINANCE LIMITED- RIVER PARK-(500 (GL))", sap: "A1", customer: "ABC Finance - Rural" }),
      site("2", { name: "ABC FINANCE LTD - HILL VIEW-(501)", customer: "ABC Finance - Urban" }),
      site("3", { name: "XYZ BANK LTD - LAKE SIDE", customer: "XYZ Bank" }),
    ];
    const res = compareMis([row({ sap: "A1", name: "River Park" }), row({ sap: "Z9", name: "Hill View" }), row({ name: "Lake Side" })], sites);
    expect(res.compared.map((c) => [c.site.id, c.by]).sort()).toEqual([["1", "sap"], ["2", "name"]]);
    expect(res.onlyInMis.map((u) => u.label)).toEqual(["Lake Side"]);
  });
  it("never guesses: near names, shared codes and contradicting rows stay unmatched", () => {
    const sites = [site("1", { sap: "42" }), site("2", { sap: "42" }), site("3")];
    expect(one({ name: "Site" }, sites)).toBe("Name not found in Radiant");
    expect(one({ sap: "42" }, sites)).toBe("Code 42 is used by 2 of our clients");
    expect(one({ sap: "42", name: "Site 2" }, sites)).toBe("2");
    expect(one({ code: "CLI1", name: "Site 3" }, sites)).toBe("Code CLI1 and the name point to different clients");
  });
  it("takes the only client with work this month when an old and a new ID share a code", () => {
    expect(one({ sap: "42" }, [site("1", { sap: "42", duties: 0, amount: 0 }), site("2", { sap: "42" })])).toBe("2");
  });
});

describe("comparing", () => {
  it("adds up guard rows per client and flags duties, rate and amount", () => {
    const sites = [site("1", { duties: 57, amount: 57000 }), site("2"), site("3"), site("9", { customerId: "other" })];
    const res = compareMis([
      row({ code: "CLI1", duties: 26, ot: 1, amount: 27000 }), row({ code: "CLI1", duties: 26, ot: 2, amount: 28000, rate: 1050 }),
      row({ code: "CLI2" }),
      row({ name: "Unknown", amount: 10 }),
    ], sites);
    const [a, b] = res.compared;
    expect([a.site.id, a.theirs.duties, a.dutyGap, a.amountGap, a.differs]).toEqual(["1", 55, -2, -2000, ["duties", "rate", "amount"]]);
    expect([b.site.id, b.differs]).toEqual(["2", []]);
    expect(res.onlyInMis.map((u) => u.label)).toEqual(["Unknown"]);
    // Only the organizations in the file: another client's sites are not "missing" from it.
    expect(res.onlyInRadiant.map((s) => s.id)).toEqual(["3"]);
  });
  it("does not add OT twice when the duties column already has it", () => {
    expect(compareMis([row({ code: "CLI1", duties: 30, ot: 4 })], [site("1")], { dutiesIncludeOt: true }).compared[0].dutyGap).toBe(0);
  });
  it("keeps a missing figure missing instead of zero", () => {
    const c = compareMis([row({ code: "CLI1", rate: null, amount: null })], [site("1", { duties: null, amount: null })]).compared[0];
    expect([c.dutyGap, c.amountGap, c.oursMissing, c.differs]).toEqual([null, null, true, []]);
  });
});
