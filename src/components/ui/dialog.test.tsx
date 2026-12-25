// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ask, history } = vi.hoisted(() => ({ ask: vi.fn(async () => false), history: [] as { type: string }[] }));
vi.mock("@/components/ConfirmProvider", () => ({ confirmAction: ask }));
vi.mock("sonner", () => ({ toast: { getHistory: () => history } }));
import { Dialog, DialogContent, DialogFooter, DialogTitle, useDialogDirty } from "./dialog";

let root: Root, host: HTMLDivElement;
const closed = vi.fn();
function Edit() {
  const { markDirty } = useDialogDirty();
  return <button onClick={markDirty}>type something</button>;
}
function Form({ own = false, view = false }) {
  const [open, setOpen] = useState(true);
  const [box, setBox] = useState(true);
  const close = () => { setOpen(false); closed(); };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Form</DialogTitle>
        <div data-own-close-guard={own ? "" : undefined}><Edit /></div>
        {box && <div><button onClick={() => setBox(false)}>Cancel</button></div>}
        <DialogFooter><button data-t="cancel" onClick={close}>Cancel</button>{!view && <button data-t="save">Save</button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
const q = (s: string) => document.querySelector<HTMLButtonElement>(s)!;
const byText = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === t)!;
const tap = (b: HTMLElement) => act(async () => { b.click(); await Promise.resolve(); });
const mount = (el = <Form />) => act(async () => root.render(el));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  HTMLElement.prototype.scrollTo = vi.fn() as never;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  ask.mockReset(); ask.mockResolvedValue(false); closed.mockReset(); history.length = 0;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe("unsaved work is never thrown away silently", () => {
  it("X and Cancel close at once when nothing was typed", async () => {
    await mount(); await tap(q("[data-dialog-close]"));
    expect(ask).not.toHaveBeenCalled(); expect(closed).toHaveBeenCalledTimes(1);
  });
  it("X asks after typing, and keeps the form when the person keeps editing", async () => {
    await mount(); await tap(byText("type something")); await tap(q("[data-dialog-close]"));
    expect(ask).toHaveBeenCalledTimes(1); expect(closed).not.toHaveBeenCalled();
    ask.mockResolvedValue(true); await tap(q("[data-dialog-close]"));
    expect(closed).toHaveBeenCalledTimes(1);
  });
  it("Cancel asks once after typing, then closes once", async () => {
    await mount(); await tap(byText("type something")); ask.mockResolvedValue(true); await tap(q("[data-t=cancel]"));
    expect(ask).toHaveBeenCalledTimes(1); expect(closed).toHaveBeenCalledTimes(1);
  });
  it("Cancel in a small box inside the form does not close the form", async () => {
    await mount(); await tap(byText("type something")); await tap(byText("Cancel"));
    expect(ask).not.toHaveBeenCalled(); expect(closed).not.toHaveBeenCalled(); expect(q("[data-t=save]")).toBeTruthy();
  });
  it("a refused save still asks; a successful one does not", async () => {
    await mount(); await tap(byText("type something")); await tap(q("[data-t=save]")); await tap(q("[data-dialog-close]"));
    expect(ask).toHaveBeenCalledTimes(1);
    await tap(q("[data-t=save]")); history.push({ type: "success" }); await tap(q("[data-dialog-close]"));
    expect(ask).toHaveBeenCalledTimes(1); expect(closed).toHaveBeenCalledTimes(1);
  });
  it("forms with their own prompt, and views without a save, are not asked here", async () => {
    await mount(<Form own />); await tap(byText("type something")); await tap(q("[data-dialog-close]"));
    expect(ask).not.toHaveBeenCalled(); expect(closed).toHaveBeenCalledTimes(1);
  });
  it("a view with only filters closes at once", async () => {
    await mount(<Form view />); await tap(byText("type something")); await tap(q("[data-dialog-close]"));
    expect(ask).not.toHaveBeenCalled();
  });
});
