// Reads behind the search window. Every read is small (one site, one person or one search), carries the query's
// cancel signal and runs under row security; nothing here downloads the client list or the employee directory.
import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { CHARTER_UNITS_LITE_QK, CHARTER_UNITS_QK, fetchCharterUnitsLite, isMissingRpcSignature, type CharterPageData } from "@/lib/charter-units";
import { searchCandidates } from "@/lib/employee-search";
import { invoiceTerm, rankSites, siteDuties, type QuickSite, type SiteEntry } from "@/lib/quick-search";
import { getReference } from "@/lib/reference-data";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { fetchPayrollWindowsByUnit, payrollAnchorForDate, payrollPeriodForMonth, type PayrollWindow } from "@/lib/payroll-period";
import { fetchSavedPeriods } from "@/lib/use-register-periods";
import { resolveSavedAttendancePeriod } from "@/lib/saved-attendance-period";
import { presentValue, type DutyCode } from "@/lib/guard-duty-count";
import { fetchContractSiteRoles } from "@/lib/contract-structure";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

// ---------- Searches ----------
export async function searchSites(query: string, qc: QueryClient, signal?: AbortSignal): Promise<QuickSite[]> {
  // The registers' list is already on this device: answer from it, no request at all.
  const cached = qc.getQueryData<CharterPageData>(CHARTER_UNITS_QK) ?? qc.getQueryData<CharterPageData>(CHARTER_UNITS_LITE_QK);
  if (cached) {
    const found = rankSites(cached.units, query);
    if (found.length) return found;
  }
  const { data, error } = await db.rpc("quick_search_sites", { _q: query }).abortSignal(signal ?? new AbortController().signal);
  if (!error) return rankSites((data ?? []) as QuickSite[], query);
  if (!isMissingRpcSignature(error)) throw error;
  // Search released before its database part: the same list the register uses, as before.
  const all = await qc.fetchQuery({ queryKey: CHARTER_UNITS_LITE_QK, queryFn: fetchCharterUnitsLite, staleTime: 5 * 60_000 });
  return rankSites(all.units, query);
}

export type QuickPerson = { id: string; full_name: string | null; employee_code: string | null; mobile: string | null; is_enabled: boolean | null; status: string | null; unit_id: string | null; designation_id: string | null; photo_thumb_url: string | null };
const PERSON_COLS = "id, full_name, employee_code, mobile, is_enabled, status, unit_id, designation_id, photo_thumb_url";
export const isWorking = (p: Pick<QuickPerson, "is_enabled" | "status">) => !!p.is_enabled && (p.status === "active" || p.status === "approved");

/** The exact employee ID is asked for on its own too, so it is always the first answer. */
export async function searchPeople(query: string, signal?: AbortSignal): Promise<QuickPerson[]> {
  const rows = await searchCandidates<QuickPerson>({
    term: query, select: PERSON_COLS, limit: 30, groupOf: (p) => (isWorking(p) ? 0 : 1),
    apply: (q) => (signal ? q.abortSignal(signal) : q),
  });
  return rows.slice(0, 8);
}
export async function fetchPerson(id: string): Promise<QuickPerson | null> {
  const { data, error } = await db.from("candidates").select(PERSON_COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  return data as QuickPerson | null;
}

export type QuickInvoice = { id: string; invoice_no: string; party_name: string | null; invoice_date: string | null; unitId: string; start: string; end: string; sites: number };
export async function searchInvoices(query: string, signal?: AbortSignal): Promise<QuickInvoice[]> {
  const term = invoiceTerm(query);
  if (!term) return [];
  let q = db.from("final_invoices").select("id, invoice_no, party_name, invoice_date, final_invoice_units(unit_id, period_start, period_end)")
    .ilike("invoice_no", `%${term}%`).order("invoice_date", { ascending: false }).order("id").limit(6);
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) throw error;
  type Row = { id: string; invoice_no: string; party_name: string | null; invoice_date: string | null; final_invoice_units: { unit_id: string; period_start: string; period_end: string }[] | null };
  return ((data ?? []) as Row[]).flatMap((r) => {
    const u = r.final_invoice_units?.[0];
    return u ? [{ id: r.id, invoice_no: r.invoice_no, party_name: r.party_name, invoice_date: r.invoice_date, unitId: u.unit_id, start: u.period_start, end: u.period_end, sites: new Set(r.final_invoice_units!.map((x) => x.unit_id)).size }] : [];
  });
}

