import { describe, expect, it } from "vitest";
import { idCardSheetHtml } from "./id-card-print";
import { ID_CARD_LAYOUTS } from "./id-card-layouts";
import { absoluteAssetUrl, type CandidateForRender, expandIdCardBody, idCardBodyFor, serializeIdCardSpec, DEFAULT_ID_CARD_SPEC } from "./company-documents";

const cards = (n: number) => Array.from({ length: n }, (_, i) => `<b>card ${i}</b>`);
const pages = (html: string) => html.match(/<section>/g)?.length ?? 0;

describe("printing ID cards", () => {
  it("puts nine cards on an A4 page and one on a card printer page", () => {
    expect(pages(idCardSheetHtml(cards(10), "a4"))).toBe(2);
    expect(pages(idCardSheetHtml(cards(9), "a4"))).toBe(1);
    expect(pages(idCardSheetHtml(cards(3), "card"))).toBe(3);
    expect(idCardSheetHtml(cards(1), "card")).toContain("size: 54mm 85.6mm");
  });
  it("keeps a loaded photo's address and finds the logo of older templates", () => {
    expect(absoluteAssetUrl("blob:http://x/1")).toBe("blob:http://x/1");
    expect(absoluteAssetUrl("/__l5e/assets-v1/ab/logo.png")).toMatch(/^https?:\/\/[^/]+\/media\/ab\/logo\.png$/);
  });
  it("fills the card from the record", () => {
    const person = { full_name: 'Asha "A" Sample', photo_url: "blob:http://x/2", employee_code: "92007", designation_name: "Security Guard", blood_group: "O+", preferred_joining_date: "2026-12-15", nominees: [], esic_family: [] } as unknown as CandidateForRender;
    const html = expandIdCardBody(idCardBodyFor(serializeIdCardSpec(DEFAULT_ID_CARD_SPEC), person));
    for (const part of ["Asha", "Sample", "92007", "Security Guard", "O+", "blob:http://x/2"]) expect(html).toContain(part);
    expect(html).not.toMatch(/\$[a-z_]+/);
  });
  it("shows every detail, the stamp and the signature place in every design", () => {
    const person = { full_name: "Asha Sample", photo_url: "blob:http://x/2", employee_code: "92007", designation_name: "Security Guard", blood_group: "O+", preferred_joining_date: "2026-12-15", nominees: [], esic_family: [] } as unknown as CandidateForRender;
    const saved = serializeIdCardSpec(DEFAULT_ID_CARD_SPEC);
    for (const { key } of ID_CARD_LAYOUTS) {
      const html = expandIdCardBody(idCardBodyFor(saved, person, key));
      for (const part of ["Asha Sample", "92007", "Security Guard", "O+", "15 Dec 2026", "Clover Hills Plaza", "09156453001", "Validity", "Issuing Authority", "company-stamp", 'data-signature-slot="company"', "blob:http://x/2"]) expect(html, key).toContain(part);
      expect(html).toContain('<div class="wm"');
    }
  });
  it("keeps a design saved before the choice as the classic one", () => {
    const { layout: _none, ...old } = DEFAULT_ID_CARD_SPEC;
    expect(expandIdCardBody(JSON.stringify(old))).not.toContain("x-card");
    expect(expandIdCardBody(JSON.stringify({ ...old, layout: "gold" }))).toContain("x-gold");
    expect(expandIdCardBody(JSON.stringify({ ...old, layout: "nonsense" }))).not.toContain("x-card");
  });
});
