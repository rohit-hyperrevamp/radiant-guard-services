import type { IdCardSpec } from "@/lib/company-documents";

/** The designs an ID card can be printed in. Same 54 × 85.6 mm card and same details; only the placement differs. */
export const ID_CARD_LAYOUTS = [
  { key: "classic", name: "Classic", hint: "The first design, stamp across the photo" },
  { key: "clear", name: "Clear photo", hint: "Big photo in the middle, face fully visible" },
  { key: "gold", name: "Black & gold", hint: "Dark top in the colours of the logo" },
  { key: "side", name: "Photo left", hint: "Details beside the photo, name below" },
  { key: "large", name: "Large text", hint: "Biggest name and ID, easy to read at a gate" },
] as const;
export type IdCardLayout = (typeof ID_CARD_LAYOUTS)[number]["key"];
export const idCardLayout = (v: unknown): IdCardLayout => ID_CARD_LAYOUTS.find((l) => l.key === v)?.key ?? "classic";

const key = (label: string) => label.toLowerCase().replace(/[^a-z]/g, "");
const NAME = ["name", "employeename", "fullname"], RANK = ["rank", "designation", "post"], ID = ["idno", "id", "employeeid", "empid", "employeeno"];

type Parts = { esc: (s: string) => string; logo: string; photo: string; stamp: string };

/** The card in one of the newer designs. Name, rank and ID get their own place; every other row keeps its label. */
export function idCardLayoutHtml(spec: IdCardSpec, layout: Exclude<IdCardLayout, "classic">, { esc, logo, photo, stamp }: Parts): string {
  const f = spec.front, rest = [...f.fields];
  const take = (names: string[]) => { const i = rest.findIndex((x) => names.includes(key(x.label))); return i < 0 ? null : rest.splice(i, 1)[0]; };
  const name = take(NAME), rank = take(RANK), id = take(ID);
  const length = name?.value.length ?? 0;
  // A long name gets smaller letters, so it is always printed in full.
  const size = length > 32 ? " n-s" : length > 20 ? " n-m" : "";
  const row = (x: { label: string; value: string }) => `<div class="x-row"><span class="x-k">${esc(x.label)}</span><span class="x-v">${esc(x.value)}</span></div>`;

  const head = `<div class="x-head"><img class="x-logo" src="${logo}" alt="Company logo" /><div class="x-co">${esc(f.companyName)}</div></div>`;
  // The stamp touches only the lower corner of the photo, never the face.
  const picture = f.showPhoto
    ? `<div class="x-pic">${photo ? `<img class="x-photo" src="${photo}" alt="Employee photo" onerror="this.style.visibility='hidden'" />` : `<div class="x-photo-ph"></div>`}${
      f.showPhotoStamp ? `<div class="x-stamp"><img src="${stamp}" alt="Company stamp" /></div>` : ""}</div>`
    : "";
  const nameHtml = name ? `<div class="x-name${size}">${esc(name.value)}</div>` : "";
  const rankHtml = rank ? `<div class="x-rank">${esc(rank.value)}</div>` : "";
  const idHtml = id ? `<div class="x-id"><span>${esc(id.label)}</span> ${esc(id.value)}</div>` : "";
  const rows = rest.length ? `<div class="x-rows">${rest.map(row).join("")}</div>` : "";
  const foot = `<div class="x-foot"><div class="x-addr">${spec.footer.addressTitle ? `<b>${esc(spec.footer.addressTitle)}</b><br/>` : ""}${
    [spec.footer.addressLines.map((l) => esc(l.trim().replace(/,$/, ""))).filter(Boolean).join(", "), ...spec.footer.contactLines.map(esc)].filter(Boolean).join("<br/>")}${
    spec.footer.validityLine ? `<div class="x-valid">${esc(spec.footer.validityLine)}</div>` : ""}</div>
      <div class="x-auth">${f.showAuthoritySignature ? `<span class="x-sig" data-signature-slot="company"></span>` : ""}<div class="x-line">${esc(f.authorityLabel)}</div></div></div>`;

  const middle = layout === "side"
    ? `<div class="x-two">${picture}<div class="x-facts">${idHtml}${rows}</div></div>${nameHtml}${rankHtml}`
    : `${picture}${nameHtml}${rankHtml}${idHtml}${rows}`;
  return `<div class="idcard-sheet"><div class="idcard-face"><div class="idcard idcard-front x-card x-${layout}">
      <div class="wm" style="background-image:url('${logo}')"></div>
      <div class="x-body">${head}${middle}${foot}</div></div></div></div>`;
}

/* The stamp picture has wide empty edges, so a small window shows only the stamp and its signature.
   Image sizes need !important: the app's global image rule outranks plain selectors. No transforms: the PDF maker applies them twice. */
