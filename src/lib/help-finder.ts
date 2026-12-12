/**
 * "?" help finder: rank training guides for a plain-language problem ("driver fuel bill not approved").
 * Matches the guide's title, summary and step text (training_modules.search_text, English + Hindi),
 * with light stemming and everyday synonyms so people need not know the screen's exact words.
 */
import { trainingCategory } from "@/lib/training-library";

export type HelpGuide = {
  id: string;
  role_key: string;
  title: string;
  description: string | null;
  title_hi?: string | null;
  description_hi?: string | null;
  search_text?: string | null;
};

const STOP = new Set(
  "a an the and or of to in on for with from by at is are was be been it this that my me i we our you your how do does did can cant cannot not no what why when where which who will should please want need help problem issue get got make".split(
    " ",
  ),
);

/** Everyday words → words used in the guides. */
const SYNONYMS: Record<string, string[]> = {
  salary: ["payroll", "pay", "wage"],
  wage: ["payroll", "pay"],
  pay: ["payroll", "salary"],
  payslip: ["payroll", "pay"],
  bill: ["invoice", "expense", "claim"],
  billing: ["invoice"],
  gst: ["invoice", "tax"],
  money: ["expense", "payroll", "invoice"],
  petrol: ["fuel"],
  diesel: ["fuel"],
  car: ["vehicle"],
  bike: ["vehicle"],
  gadi: ["vehicle"],
  toll: ["fastag"],
  km: ["travel", "fuel"],
  reimbursement: ["expense", "claim", "pay"],
  join: ["joiner", "onboard", "hire"],
  joining: ["joiner", "onboard"],
  hire: ["request", "recruitment", "joiner"],
  hiring: ["request", "recruitment", "opening"],
  recruit: ["recruitment", "candidate", "opening"],
  new: ["add", "joiner", "request"],
  staff: ["employee", "team"],
  worker: ["employee", "guard"],
  guard: ["employee", "guard"],
  driver: ["driver"],
  rejoin: ["rehire"],
  leave: ["exit", "offboard", "attendance"],
  resign: ["exit", "offboard"],
  quit: ["exit", "offboard"],
  present: ["attendance", "duty"],
  absent: ["attendance"],
  duty: ["attendance", "duties"],
  punch: ["attendance", "log"],
  login: ["log", "attendance", "otp"],
  selfie: ["attendance", "photo"],
  muster: ["attendance"],
  uniform: ["inventory", "uniform", "stock"],
  shoe: ["uniform", "inventory"],
  stock: ["inventory"],
  rate: ["contract", "rate"],
  client: ["contract", "site", "client"],
  site: ["site", "unit"],
  visit: ["visit", "radar"],
  case: ["legal", "case"],
  court: ["legal", "hearing"],
  notice: ["legal", "notice"],
  document: ["document", "upload"],
  aadhaar: ["document", "details"],
  bank: ["details", "document"],
  approve: ["approval", "approve"],
  approval: ["approve", "approval"],
  export: ["export", "excel", "pdf"],
  download: ["export", "pdf"],
  report: ["export", "dashboard", "register"],
  access: ["permission", "access"],
  permission: ["access"],
  insurance: ["insurance"],
  puc: ["puc"],
  service: ["service"],
  trip: ["trip"],
  booking: ["trip"],
};

/** Very light stemming, enough to join "approvals/approved/approving" with "approve". */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("es") && !w.endsWith("ses")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

export function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w));
}

/** Query terms with synonyms; each term keeps its weight (typed words count more than synonyms). */
export function queryTerms(query: string): { stem: string; weight: number }[] {
  const out = new Map<string, number>();
  for (const w of words(query)) {
    out.set(stem(w), Math.max(out.get(stem(w)) ?? 0, 3));
    for (const s of SYNONYMS[w] ?? SYNONYMS[stem(w)] ?? []) {
      const k = stem(s);
      out.set(k, Math.max(out.get(k) ?? 0, 1));
    }
  }
  return [...out].map(([s, weight]) => ({ stem: s, weight }));
}

export type RankedGuide<T extends HelpGuide> = { guide: T; score: number; inDepartment: boolean };

/**
 * Score = typed-word and synonym hits, title hits counting most. With a department chosen, that
 * department's guides come first, but a strong match elsewhere is still shown.
 */
export function rankGuides<T extends HelpGuide>(query: string, guides: T[], department: string | null, limit = 6): RankedGuide<T>[] {
  const terms = queryTerms(query);
  const ranked: RankedGuide<T>[] = [];
  for (const g of guides) {
    const inDepartment = !!department && trainingCategory(g.role_key) === department;
    const title = new Set(words(`${g.title} ${g.title_hi ?? ""}`).map(stem));
    const summary = new Set(words(`${g.description ?? ""} ${g.description_hi ?? ""}`).map(stem));
    const body = new Set(words(g.search_text ?? "").map(stem));
    let score = 0;
    let typedHits = 0;
    for (const t of terms) {
      const hit = title.has(t.stem) ? 3 : summary.has(t.stem) ? 2 : body.has(t.stem) ? 1 : 0;
      if (hit) {
        score += hit * t.weight;
        if (t.weight === 3) typedHits++;
      }
    }
    if (terms.length && score === 0) continue;
    if (!terms.length && !inDepartment) continue;
    score += typedHits * 2 + (inDepartment ? 4 : 0);
    ranked.push({ guide: g, score, inDepartment });
  }
  return ranked.sort((a, b) => b.score - a.score || a.guide.title.localeCompare(b.guide.title)).slice(0, limit);
}
