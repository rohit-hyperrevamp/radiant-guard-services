import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { excelDateToIso } from "./excel-day";

describe("date headings of an Excel muster", () => {
  it.each(["Asia/Kolkata", "UTC"])("stay on their own day (%s)", (tz) => {
    const before = process.env.TZ;
    process.env.TZ = tz;
    try {
      // 46327..46331 are the serial numbers of 1 to 5 November 2026.
      const ws = XLSX.utils.aoa_to_sheet([[46327, 46328, 46329, 46330, 46331]]);
      for (const c of ["A1", "B1", "C1", "D1", "E1"]) ws[c].z = "dd-mmm";
      const buf = XLSX.write({ SheetNames: ["S"], Sheets: { S: ws } }, { type: "array", bookType: "xlsx" });
      const row = XLSX.utils.sheet_to_json<Date[]>(XLSX.read(buf, { cellDates: true }).Sheets.S, { header: 1, raw: true })[0];
      expect(row.map(excelDateToIso)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]);
    } finally {
      process.env.TZ = before;
    }
  });
});
