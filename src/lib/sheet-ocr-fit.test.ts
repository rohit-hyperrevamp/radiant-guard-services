import { describe, expect, it } from "vitest";

import { FIT_STEPS, SHEET_OCR_IMAGE_BUDGET, fitImageDataUrl, fitSheetOcrPayload, perImageBudget } from "./sheet-ocr-fit";

describe("sheet reader request size", () => {
  it("keeps the whole request under Vercel's 4.5 MB body limit", () => {
    expect(SHEET_OCR_IMAGE_BUDGET).toBeLessThan(4_500_000 - 300_000);
    expect(perImageBudget(3) * 3).toBeLessThanOrEqual(SHEET_OCR_IMAGE_BUDGET);
  });

  it("only ever shrinks: smaller sides and lower quality step by step", () => {
    for (let i = 1; i < FIT_STEPS.length; i++) {
      expect(FIT_STEPS[i]!.maxDim).toBeLessThanOrEqual(FIT_STEPS[i - 1]!.maxDim);
      expect(FIT_STEPS[i]!.quality).toBeLessThanOrEqual(FIT_STEPS[i - 1]!.quality);
    }
  });

  it("leaves images that already fit untouched", async () => {
    const small = "data:image/jpeg;base64," + "A".repeat(1000);
    expect(await fitImageDataUrl(small, 5000)).toBe(small);
    const p = { imageDataUrls: [small, small], dates: ["2026-11-21"] };
    expect(await fitSheetOcrPayload(p)).toEqual(p);
  });
});
