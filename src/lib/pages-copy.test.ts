import { describe, expect, it } from "vitest";
import { cleanRecord, copyRow, fileKind, pageOf, pagesDay, safePagesPath, type CopySpec } from "./pages-copy";

const spec: CopySpec = { path: "/api/employee-deduction-payment", what: "list", kind: "deduction_recovery", module: "payroll", until: "2026-11", at: { employee: ["employee.employee_id"], name: ["employee.name"], date: ["installment_date"], title: ["deduction_type.name"], amount: ["amount"], status: ["payment_mode"] } };

describe("copying the old Pages lists", () => {
  it("reads only, and only on Pages", () => {
    for (const p of ["/api/challans", "/paysheet-reports/epf-summary/download?month=2026-11", "/attendance/reports/combined-muster-roll/download"]) expect(safePagesPath(p)).toBe(true);
    for (const p of ["https://x.y/api/challans", "/api/../login", "/api/regular-payrolls/generate", "/api/employees/5/delete", "/logout", "/api//x", "/api/paysheets/approve"]) expect(safePagesPath(p)).toBe(false);
  });
  it("keeps the day in India", () => {
    expect(pagesDay("2026-10-31T18:30:00.000000Z")).toBe("2026-11-01");
    expect(pagesDay("2026-11")).toBe("2026-11-01");
    expect(pagesDay("2026-11-09 10:00:00")).toBe("2026-11-09");
    expect(pagesDay("")).toBeNull();
  });
  it("turns a record into a line and leaves December out", () => {
    const r = { id: 9, amount: "1,250.50", installment_date: "2026-10-31T18:30:00.000000Z", employee: { employee_id: "22069", name: "Sample", mobile_number: "9876543210" }, deduction_type: { name: "Uniform" }, payment_mode: { label: "Cash" } };
    expect(copyRow(spec, r)).toMatchObject({ source_id: 9, employee_code: "22069", name: "Sample", record_date: "2026-11-01", title: "Uniform", amount: 1250.5, status: "Cash" });
    expect(JSON.stringify(copyRow(spec, r))).not.toContain("9876543210");
    expect(copyRow(spec, { ...r, installment_date: "2026-12-05" })).toBeNull();
    expect(copyRow(spec, { amount: 1 })).toBeNull();
    expect(copyRow({ ...spec, offset: 5_000_000 }, { name: "x" }, 2)).toMatchObject({ source_id: 5_000_003 });
  });
  it("never keeps hidden numbers or logins", () => {
    const s = JSON.stringify(cleanRecord({ note: "call 98765 43210, PAN ABCDE1234F", e_invoice_password: "x1", bank_account_no: "123456789012", bank_upi_id: "a@b", ref: 9876543210, ok: "Yes" }));
    expect(s).not.toMatch(/98765|ABCDE|x1|1234567|a@b/);
    expect(s).toContain("Yes");
  });
  it("reads every shape of list", () => {
    expect(pageOf({ data: [1, 2], last_page: 4, total: 8 })).toEqual({ rows: [1, 2], last: 4, total: 8 });
    expect(pageOf({ data: [1], meta: { last_page: 2, total: 2 } })).toMatchObject({ last: 2 });
    expect(pageOf([1, 2, 3])).toEqual({ rows: [1, 2, 3], last: 1, total: 3 });
  });
  it("knows a real file from an error page", () => {
    const b = (s: string) => new TextEncoder().encode(s.padEnd(40, " "));
    expect(fileKind(b("PK\u0003\u0004 workbook"))).toBe("xlsx");
    expect(fileKind(b("%PDF-1.7 x"))).toBe("pdf");
    expect(fileKind(b("<html>error"))).toBeNull();
    expect(fileKind(b('{"message":"x"}'))).toBeNull();
    expect(fileKind(new Uint8Array())).toBeNull();
  });
});
