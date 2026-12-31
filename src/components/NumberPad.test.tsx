// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { NumberPad } from "./NumberPad";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.restoreAllMocks());

function Box() {
  const [v, setV] = useState("");
  return <><output>{v}</output><NumberPad value={v} max={4} onChange={setV} /></>;
}
async function draw(agent: string) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
  const host = document.createElement("div");
  await act(async () => createRoot(host).render(<Box />));
  const press = (name: string) => act(async () => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!.click());
  return { host, press, value: () => host.querySelector("output")!.textContent };
}

it("types a number without the phone's keyboard, stops at the limit and deletes", async () => {
  const p = await draw("Mozilla/5.0 (Linux; Android 14; SM-S908E; wv)");
  await p.press("Keyboard not typing? Use number buttons");
  for (const d of "98706") await p.press(d);
  expect(p.value()).toBe("9870");
  await p.press("Delete last digit");
  expect(p.value()).toBe("987");
});

it("is not offered on an iPhone or a computer", async () => {
  expect((await draw("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).host.querySelector("button")).toBeNull();
});
