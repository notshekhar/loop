import { describe, expect, test } from "bun:test";
import { parseClaudeUsage, parseCodexRateLimits } from "../src/providers/native-agents/plan-limits";

describe("plan limits", () => {
    test("Claude Code's windows, with per-model ones kept out of the glance", () => {
        const { plan, windows } = parseClaudeUsage({
            subscription_type: "max",
            rate_limits_available: true,
            rate_limits: {
                five_hour: { utilization: 14, resets_at: "2026-12-16T12:00:00Z" },
                seven_day: { utilization: 80.5, resets_at: null },
                seven_day_opus: null,
                model_scoped: [{ display_name: "Fable", utilization: 3, resets_at: null }],
            },
        });
        expect(plan).toBe("Max");
        expect(windows.map((w) => [w.label, w.usedPercent, w.resetsAt, w.general])).toEqual([
            ["5-hour", 14, Date.parse("2026-12-16T12:00:00Z"), true],
            ["Weekly", 80.5, null, true],
            ["Weekly · Fable", 3, null, false],
        ]);
    });

    test("an API key has no windows rather than zeroes", () => {
        expect(parseClaudeUsage({ rate_limits_available: false, rate_limits: null })).toEqual({ windows: [] });
        expect(parseCodexRateLimits({ rateLimits: null })).toEqual({ windows: [] });
    });

    test("Codex's windows are named by their length, and its main bucket is not repeated", () => {
        const main = {
            limitId: "codex",
            planType: "plus",
            primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1_800_000_000 },
            secondary: { usedPercent: 5, windowDurationMins: 10_080, resetsAt: null },
        };
        const spark = { limitId: "spark", limitName: "Spark", primary: { usedPercent: 1, windowDurationMins: 43_200 } };
        const { plan, windows } = parseCodexRateLimits({
            rateLimits: main,
            rateLimitsByLimitId: { codex: main, spark },
        });
        expect(plan).toBe("Plus");
        expect(windows.map((w) => [w.label, w.shortLabel, w.resetsAt, w.general])).toEqual([
            ["5-hour", "5h", 1_800_000_000_000, true],
            ["Weekly", "wk", null, true],
            ["Monthly · Spark", "mo Spark", null, false],
        ]);
    });
});