// ---------- One site ----------
export type SitePeriod = { start: string; end: string; year: number; monthIdx: number };
/** This site's own salary period for a month (its contract window, then the saved sheet's dates), as the registers do. */
export async function sitePeriod(unitId: string, month: { year: number; monthIdx: number } | null, today = new Date()): Promise<SitePeriod> {
  const window: PayrollWindow = (await fetchPayrollWindowsByUnit([unitId])).get(unitId) ?? { windowStartDay: 1, windowEndDay: 31 };
  const at = month ?? payrollAnchorForDate(window, today);
  const saved = await fetchSavedPeriods([unitId], at.year, at.monthIdx);
  const p = resolveSavedAttendancePeriod(unitId, payrollPeriodForMonth(at.year, at.monthIdx, window), `${at.year}-${String(at.monthIdx + 1).padStart(2, "0")}`, saved);
  return { start: p.start, end: p.end, ...at };
}

export async function loadSiteDuties(unitId: string, start: string, end: string) {
  const [rows, codeList] = await Promise.all([
    fetchAllPages<SiteEntry>((a, b) => db.from("attendance_entries").select("candidate_id, entry_date, code, ot_hours").eq("unit_id", unitId).gte("entry_date", start).lte("entry_date", end).order("id").range(a, b)),
    getReference<DutyCode>("attendanceCodes"),
  ]);
  const codes = new Map(codeList.map((c) => [String(c.code).trim(), c]));
  return siteDuties(rows, (code) => presentValue(code, codes));
}

export type SitePerson = QuickPerson & { designation: string };
const designationNames = async () => new Map((await getReference<{ id: string; name: string }>("designations")).map((d) => [d.id, d.name]));

/** People posted at one site (home site or a posting there), plus anyone in `also` (attendance marked here). */
export async function loadSitePeople(unitId: string, also: readonly string[] = []): Promise<SitePerson[]> {
  const [links, home, names] = await Promise.all([
    fetchAllPages<{ candidate_id: string; designation_id: string | null }>((a, b) => db.from("candidate_units").select("candidate_id, designation_id").eq("unit_id", unitId).order("id").range(a, b)),
    fetchAllPages<QuickPerson>((a, b) => db.from("candidates").select(PERSON_COLS).eq("unit_id", unitId).in("status", ["active", "approved"]).order("id").range(a, b)),
    designationNames(),
  ]);
  const post = new Map(links.map((l) => [l.candidate_id, l.designation_id]));
  const have = new Set(home.map((h) => h.id));
  const missing = [...new Set([...post.keys(), ...also])].filter((id) => !have.has(id));
  const rest = missing.length
    ? await fetchInChunks<QuickPerson>(missing, (chunk, a, b) => db.from("candidates").select(PERSON_COLS).in("id", chunk).order("id").range(a, b))
    : [];
  const worked = new Set(also);
  return [...home, ...rest]
    .filter((p) => isWorking(p) || worked.has(p.id))
    .map((p) => ({ ...p, designation: names.get(post.get(p.id) ?? p.designation_id ?? "") ?? "" }))
    .sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? ""));
}

