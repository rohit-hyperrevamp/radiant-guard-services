import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import ts from "typescript";

// The save step of the employee form, taken from the page itself: a salary sheet is never lost by saving something else.
const src = readFileSync("src/components/employees/EmployeesPage.tsx", "utf8");
const a = src.indexOf("const syncEmployeeWages = async"), b = src.indexOf("// ----- File upload helper", a);
const js = ts.transpile(src.slice(a, b), { target: ts.ScriptTarget.ES2022 });
type Row = { id: string; unit_id: string; candidate_id: string; gross?: number; designation_id: null; department_id: null };
type Sheets = Record<string, { shiftHours: number; components: { name: string; amount: number }[] } | null>;

async function save(table: Row[], offices: string[], now: Sheets, loaded: Sheets, read = true) {
  let writes = 0;
  const db = { from: () => ({
    select: () => ({ eq: async () => ({ data: table.map((r) => ({ ...r })), error: null }) }),
    update: (r: object) => ({ eq: async (_: string, id: string) => { writes++; Object.assign(table.find((x) => x.id === id)!, r); return { error: null }; } }),
    insert: async (r: Row) => { writes++; if (table.length) return { error: { message: "duplicate key" } }; table.push({ ...r, id: "new" }); return { error: null }; },
    delete: () => ({ in: async (_: string, ids: string[]) => { writes++; for (const id of ids) table.splice(table.findIndex((x) => x.id === id), 1); return { error: null }; } }),
  }) };
  const f = new Function("supabase", "wageUnitIds", "wagesByUnit", "form", "wagesLoaded", "loadedWages", "editing", "homeUnitId", `${js}; return syncEmployeeWages;`)(
    db, offices, now, { unit_designations: {}, designation_id: null, department_id: null }, read, { current: loaded }, { id: "p1", unit_id: "PUNE" }, "PUNE");
  await f("p1");
  return { rows: table.map((r) => `${r.unit_id}:${r.gross}`).join(), writes };
}
const saved = (): Row[] => [{ id: "w1", unit_id: "PUNE", candidate_id: "p1", gross: 40000, designation_id: null, department_id: null }];
const sheet = (amount: number) => ({ shiftHours: 8, components: [{ name: "Basic", amount }] });

it("an unchanged sheet is not written at all", async () => {
  expect(await save(saved(), ["PUNE"], { PUNE: sheet(40000) }, { PUNE: sheet(40000) })).toEqual({ rows: "PUNE:40000", writes: 0 });
});
it("a changed sheet is saved", async () => {
  expect((await save(saved(), ["PUNE"], { PUNE: sheet(45000) }, { PUNE: sheet(40000) })).rows).toBe("PUNE:45000");
});
it("a sheet that could not be read stays", async () => {
  expect(await save(saved(), ["PUNE"], {}, {}, false)).toEqual({ rows: "PUNE:40000", writes: 0 });
});
it("moving to another office takes the salary along", async () => {
  expect((await save(saved(), ["BLR"], { PUNE: sheet(40000) }, { PUNE: sheet(40000) })).rows).toBe("BLR:40000");
});
it("moving with a new salary replaces the one sheet", async () => {
  expect((await save(saved(), ["BLR"], { PUNE: sheet(40000), BLR: sheet(50000) }, { PUNE: sheet(40000) })).rows).toBe("BLR:50000");
});
it("only a sheet crossed out on the form is removed", async () => {
  expect((await save(saved(), ["PUNE"], { PUNE: null }, { PUNE: sheet(40000) })).rows).toBe("");
});
it("a first salary is added", async () => {
  expect((await save([], ["PUNE"], { PUNE: sheet(30000) }, {})).rows).toBe("PUNE:30000");
});
