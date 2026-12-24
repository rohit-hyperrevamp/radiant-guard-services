import { describe, expect, it } from "vitest";
import { documentNames, documentPath } from "./named-documents";

describe("named documents", () => {
  it.each([
    ["Court notice", "notice.pdf"],
    ["Completion / signed proof", "signed.jpg"],
    ["Hearing -- order", "order--final.pdf"],
  ])("keeps the custom name and file name of %s", (title, filename) => {
    const path = documentPath("case-id", title, filename);
    expect(path.split("/")).toHaveLength(2);
    expect(documentNames(path)).toEqual({ title, filename });
  });
  it("still reads older attachments", () => {
    expect(documentNames("task-id/1720000000000-original.pdf")).toEqual({
      title: "original.pdf",
      filename: "original.pdf",
    });
  });
});
