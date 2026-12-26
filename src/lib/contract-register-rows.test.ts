import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { REGISTER_COLS } from "./contract-records";

it("the one-read list returns exactly the register's columns", () => {
  const sql = readFileSync("supabase/migrations/20261227110000_contract_register_rows.sql", "utf8");
  const cols = [...sql.slice(sql.indexOf("SELECT c."), sql.indexOf("FROM public.client_contracts")).matchAll(/c\.(\w+)/g)].map((m) => m[1]);
  expect(cols).toEqual(REGISTER_COLS.split(","));
});
