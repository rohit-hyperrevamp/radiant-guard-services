import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DutyCountSection, type DutyCountValue } from "./DutyCountSection";

const value = { invoiceFills: false, invoiceFrom: "", guardFrom: "", secondDuty: "ot", guardLimit: "designation", invoiceLimit: "designation", woAsPresent: false } as DutyCountValue;
const html = (newContract: boolean) => renderToStaticMarkup(<DutyCountSection value={value} onChange={() => {}} roles={[]} periodStart="2027-01-01" monthDays={31} newContract={newContract} />);
it("shows the salary count as on by itself for a contract that is not live yet, and as saved for a live one", () => {
  expect(html(true)).toContain("On by itself from the first salary period");
  expect(html(true)).toMatch(/<input type="checkbox"[^>]*disabled=""[^>]*checked=""/);
  expect(html(false)).not.toContain("On by itself");
});
