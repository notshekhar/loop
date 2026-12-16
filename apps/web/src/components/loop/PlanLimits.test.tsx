import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import type { PlanLimits, PlanLimitWindow } from "../../loop/planLimits";
import { PlanLimitsGlance } from "./PlanLimits";

const window = (id: string, shortLabel: string, usedPercent: number): PlanLimitWindow => ({
  id,
  label: shortLabel === "5h" ? "5-hour" : "Weekly",
  shortLabel,
  usedPercent,
  resetsAt: null,
  general: true,
});

const limits = (...windows: PlanLimitWindow[]): PlanLimits => ({
  agent: "claude-code",
  windows,
  checkedAt: 0,
});

const glance = (l: PlanLimits, compact = false) =>
  renderToStaticMarkup(<PlanLimitsGlance compact={compact} limits={l} />);

describe("the plan limits glance in the composer", () => {
  it("is just rings while the plan is comfortable — no words to read past", () => {
    const html = glance(limits(window("5h", "5h", 34), window("week", "Week", 61)));
    expect(html.match(/<circle/g)).toHaveLength(4);
    expect(html).not.toContain("34%</span>");
    expect(html).not.toContain("61%</span>");
    // Still fully described for a screen reader.
    expect(html).toContain("Plan limits: 5-hour 34% used, Weekly 61% used");
  });

  it("names the window that is running out, in its tone", () => {
    const html = glance(limits(window("5h", "5h", 20), window("week", "Week", 82)));
    expect(html).toContain("Week 82%");
    expect(html).toContain("text-warning");
  });

  it("goes red near the end", () => {
    expect(glance(limits(window("5h", "5h", 95)))).toContain("text-destructive");
  });

  it("keeps to the rings when the composer is narrow", () => {
    expect(glance(limits(window("week", "Week", 95)), true)).not.toContain("Week 95%");
  });

  it("draws nothing for a sign-in without plan windows", () => {
    expect(glance(limits())).toBe("");
  });
});
