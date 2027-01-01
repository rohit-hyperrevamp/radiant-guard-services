// @vitest-environment jsdom
import { test, expect } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfirmProvider, confirmAction, notifySaved } from "@/components/ConfirmProvider";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const wait = (n: number) => act(async () => { await new Promise((r) => setTimeout(r, n)); });
test("a question is always answered, also when a notice opens over it", async () => {
  const el = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(el).render(<ConfirmProvider><i /></ConfirmProvider>));
  let first: unknown = "never", second: unknown = "never";
  await act(async () => { void confirmAction({ title: "End duty?" }).then((v) => (first = v)); });
  await act(async () => { void notifySaved({ title: "Saved" }).then((v) => (second = v)); });
  expect(document.body.textContent).toContain("Saved");
  const done = [...document.querySelectorAll("button")].find((b) => b.textContent === "Done")!;
  await act(async () => done.click());
  await wait(300);
  expect(second).toBe(true);
  expect(document.querySelectorAll("[role=alertdialog]").length).toBe(0);
  expect(first).not.toBe("never");
});
