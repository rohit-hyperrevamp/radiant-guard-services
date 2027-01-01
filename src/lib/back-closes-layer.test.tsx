// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { closeTopLayer } from "@/lib/back-closes-layer";

afterEach(() => { document.body.innerHTML = ""; });

describe("back closes the open window first", () => {
  it("nothing open: back may leave the page", () => {
    document.body.innerHTML = `<div role="dialog" data-state="closed"></div><div role="tooltip" data-state="open"></div>`;
    expect(closeTopLayer()).toBe(false);
  });
  it.each(["dialog", "alertdialog", "menu", "listbox"])("an open %s gets Esc and back stays on the page", (role) => {
    document.body.innerHTML = `<div role="${role}" data-state="open"></div>`;
    let keys = 0;
    const on = (e: KeyboardEvent) => { if (e.key === "Escape") keys++; };
    document.addEventListener("keydown", on, true);
    expect(closeTopLayer()).toBe(true);
    document.removeEventListener("keydown", on, true);
    expect(keys).toBe(1);
  });
});
