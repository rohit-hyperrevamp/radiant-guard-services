import { describe, expect, it } from "vitest";
import { alreadyDecidedLine, approvalEventLabel, approvalStatusLabel, opensHere } from "./approval-view";

describe("approvals page words", () => {
  it("uses one word for each outcome", () => {
    expect(["pending", "approved", "rejected", "cancelled"].map(approvalStatusLabel)).toEqual(["Waiting", "Approved", "Sent back", "Withdrawn"]);
    expect(approvalEventLabel("rejected")).toBe("Sent back");
  });
  it("says when a request is already decided", () => {
    expect(alreadyDecidedLine({ status: "pending", decided_at: null })).toBeNull();
    expect(alreadyDecidedLine({ status: "approved", decided_at: "2026-12-20T06:00:00Z" }, "Asha Test")).toBe("Already decided: approved by Asha Test on 20 Dec 2026");
    expect(alreadyDecidedLine({ status: "rejected", decided_at: null })).toBe("Already decided: sent back");
    expect(alreadyDecidedLine({ status: "cancelled", decided_at: null }, "Ravi Test")).toBe("Withdrawn by Ravi Test");
  });
  it("opens joiners and other kinds on their own page", () => {
    expect(opensHere({ kind: "approval", link: "/admin/approvals?request=1" })).toBe(true);
    expect(opensHere({ kind: "approval", link: "/admin/sales/prospects/1" })).toBe(true);
    expect(opensHere({ kind: "approval", link: "/admin/hr/joiners?review=1" })).toBe(false);
    expect(opensHere({ kind: "interview", link: "/admin/hr/recruitment/candidates/1" })).toBe(false);
  });
});
