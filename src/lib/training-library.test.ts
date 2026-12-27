import { describe, expect, it } from "vitest";
import { categoryDocuments, trainingCategory, type TrainingDocument } from "./training-library";

describe("department training categories", () => {
  it("groups HR and Payroll guides together", () => {
    expect(trainingCategory("hr")).toBe("hr");
    expect(trainingCategory("payroll")).toBe("hr");
  });
  it("keeps transport guides separate from inventory", () => {
    const docs = ["transport", "inventory", "guard"].map((role_key, i) => ({ id: String(i), role_key, title: role_key, description: null, file_path: "test.pdf", file_name: "test.pdf", size_bytes: 1, sort_order: i } satisfies TrainingDocument));
    expect(categoryDocuments(docs, "transport").map((d) => d.role_key)).toEqual(["transport"]);
  });
  it("retains existing Field Officer and Security Guard categories", () => {
    expect(trainingCategory("field_officer")).toBe("field_officer");
    expect(trainingCategory("guard")).toBe("guard");
  });
  it("retains uncategorised guides in the programme category", () => {
    expect(trainingCategory("general")).toBe("general");
    expect(trainingCategory("sales")).toBe("sales");
    expect(trainingCategory("everyday")).toBe("everyday");
    expect(trainingCategory("something_new")).toBe("general");
  });
});
describe("training platform", () => {
  it("treats rows without a platform as computer guides", async () => {
    const { trainingPlatformOf, isTrainingVideo } = await import("./training-library");
    expect(trainingPlatformOf({})).toBe("desktop");
    expect(trainingPlatformOf({ platform: "mobile" })).toBe("mobile");
    expect(isTrainingVideo({ mime_type: "video/mp4" })).toBe(true);
    expect(isTrainingVideo({ file_path: "guard/videos/Guard-01.mp4" })).toBe(true);
    expect(isTrainingVideo({ mime_type: "application/pdf", file_path: "x.pdf" })).toBe(false);
  });
});
describe("video language and length", () => {
  const m = { id: "1", role_key: "guard", title: "Start", title_hi: "शुरू", description: null, file_path: "a.mp4", file_path_hi: "a-Hindi.mp4", file_name: "a.mp4", size_bytes: 1, sort_order: 1 };
  it("uses the Hindi film and title only when there is a Hindi film", async () => {
    const { trainingInLang } = await import("./training-library");
    expect(trainingInLang(m, "hi")).toMatchObject({ title: "शुरू", path: "a-Hindi.mp4", fileName: "a.mp4" });
    expect(trainingInLang({ ...m, file_path_hi: null }, "hi")).toMatchObject({ title: "Start", path: "a.mp4" });
    expect(trainingInLang(m, "en").path).toBe("a.mp4");
  });
  it("writes the length in minutes and seconds", async () => {
    const { videoLength } = await import("./training-library");
    expect(videoLength(95)).toBe("1:35");
    expect(videoLength(59.6)).toBe("1:00");
    expect(videoLength(null)).toBe("");
  });
});