export const ID_CARD_LAYOUT_CSS = `
.idcard.x-card { padding: 0; background: #fff; color: #111827; border: 1px solid #d1d5db; }
.x-card .wm { opacity: .035; }
.x-card .x-body { position: relative; z-index: 2; height: 100%; display: flex; flex-direction: column; }
.x-card .x-head { display: flex; align-items: center; gap: 7px; padding: 8px 10px 6px; }
.x-card .x-logo { width: 34px !important; height: 34px !important; max-width: none !important; margin: 0 !important; object-fit: contain; flex: 0 0 auto; display: block; }
.x-card .x-co { flex: 1; font-weight: 700; font-size: 11px; line-height: 1.2; }
.x-card .x-pic { position: relative; width: 86px; height: 102px; margin: 2px auto 0; flex: 0 0 auto; }
.x-card .x-photo, .x-card .x-photo-ph { display: block; width: 100% !important; height: 100% !important; max-width: none !important; margin: 0 !important; object-fit: cover; object-position: 50% 20%;
  border-radius: 7px; border: 1.5px solid #1f2937; background: #e5e7eb; }
.x-card .x-stamp, .x-card .x-sig { position: relative; display: block; overflow: hidden; width: 52px; height: 45px; }
.x-card .x-stamp { position: absolute; right: -41px; bottom: -3px; }
.x-card .x-stamp img, .x-card .x-sig img, .idcard.x-card .x-auth .x-sig img { position: absolute !important; display: block !important; left: -21.5px !important; top: -3.7px !important;
  width: 81px !important; height: 59.7px !important; max-width: none !important; max-height: none !important; margin: 0 !important; object-fit: fill !important; }
.x-card .x-name { padding: 0 9px; margin-top: 7px; text-align: center; font-weight: 800; font-size: 14px; line-height: 1.15; overflow-wrap: anywhere; }
.x-card .x-name.n-m { font-size: 12.5px; } .x-card .x-name.n-s { font-size: 11px; }
.x-card .x-rank { padding: 0 9px; margin-top: 2px; text-align: center; font-weight: 700; font-size: 10px; line-height: 1.2; color: #8a6a1f; }
.x-card .x-id { margin-top: 4px; text-align: center; font-weight: 800; font-size: 12px; line-height: 1.2; }
.x-card .x-id span { font-weight: 700; font-size: 8.5px; color: #4b5563; }
.x-card .x-rows { display: flex; flex-wrap: wrap; justify-content: center; gap: 1px 12px; margin-top: 3px; padding: 0 9px; }
.x-card .x-row { font-size: 9.5px; line-height: 1.3; }
.x-card .x-k { font-weight: 700; font-size: 8.5px; color: #4b5563; margin-right: 4px; }
.x-card .x-v { font-weight: 700; }
.x-card .x-foot { margin-top: auto; display: flex; align-items: flex-end; gap: 6px; padding: 5px 9px 7px; border-top: 1px solid #d1d5db; }
.x-card .x-addr { flex: 1; min-width: 0; font-size: 7.5px; line-height: 1.28; color: #111827; }
.x-card .x-valid { font-size: 7px; margin-top: 1px; font-weight: 700; }
.x-card .x-auth { flex: 0 0 62px; text-align: center; }
.x-card .x-sig { margin: 0 auto 1px; }
.x-card .x-line { border-top: 1px solid #111827; font-size: 7px; font-weight: 700; line-height: 1.25; padding-top: 1px; white-space: nowrap; }

.x-gold .x-head { background: #15130f; color: #f0d48a; padding-bottom: 8px; border-bottom: 2.5px solid #c9a24b; }
.x-gold .x-pic { margin-top: 7px; }
.x-gold .x-photo, .x-gold .x-photo-ph { border: 2px solid #c9a24b; }
.x-gold .x-foot { border-top: 2.5px solid #c9a24b; background: #faf6ec; }

.x-side .x-head { border-bottom: 1px solid #d1d5db; }
.x-side .x-two { display: flex; gap: 9px; padding: 9px 9px 0; }
.x-side .x-pic { margin: 0; width: 88px; height: 108px; }
.x-side .x-stamp { right: -46px; bottom: -12px; }
.x-side .x-facts { flex: 1; min-width: 0; }
.x-side .x-id { margin: 0; text-align: left; font-size: 15px; } .x-side .x-id span { display: block; }
.x-side .x-rows { display: block; padding: 0; margin-top: 5px; }
.x-side .x-row { font-size: 9.5px; line-height: 1.2; margin-top: 3px; }
.x-side .x-name { text-align: left; font-size: 16px; margin-top: 14px; } .x-side .x-name.n-m { font-size: 14px; } .x-side .x-name.n-s { font-size: 12.5px; }
.x-side .x-rank { text-align: left; font-size: 11px; }

.x-large .x-head { padding: 6px 10px 4px; } .x-large .x-logo { width: 28px !important; height: 28px !important; }
.x-large .x-pic { width: 74px; height: 88px; margin-top: 0; }
.x-large .x-name { font-size: 18px; margin-top: 5px; line-height: 1.1; } .x-large .x-name.n-m { font-size: 15px; } .x-large .x-name.n-s { font-size: 12.5px; }
.x-large .x-rank { font-size: 12px; }
.x-large .x-id { font-size: 18px; margin-top: 3px; line-height: 1.1; } .x-large .x-id span { font-size: 9.5px; }
.x-large .x-row { font-size: 11px; } .x-large .x-k { font-size: 9.5px; }
`;
