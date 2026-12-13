import { describe, expect, it } from "vitest";
import {
  labelClasses,
  quickDue,
  taskDueState,
  taskFileContentType,
  taskFileProblem,
  taskStatusInfo,
} from "./task-ui";

const base = {
  id: "t",
  assignment_group_id: null,
  assignee_id: "a",
  created_by: "c",
  acknowledged_at: null,
  due_at: null as string | null,
};
const t = (status: string, review_status = "not_submitted", due_at: string | null = null) => ({
  ...base,
  status,
  review_status,
  due_at,
});
const NOW = new Date("2026-12-13T06:30:00Z").getTime(); // 12:00 IST

describe("task status word", () => {
  it("shows submitted work as waiting for review, not completed", () => {
    expect(taskStatusInfo(t("completed", "pending")).label).toBe("Waiting for review");
    expect(taskStatusInfo(t("completed", "accepted")).label).toBe("Completed");
  });
  it("shows returned work as Returned until it is acknowledged again", () => {
    expect(taskStatusInfo(t("open", "returned")).key).toBe("returned");
    expect(taskStatusInfo(t("acknowledged", "returned")).key).toBe("acknowledged");
  });
  it("names the other states", () => {
    expect(taskStatusInfo(t("open")).label).toBe("New");
    expect(taskStatusInfo(t("extension_requested")).label).toBe("More time asked");
    expect(taskStatusInfo(t("cancelled")).label).toBe("Cancelled");
  });
});

describe("due chip", () => {
  it("marks overdue open work with how late it is", () => {
    expect(taskDueState(t("open", "not_submitted", "2026-12-11T06:30:00Z"), NOW)).toEqual({
      kind: "overdue",
      text: "Overdue by 2 d",
    });
  });
  it("never marks finished or submitted work overdue", () => {
    expect(taskDueState(t("completed", "pending", "2026-12-11T06:30:00Z"), NOW).kind).toBe("done");
    expect(taskDueState(t("cancelled", "not_submitted", "2026-12-11T06:30:00Z"), NOW).kind).toBe(
      "done",
    );
  });
  it("warns within two hours, then today, then later", () => {
    expect(taskDueState(t("open", "x", "2026-12-13T07:30:00Z"), NOW)).toEqual({
      kind: "soon",
      text: "Due in 1 h",
    });
    expect(taskDueState(t("open", "x", "2026-12-13T12:30:00Z"), NOW).kind).toBe("today");
    expect(taskDueState(t("open", "x", "2026-12-16T06:30:00Z"), NOW)).toEqual({
      kind: "later",
      text: "Due in 3 d",
    });
    expect(taskDueState(t("open"), NOW).kind).toBe("none");
  });
});

describe("helpers", () => {
  it("falls back to slate for unknown label colours", () => {
    expect(labelClasses("nope")).toEqual(labelClasses("slate"));
    expect(labelClasses("teal").dot).toContain("teal");
  });
  it("gives quick due dates at 6 pm", () => {
    const now = new Date(2026, 11, 13, 9, 0);
    expect(quickDue("today", now)).toEqual({ date: "2026-12-13", time: "18:00" });
    expect(quickDue("tomorrow", now).date).toBe("2026-12-14");
    expect(quickDue("week", now).date).toBe("2026-12-20");
  });
  it("resolves phone files without a MIME type from the extension", () => {
    expect(taskFileContentType("report.docx", "")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(taskFileContentType("photo.JPG", "application/octet-stream")).toBe("image/jpeg");
    expect(taskFileContentType("voice.opus", "")).toBe("audio/ogg");
    expect(taskFileContentType("virus.exe", "application/x-msdownload")).toBeNull();
  });
  it("refuses files over 20 MB or of unknown type", () => {
    expect(taskFileProblem({ name: "a.pdf", type: "application/pdf", size: 1000 })).toBeNull();
    expect(
      taskFileProblem({ name: "a.pdf", type: "application/pdf", size: 21 * 1024 * 1024 }),
    ).toMatch(/20 MB/);
    expect(taskFileProblem({ name: "a.exe", type: "", size: 10 })).toMatch(/cannot be attached/);
  });
});
