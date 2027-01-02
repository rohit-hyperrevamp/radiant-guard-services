import { supabase } from "@/integrations/supabase/client";
import {
  absoluteAssetUrl, COMPANY_LOGO_URL, COMPANY_STAMP_URL, expandIdCardBody, fetchActiveTemplate, fetchCandidateForRender, ID_CARD_CSS, idCardBodyFor, injectSignatureImages, parseIdCardSpec,
} from "@/lib/company-documents";
import { idCardLayout, type IdCardLayout } from "@/lib/id-card-layouts";
import { serverSearchWords as searchWords } from "@/lib/search-match";

export type IdCardTab = "ready" | "waiting" | "printed";
export type IdCardRow = {
  id: string; full_name: string; code: string | null; mobile: string | null; designation: string | null; site: string | null; joined: string | null;
  blood: string; photo_url: string | null; thumb: string | null; staff: boolean; missing: string[]; printed_at: string | null; printed_by: string | null;
  told: boolean; changed: boolean; tab: IdCardTab;
};
export type IdCardList = { counts: Record<IdCardTab, number>; rows: IdCardRow[] };
export const ID_CARD_QK = ["id-cards"] as const;
/** One print at a time stays small enough to check by eye. */
export const ID_CARD_BATCH = 45;

export const MISSING_LABEL: Record<string, string> = {
  approval: "Waiting for approval", photo: "Photo missing", designation: "Designation missing", joining_date: "Joining date missing", employee_id: "No permanent employee ID yet",
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (name: string, args: Record<string, unknown>) => (supabase as any).rpc(name, args) as Promise<{ data: unknown; error: { message: string } | null }>;

export async function fetchIdCards(tab: IdCardTab, search: string, limit: number, offset: number): Promise<IdCardList> {
  const { data, error } = await rpc("id_card_list", { _tab: tab, _search: searchWords(search), _limit: limit, _offset: offset });
  if (error) throw error;
  return data as IdCardList;
}

export async function markIdCardsPrinted(people: string[]): Promise<{ printed: number; told: number; phones: number }> {
  const { data, error } = await rpc("id_card_mark_printed", { _people: people });
  if (error) throw error;
  return data as { printed: number; told: number; phones: number };
}

/** The design every card prints in until someone picks another one. */
export async function fetchDefaultIdCardLayout(): Promise<IdCardLayout> {
  return idCardLayout(parseIdCardSpec((await fetchActiveTemplate("id_card"))?.body)?.layout);
}

export async function saveDefaultIdCardLayout(layout: IdCardLayout): Promise<void> {
  const { error } = await rpc("id_card_set_layout", { _layout: layout });
  if (error) throw error;
}

/** The card of one person as it prints today, from the design in Company Documents and the current record. */
export async function idCardOf(id: string, layout?: IdCardLayout): Promise<string> {
  const [template, person] = await Promise.all([fetchActiveTemplate("id_card"), fetchCandidateForRender(id)]);
  if (!template) throw new Error("The ID card design is not set. Add it in Company Documents.");
  return idCardBodyFor(template.body, person, layout);
}

/** Loads a picture fully before printing; null when it does not open. */
async function loadPicture(url: string): Promise<string | null> {
  for (let go = 0; go < 2; go++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) continue;
      const src = URL.createObjectURL(await res.blob());
      const img = new Image();
      img.src = src;
      await img.decode();
      return src;
    } catch { /* tried again once */ }
  }
  return null;
}

/** The logo at the size it repeats behind the card. */
async function smallLogo(): Promise<string | null> {
  try {
    const src = await loadPicture(absoluteAssetUrl(COMPANY_LOGO_URL));
    if (!src) return null;
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 62;
    const scale = Math.min(62 / img.naturalWidth, 62 / img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    canvas.getContext("2d")!.drawImage(img, (62 - w) / 2, (62 - h) / 2, w, h);
    return canvas.toDataURL("image/png");
  } catch { return null; }
}

/** Every card ready for the printer. A card whose photo does not open is left out and named, never printed blank. */
export async function buildIdCards(people: { id: string; full_name: string }[], onStep: (done: number) => void, layout?: IdCardLayout) {
  const template = await fetchActiveTemplate("id_card");
  if (!template) throw new Error("The ID card design is not set. Add it in Company Documents.");
  const logo = await smallLogo();
  // Placed one by one: a repeating background is drawn far too large in print.
  const tiles = logo ? Array.from({ length: 24 }, (_, i) => `<img src="${logo}" alt="" style="position:absolute;width:62px;height:62px;max-width:none;margin:0;left:${(i % 4) * 62}px;top:${Math.floor(i / 4) * 62}px">`).join("") : "";
  const wm = (html: string) => html.replace(/<div class="wm"[^>]*><\/div>/g, `<div class="wm">${tiles}</div>`);
  const cards = new Array<{ id: string; html: string } | null>(people.length).fill(null);
  const failed: string[] = [];
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(5, people.length) }, async () => {
    while (next < people.length) {
      const i = next++;
      const person = await fetchCandidateForRender(people[i].id);
      const photo = person.photo_url ? await loadPicture(person.photo_url) : null;
      if (photo) {
        const body = idCardBodyFor(template.body, { ...person, photo_url: photo }, layout);
        cards[i] = { id: people[i].id, html: wm(injectSignatureImages(expandIdCardBody(body), undefined, absoluteAssetUrl(COMPANY_STAMP_URL))) };
      } else failed.push(people[i].full_name);
      onStep(++done);
    }
  }));
  return { cards: cards.filter((c): c is { id: string; html: string } => !!c), failed };
}

export type IdCardPaper = "a4" | "card";

/** A4: nine cards a page with cutting lines. Card printer: one card a page, 54 × 85.6 mm, edge to edge. */
export function idCardSheetHtml(cards: string[], paper: IdCardPaper): string {
  const per = paper === "a4" ? 9 : 1;
  const pages: string[] = [];
  for (let i = 0; i < cards.length; i += per) pages.push(`<section>${cards.slice(i, i + per).map((c) => `<div class="cut">${c}</div>`).join("")}</section>`);
  const layout = paper === "a4"
    ? `@page { size: A4 portrait; margin: 0; }
section { width: 210mm; height: 296mm; padding: 14mm 18mm; display: grid; grid-template-columns: repeat(3, 58mm); grid-auto-rows: 89.4mm; align-content: start; }
.cut { border: 0.2mm dashed #9ca3af; width: 58mm; height: 89.4mm; display: flex; align-items: center; justify-content: center; margin: 0 -0.2mm -0.2mm 0; }`
    : `@page { size: 54mm 85.6mm; margin: 0; }
section, .cut { width: 54mm; height: 85.5mm; overflow: hidden; }
.idcard { border-radius: 0 !important; border: 0 !important; }`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>ID cards</title><style>${ID_CARD_CSS}
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { margin: 0; padding: 0; background: #fff; }
section { break-after: page; } section:last-child { break-after: auto; }
.idcard-sheet { gap: 0; } .idcard { box-shadow: none !important; }
${layout}</style></head><body>${pages.join("")}</body></html>`;
}
