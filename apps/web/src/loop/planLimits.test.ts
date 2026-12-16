import { describe, expect, it } from "vite-plus/test";

import { limitTone, resetsIn } from "./planLimits";

describe("plan limits", () => {
  it("warns from 75% and turns critical at 90%", () => {
    expect([74.9, 75, 89.9, 90].map(limitTone)).toEqual(["normal", "warning", "warning", "critical"]);
  });

  it("says when a window resets, in the two largest units", () => {
    const minutes = (count: number) => resetsIn(count * 60_000, 0);
    expect([0, 42, 261, 1440, 8760].map(minutes)).toEqual(["now", "in 42m", "in 4h 21m", "in 1d", "in 6d 2h"]);
  });
});
