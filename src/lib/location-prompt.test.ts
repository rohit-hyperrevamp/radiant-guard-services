import { describe, expect, it, vi } from "vitest";
vi.mock("@/components/ConfirmProvider", () => ({ confirmChoice: vi.fn() }));
vi.mock("@/lib/self-attendance", () => ({ getCurrentPosition: vi.fn() }));
vi.mock("@/lib/location-permission", () => ({ checkLocationPermission: vi.fn(), requestLocationPermission: vi.fn() }));
vi.mock("@/lib/native", () => ({ isNativePlatform: () => false }));
import { confirmChoice } from "@/components/ConfirmProvider";
import { getCurrentPosition } from "@/lib/self-attendance";
import { checkLocationPermission } from "@/lib/location-permission";
import { deviceKind, locationHelp, requireLocation } from "./location-prompt";

import { beforeEach } from "vitest";
describe("location prompt", () => {
  beforeEach(() => { vi.resetAllMocks(); });
  it("knows the device", () => {
    expect(deviceKind("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", false)).toBe("windows");
    expect(deviceKind("Mozilla/5.0 (Linux; Android 14)", false)).toBe("android-web");
    expect(deviceKind("anything", true)).toBe("app");
  });
  it("blocked vs off give different steps", () => {
    expect(locationHelp("denied", "app").title).toBe("Allow location for Radiant");
    expect(locationHelp("prompt", "windows").steps).toContain("Location services");
  });
  it("asks again until location works", async () => {
    const geo = { lat: 1, lng: 2, accuracy: 10 };
    vi.mocked(getCurrentPosition).mockRejectedValueOnce(new Error("off")).mockResolvedValueOnce(geo);
    vi.mocked(checkLocationPermission).mockResolvedValue("prompt");
    vi.mocked(confirmChoice).mockResolvedValueOnce("confirm");
    await expect(requireLocation("in", false)).resolves.toEqual(geo);
    expect(confirmChoice).toHaveBeenCalledTimes(1);
  });
  it("office network may continue without; cancel stops", async () => {
    vi.mocked(getCurrentPosition).mockRejectedValue(new Error("off"));
    vi.mocked(confirmChoice).mockResolvedValueOnce("extra");
    await expect(requireLocation("in", true)).resolves.toBeNull();
    vi.mocked(confirmChoice).mockResolvedValueOnce("cancel");
    await expect(requireLocation("out", false)).resolves.toBe("cancel");
  });
});
