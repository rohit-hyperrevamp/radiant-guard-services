import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { supabase } from "@/integrations/supabase/client";
import { inrExact as inr } from "@/lib/crm";
import { officeSalary, type OfficeWageRow } from "@/lib/office-salaries";
import { useCurrentPermissions } from "@/lib/rbac";
import { rankBySearch } from "@/lib/search-match";
import { fetchAllPages } from "@/lib/supabase-batch";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const FIELD_ROLES = new Set(["security_guard", "guard"]);

async function loadOfficeSalaries() {
  const must = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return (r.data ?? []) as T; };
  const [units, desig, days, wages] = await Promise.all([
    db.from("units").select("id, code, name").eq("is_billable", false).eq("status", "active").then(must),
    db.from("designations").select("id, name").then(must),
    db.from("payroll_day_bases").select("id, name").then(must),
    fetchAllPages<any>((from, to) => db.from("employee_wages").select("candidate_id, unit_id, payroll_day_base_id, components, benefits, deductions").order("id").range(from, to)),
  ]);
  const office = new Map<string, string>(units.map((u: { id: string; code: string }) => [u.id, u.code]));
  const links = await fetchAllPages<{ candidate_id: string; unit_id: string }>((from, to) => db.from("candidate_units").select("candidate_id, unit_id").in("unit_id", [...office.keys()]).order("id").range(from, to));
  const linkOf = new Map<string, string>(links.map((l: { candidate_id: string; unit_id: string }) => [l.candidate_id, l.unit_id]));
  const ids = [...new Set<string>([...linkOf.keys(), ...wages.map((w: OfficeWageRow) => w.candidate_id)])];
  const people: Record<string, string | null>[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    people.push(...await db.from("candidates").select("id, employee_code, full_name, designation_id, unit_id, role_key")
      .in("id", ids.slice(i, i + 100)).eq("is_enabled", true).in("status", ["active", "approved"]).then(must));
  }
  const names = new Map<string, string>(desig.map((d: { id: string; name: string }) => [d.id, d.name]));
  const dayNames = new Map<string, string>(days.map((d: { id: string; name: string }) => [d.id, d.name]));
  const byPerson = new Map<string, OfficeWageRow[]>();
  for (const w of wages as OfficeWageRow[]) byPerson.set(w.candidate_id, [...(byPerson.get(w.candidate_id) ?? []), w]);
  return people
    // Only people of our own offices: someone placed at a client site is paid there.
    .filter((p) => (office.has(p.unit_id ?? "") || linkOf.has(p.id!)) && (byPerson.has(p.id!) || !FIELD_ROLES.has(p.role_key ?? "")))
    .map((p) => officeSalary({
      id: p.id!, employee_code: p.employee_code, full_name: p.full_name, designation: names.get(p.designation_id ?? "") ?? "—",
      office: office.get(p.unit_id ?? "") ?? office.get(linkOf.get(p.id!) ?? "") ?? "—",
    }, byPerson.get(p.id!) ?? [], dayNames))
    .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));
}

/** Radiant's own office: what each person is paid, from the salary saved on the employee. Salary only — never billed. */
export function OfficeSalaries() {
  const { can, canSub } = useCurrentPermissions();
  const allowed = can("payroll", "view") && canSub("employees", "wages", "view");
  const canEdit = canSub("employees", "wages", "edit");
  const session = useHasSupabaseSession();
  const q = useQuery({ queryKey: ["office-salaries"], enabled: session && allowed, queryFn: loadOfficeSalaries, staleTime: 60_000 });
  const [tab, setTab] = useState("saved");
  const [text, setText] = useState("");
  const search = useDeferredValue(text);
  const all = useMemo(() => q.data ?? [], [q.data]);
  const saved = useMemo(() => all.filter((r) => r.saved), [all]);
  const missing = useMemo(() => all.filter((r) => !r.saved), [all]);
  const rows = useMemo(() => rankBySearch(tab === "saved" ? saved : missing, search, (r) => [r.employee_code, r.full_name, r.designation, r.office]), [tab, saved, missing, search]);
  if (!allowed) return null;
  const total = Math.round(rows.reduce((t, r) => t + r.total, 0) * 100) / 100;
  return (
    <RegisterCard
      title="Office salaries"
      subtitle="Radiant's own people — salary only, never billed to a client"
      tabs={<RegisterTabs label="Office salaries" value={tab} onChange={setTab} items={[
        { value: "saved", label: "Salary saved", count: saved.length },
        { value: "missing", label: "No salary yet", count: missing.length },
      ] } />}
      search={<RegisterSearch value={text} onChange={setText} placeholder="Search name, ID or designation" />}
      count={`${rows.length} people${tab === "saved" ? ` · ${inr(total)} a month` : ""}`}
    >
      <table className="ios-table w-full text-sm">
        <thead><tr>
          <th className="text-left">Employee</th><th className="text-left">Designation</th><th className="text-left">Office</th>
          <th className="text-right">Basic</th><th className="text-right">HRA</th><th className="text-right">Other</th>
          <th className="text-right">Salary / month</th><th className="text-left">Deductions</th><th />
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td data-label="Employee"><RegisterNameCell name={r.full_name ?? "—"} secondary={r.employee_code} /></td>
              <td data-label="Designation">{r.designation}</td>
              <td data-label="Office">{r.office}</td>
              <td data-label="Basic" className="text-right tabular-nums">{r.saved ? inr(r.basic) : "—"}</td>
              <td data-label="HRA" className="text-right tabular-nums">{r.saved ? inr(r.hra) : "—"}</td>
              <td data-label="Other" className="text-right tabular-nums" title={r.otherNames || undefined}>{r.saved ? inr(r.other) : "—"}</td>
              <td data-label="Salary / month" className="text-right font-semibold tabular-nums">{r.saved ? inr(r.total) : "Not saved"}</td>
              <td data-label="Deductions">{r.deductions || "—"}</td>
              <td data-col="actions" className="text-right">
                <Button asChild size="sm" variant="outline" className="h-8 rounded-full">
                  <Link to="/admin/candidates/$id/details" params={{ id: r.id }}>{canEdit ? "Open to edit" : "View"}</Link>
                </Button>
              </td>
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr><td colSpan={9} className="py-8 text-center text-muted-foreground">
              {q.isLoading ? "Loading salaries…" : q.error ? `Could not load the salaries: ${(q.error as Error).message}` : text ? "Nobody matches this search." : "Nobody here."}
            </td></tr>
          ) : null}
        </tbody>
      </table>
    </RegisterCard>
  );
}
