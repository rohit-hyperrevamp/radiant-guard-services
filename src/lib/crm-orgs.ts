/** Company and site choices of the sales forms (`crm_org_options`, `crm_unit_options`). */
export type OrgOpt = { id: string; code: string; name: string };
export type UnitOpt = { id: string; code: string; name: string; status: string; has_active_contract: boolean };

const ORG_STOP = new Set(["pvt", "private", "ltd", "limited", "llp", "india", "the", "and", "co", "company", "corporation", "services", "service", "group", "inc"]);
/** Existing organisations whose name shares a meaningful word with the typed one (e.g. "SBI Pune" → "State Bank of India" won't, "SBI" will). */
export function similarOrgs(name: string, orgs: OrgOpt[]): OrgOpt[] {
  const words = (name ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !ORG_STOP.has(w));
  if (!words.length) return [];
  return orgs
    .map((o) => ({ o, n: words.filter((w) => o.name.toLowerCase().includes(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.o.name.localeCompare(b.o.name))
    .slice(0, 5)
    .map((x) => x.o);
}
