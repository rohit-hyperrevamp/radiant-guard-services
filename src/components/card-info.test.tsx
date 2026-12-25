// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardInfo } from "@/components/WhyHint";

let root: Root, host: HTMLDivElement;
const mount = (el: React.ReactNode) => act(async () => root.render(el));
const info = () => document.querySelector<HTMLElement>("[data-card-info]")!;
const shown = () => document.body.textContent!.includes("Where it comes from");
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ""; });

describe("the small i on a card", () => {
  it("opens the explanation and never the card behind it; a second tap closes it", async () => {
    const open = vi.fn();
    await mount(<div onClick={open} onKeyDown={open}>Payroll<CardInfo k="pay" /></div>);
    expect(info().getAttribute("aria-label")).toBe("What is this: Payroll");
    await act(async () => info().click());
    expect(shown()).toBe(true);
    const text = [...document.querySelectorAll("p")].find((p) => p.textContent!.startsWith("Where it comes from"))!;
    await act(async () => text.click());
    await act(async () => info().click());
    expect(info().getAttribute("data-state")).toBe("closed");
    expect(open).not.toHaveBeenCalled();
  });

  it("opens on keyboard focus and closes when focus moves on", async () => {
    await mount(<CardInfo k="att" />);
    info().matches = ((s: string) => s === ":focus-visible") as never;
    await act(async () => info().focus());
    await wait(160);
    expect(info().getAttribute("data-state")).toBe("open");
    await act(async () => info().blur());
    await wait(20);
    expect(info().getAttribute("data-state")).toBe("closed");
  });

  it("draws nothing for a page without its own text", async () => {
    await mount(<CardInfo page="/admin/payroll/some-site" />);
    expect(host.innerHTML).toBe("");
  });
});