export type SiteFacts = { code: string; name: string; alias_name: string | null; organisation: string; address: string; client_type: string | null; people: { role: string; name: string }[] };
export async function loadSiteFacts(unitId: string): Promise<SiteFacts | null> {
  const { data, error } = await db.from("units")
    .select("code, name, alias_name, client_type, client_address, client_city, client_state, client_pincode, location, billing_state, hr_executive_id, operations_manager_id, account_manager_id, payroll_manager_id, customers(name)")
    .eq("id", unitId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const roles: [string, string | null][] = [["Operations", data.operations_manager_id], ["HR executive", data.hr_executive_id], ["Payroll", data.payroll_manager_id], ["Accounts", data.account_manager_id]];
  const ids = [...new Set(roles.map(([, id]) => id).filter(Boolean))];
  const found = ids.length ? await db.from("candidates").select("id, full_name").in("id", ids) : { data: [], error: null };
  if (found.error) throw found.error;
  const nameOf = new Map((found.data as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]));
  return {
    code: data.code, name: data.name, alias_name: data.alias_name, organisation: data.customers?.name ?? "", client_type: data.client_type,
    address: [data.client_address || data.location, data.client_city, data.client_state || data.billing_state, data.client_pincode].filter(Boolean).join(", "),
    people: roles.flatMap(([role, id]) => (id && nameOf.get(id) ? [{ role, name: nameOf.get(id)! }] : [])),
  };
}

export type SiteContract = { id: string; contract_code: string | null; start_date: string | null; end_date: string | null; status: string; roles: { name: string; people: number; hours: number | null }[] };
/** The site's running contract (else the latest one): dates, posts and people. Never rates. */
export async function loadSiteContract(unitId: string): Promise<SiteContract | null> {
  const [contracts, roles, names] = await Promise.all([
    db.from("client_contracts").select("id, contract_code, start_date, end_date, status").eq("unit_id", unitId).eq("record_type", "client").in("status", ["active", "expired"]).order("start_date", { ascending: false }).limit(20),
    fetchContractSiteRoles([unitId]),
    designationNames(),
  ]);
  if (contracts.error) throw contracts.error;
  const list = (contracts.data ?? []) as Omit<SiteContract, "roles">[];
  const c = list.find((x) => x.status === "active") ?? list[0];
  if (!c) return null;
  return { ...c, roles: roles.filter((r) => r.contract_id === c.id).map((r) => ({ name: names.get(r.designation_id ?? "") ?? "Post", people: Number(r.quantity) || 0, hours: r.shift_hours })) };
}

// ---------- One person ----------
export async function loadPersonPostings(id: string, homeUnit: string | null): Promise<{ id: string; code: string; name: string }[]> {
  const links = await db.from("candidate_units").select("unit_id").eq("candidate_id", id).limit(200);
  if (links.error) throw links.error;
  const ids = [...new Set([homeUnit, ...((links.data ?? []) as { unit_id: string | null }[]).map((l) => l.unit_id)].filter(Boolean))] as string[];
  if (!ids.length) return [];
  const units = await db.from("units").select("id, code, name").in("id", ids).order("code");
  if (units.error) throw units.error;
  return units.data ?? [];
}

export type PersonMissing = { documents: string[]; details: string[]; due: string | null; overdue: boolean };
/** What this person still has to send (the hiring team's own list). null = not shown to this user. */
export async function loadPersonMissing(id: string): Promise<PersonMissing | null> {
  const { data, error } = await db.rpc("document_followup_pending_for", { p_candidate: id });
  if (error) {
    if (error.code === "42501" || isMissingRpcSignature(error)) return null;
    throw error;
  }
  const rows = (data ?? []) as { missing: string[] | null; missing_details: string[] | null; due: string | null; overdue: boolean }[];
  return {
    documents: [...new Set(rows.flatMap((r) => r.missing ?? []))], details: [...new Set(rows.flatMap((r) => r.missing_details ?? []))],
    due: rows.map((r) => r.due).filter(Boolean).sort()[0] ?? null, overdue: rows.some((r) => r.overdue),
  };
}
