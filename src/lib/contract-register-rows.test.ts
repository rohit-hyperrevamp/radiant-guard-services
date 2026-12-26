import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { REGISTER_COLS, rowToContract } from "./contract-records";

it("the one-read list returns exactly the register's columns", () => {
  const sql = readFileSync("supabase/migrations/20261227112000_contract_register_rows_lean.sql", "utf8");
  const cols = [...sql.slice(sql.indexOf("SELECT c."), sql.indexOf("FROM public.client_contracts")).matchAll(/c\.(\w+)/g)].map((m) => m[1]);
  expect(cols).toEqual(REGISTER_COLS.split(","));
});

it("a left-out field reads exactly like an empty or switched-off one", () => {
  const off = new Set(["invoice_whole_ed_day_rate", "invoice_main_fills_posts", "experience_rates", "salary_fill_from_billing", "invoice_hourly_ed_as_days", "invoice_per_duty_label", "invoice_double_shift_2x", "wo_as_present"]);
  const full = Object.fromEntries(REGISTER_COLS.split(",").map((c) => [c, c === "id" ? "k1" : off.has(c) ? false : null]));
  expect(rowToContract({ id: "k1" })).toEqual(rowToContract(full));
});
