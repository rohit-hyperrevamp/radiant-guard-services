import { describe, expect, it } from "vitest";
import { cleanFileLabel, employeeFiles, fileKind, personCode } from "./employee-files";

describe("employee files", () => {
  it("lists ID pictures first, then attached files, each file once", () => {
    const files = employeeFiles({
      photo_url: "https://x/sign/a/photo.jpg?token=1",
      aadhaar_image_url: "https://x/sign/a/front.jpg?token=1",
      documents: [
        { type: "Aadhar Card", url: "https://x/sign/a/front.jpg?token=2" },
        { type: "Bank Pass Book", url: "https://x/sign/a/bank.pdf?token=1" },
        { type: "Police Verification", url: "" },
        null,
      ],
      identification_proofs: [{ type: "Voter ID", url: "https://x/v.png" }],
    });
    expect(files.map((f) => [f.label, f.kind, f.hidden])).toEqual([
      ["Photo", "image", false],
      ["Aadhaar front", "image", true],
      ["Bank passbook", "pdf", true],
      ["Voter ID", "image", false],
    ]);
  });
  it("copes with nothing uploaded", () => {
    expect(employeeFiles({ documents: null, photo_url: "" })).toEqual([]);
  });
  it("reads the type from the saved name when the link has none", () => {
    expect(fileKind("https://x/file?token=a.b", "scan.PDF")).toBe("pdf");
    expect(fileKind("https://x/file")).toBe("other");
    expect(cleanFileLabel("  ")).toBe("Document");
  });
  it("shows the employee ID, never the old candidate number, once there is one", () => {
    expect(personCode({ employee_code: "50001", candidate_code: "CAN-1" })).toEqual({ label: "Employee ID", code: "50001" });
    expect(personCode({ employee_code: "", candidate_code: "CAN-1" })).toEqual({ label: "Candidate no.", code: "CAN-1" });
  });
});
