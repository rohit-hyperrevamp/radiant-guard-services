// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { haptic, hapticFor, setHapticsOn, startTapHaptics } from "./haptics";

const el = (html: string, pick = "[data-t]") => {
  document.body.innerHTML = html;
  return document.querySelector(pick);
};

describe("what a tap feels like", () => {
  it("buttons and links tap, choices tick, delete is stronger", () => {
    expect(hapticFor(el("<button><span data-t>Save</span></button>"))).toBe("tap");
    expect(hapticFor(el('<a href="/x" data-t>Open</a>'))).toBe("tap");
    expect(hapticFor(el('<button role="switch" data-t></button>'))).toBe("select");
    expect(hapticFor(el('<div role="option" data-t>One</div>'))).toBe("select");
    expect(hapticFor(el('<button class="bg-destructive" data-t>Delete</button>'))).toBe("strong");
  });
  it("nothing for plain text, disabled buttons and names of text boxes", () => {
    expect(hapticFor(el("<p data-t>Text</p>"))).toBeNull();
    expect(hapticFor(el("<button disabled data-t>Save</button>"))).toBeNull();
    expect(hapticFor(el('<button aria-disabled="true" data-t>Save</button>'))).toBeNull();
    expect(hapticFor(el("<label data-t>Name</label>"))).toBeNull();
    expect(hapticFor(el('<label data-t><input type="checkbox"> Agree</label>'))).toBe("select");
  });
});

describe("device rules", () => {
  const vibrate = vi.fn(() => true);
  const pointer = (coarse: boolean) => { window.matchMedia = ((q: string) => ({ matches: q.includes("coarse") && coarse })) as never; };
  let later = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000_000_000 + ++later * 10_000);
    vibrate.mockClear();
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
    setHapticsOn(true);
  });
  afterEach(() => vi.useRealTimers());

  it("vibrates on a touch phone, never on a laptop", () => {
    pointer(false); haptic("tap"); expect(vibrate).not.toHaveBeenCalled();
    pointer(true); haptic("tap"); expect(vibrate).toHaveBeenCalledTimes(1);
  });
  it("one tap buzzes once, but the answer still comes through", () => {
    pointer(true); haptic("tap"); haptic("select"); expect(vibrate).toHaveBeenCalledTimes(1);
    haptic("success"); expect(vibrate).toHaveBeenCalledTimes(2);
  });
  it("stays quiet when switched off, and for clicks made by code", () => {
    pointer(true); setHapticsOn(false); haptic("error"); expect(vibrate).not.toHaveBeenCalled();
    setHapticsOn(true); const stop = startTapHaptics(); (el("<button data-t>Go</button>") as HTMLElement).click(); expect(vibrate).not.toHaveBeenCalled(); stop();
  });
});
