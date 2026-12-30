import { describe, expect, it } from "vitest";
import { idCardSheetHtml } from "./id-card-print";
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
});
