import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx-js-style";
import { approvedLines, BANK_FILE_HEADER, bankFileAoa, bankFileName, bankTotal, bankWorkbook, buildBankLines, missingBankDetails, parseAmount, sharedAccounts, type BankPerson } from "./bank-file";

const person = (over: Partial<BankPerson> = {}): BankPerson => ({
  run_id: "r1", unit_id: "u1", unit_code: "CLI1", unit_name: "Sample Logistics Pvt. Ltd. Gate No - 3", period_end: "2026-11-30",
  candidate_id: "c1", employee_code: "10001", full_name: "Sample Guard", account_holder: "GUARDSAMPLE", account_number: "001122334455667",
  ifsc: "SRCB0000353", net_pay: 1850, held: false, file_at: null, ...over,
});

describe("bank file", () => {
  it("writes the bank's 21 columns with accounts and IDs as text", () => {
    const lines = buildBankLines([person()], {});
    const aoa = bankFileAoa(lines, "000011112222", "2026-12-24");
    expect(aoa[1]).toEqual(["000011112222", "001122334455667", "GUARDSAMPLE", 1850, "N", "24-Dec-2026", "SRCB0000353", "", "", "", "",
      "SAMPLE LOGISTICS PVT. LTD. GATE NO - 3", "10001", "", "", "", "", "", "", "", "Salary November 2026"]);
    const wb = bankWorkbook(XLSX as never, aoa, "2026-11-30");
    const back = XLSX.read(XLSX.write(wb as never, { type: "array", bookType: "xlsx" }), { type: "array", cellNF: true });
    expect(back.SheetNames).toEqual(["Bank StatementNovember - 2026"]);
    const ws = back.Sheets[back.SheetNames[0]];
    expect(XLSX.utils.sheet_to_json(ws, { header: 1 })[0]).toEqual([...BANK_FILE_HEADER]);
    expect([ws.A2.t, ws.A2.v, ws.B2.t, ws.B2.v, ws.M2.t, ws.D2.t, ws.D2.z]).toEqual(["s", "000011112222", "s", "001122334455667", "s", "n", "0"]);
    expect(ws.H2).toBeUndefined();
    expect(bankFileName(lines, "2026-12-24", "2026-11-30")).toBe("RADGUSPL_RADGUSPLUPLD_24122026_CLI1_SAMPLE_LOGISTICS_PVT_LTD_GATE_NO_3_NOVEMBER_2026.xlsx");
  });

  it("keeps paise, uses the employee name when there is no account holder and names a multi-client file", () => {
    const lines = buildBankLines([person({ net_pay: 0.1, account_holder: "" }), person({ unit_id: "u2", run_id: "r2", net_pay: 0.2 })], {});
    expect(lines[0].name).toBe("SAMPLE GUARD");
    expect(bankTotal(lines)).toBe(0.3);
    expect(bankFileName(lines, "2026-12-24", "2026-11-30")).toContain("_2_CLIENTS_NOVEMBER_2026");
  });

  it("never includes held people, missing bank details or zero pay, even when ticked", () => {
    const people = [person({ held: true }), person({ account_number: "" }), person({ ifsc: "BAD" }), person({ net_pay: 0 }), person({ net_pay: -5 })];
    const lines = buildBankLines(people.map((p, i) => ({ ...p, candidate_id: `c${i}` })), Object.fromEntries(people.map((_, i) => [`r1|c${i}`, { include: true }])));
    expect(lines.every((l) => l.blocked && !l.include)).toBe(true);
    expect(bankFileAoa(lines, "1", "2026-12-24")).toHaveLength(1);
  });

  it("leaves out people already in an earlier file unless ticked again", () => {
    const p = person({ file_at: "2026-12-20T10:00:00Z" });
    expect(buildBankLines([p], {})[0].include).toBe(false);
    expect(buildBankLines([p], { "r1|c1": { include: true } })[0].include).toBe(true);
  });

  it("counts people whose bank details are missing, not held or unpaid ones", () => {
    expect(missingBankDetails([person(), person({ account_number: "" }), person({ ifsc: "BAD" }),
      person({ account_number: "", held: true }), person({ account_number: "", net_pay: 0 })])).toBe(2);
  });

  it("asks for a reason when the amount is changed and refuses a bad amount", () => {
    const edit = (e: object) => buildBankLines([person()], { "r1|c1": e })[0];
    expect(edit({ amount: "1800" }).error).toMatch(/why/);
    expect(edit({ amount: "1800", note: "Advance paid in cash" }).error).toBeNull();
    expect(edit({ amount: "18oo" }).error).toMatch(/correct amount/);
    expect(edit({ amount: "1850.00" }).changedAmount).toBe(false);
    expect(parseAmount("1,850.505")).toBeNaN();
  });

  it("flags one account used by two different people, not one person at two clients", () => {
    const same = buildBankLines([person(), person({ run_id: "r2", unit_id: "u2" })], {});
    expect(sharedAccounts(same).size).toBe(0);
    expect(sharedAccounts(buildBankLines([person(), person({ candidate_id: "c2" })], {})).size).toBe(2);
  });

  it("exports an approved file exactly as approved", () => {
    const { full_name, account_number, ifsc, ...rest } = person();
    const lines = approvedLines([{ ...rest, full_name, account_number, ifsc, file_id: "f", file_name: "x.xlsx", pay_date: "2026-12-24", approved_at: "", approved_by_name: "",
      exported_at: null, cancelled_at: null, beneficiary_name: "NEW NAME", net_pay: 1850, amount: 1800.5, pay_mode: "I", remarks: "Salary part", note: "Advance", problem: null }]);
    expect(bankFileAoa(lines, "1", "2026-12-24")[1].slice(1, 7)).toEqual(["001122334455667", "NEW NAME", 1800.5, "I", "24-Dec-2026", "SRCB0000353"]);
    expect(lines[0].changedAmount).toBe(true);
  });
});
