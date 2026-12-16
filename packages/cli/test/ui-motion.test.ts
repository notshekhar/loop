/**
 * A `ui` spec's `animate` block in the terminal: the row redraws with each
 * frame's values, and motion stops by itself — when every track has played,
 * or after the terminal's budget, since a row that scrolled into the history
 * can never be redrawn anyway.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { stripTerminalSequences } from "@notshekhar/loop-tui";
import { checkUiSpec, type UiAnimation } from "@notshekhar/loop-core";
import { initTheme } from "../src/interactive/ui/theme";
import { LiveUi } from "../src/interactive/ui-spec/live";
import { stripMarks } from "../src/interactive/ui-spec/marks";
import { MOTION_BUDGET_MS } from "../src/interactive/ui-spec/motion";
import { setUiHost } from "../src/interactive/ui-spec/host";

beforeAll(() => initTheme("night"));

let renders = 0;
afterEach(() => {
    renders = 0;
    setUiHost(null);
});

const SPINNER = {
    root: "t",
    state: { spin: "◐", load: 0 },
    elements: { t: { type: "Text", props: { content: { $template: "${/spin} loading ${/load}" } }, children: [] } },
    animate: {
        cycles: [{ path: "/spin", values: ["◐", "◓", "◑", "◒"], ms: 100 }],
        tweens: [{ path: "/load", from: 0, to: 100, ms: 1000, ease: "linear", round: 0 }],
    },
};

function checked(spec: unknown): { spec: Parameters<typeof LiveUi>[0]; animation: UiAnimation } {
    const result = checkUiSpec(spec);
    if (!result.ok || !result.animation) throw new Error(result.ok ? "no animation" : result.error);
    return { spec: result.spec, animation: result.animation };
}

/** A live UI whose motion runs on a clock the test moves. */
function liveOnClock(spec: unknown) {
    setUiHost({ submit: () => {}, requestRender: () => renders++, claimKeyboard: () => {} });
    const { spec: drawn, animation } = checked(spec);
    const ui = new LiveUi(drawn, "Spinner");
    let now = 1_000;
    const motion = ui.animate(animation, () => now);
    const text = () => ui.render(80).map((l) => stripTerminalSequences(stripMarks(l))).join("\n");
    return {
        motion,
        text,
        advance(ms: number) {
            now += ms;
            motion.tick();
        },
    };
}

describe("a moving UI in the terminal", () => {
    test("redraws with each frame's values", () => {
        const ui = liveOnClock(SPINNER);
        expect(ui.text()).toContain("◐ loading 0");
        ui.advance(250);
        expect(ui.text()).toContain("◑ loading 25");
        expect(renders).toBeGreaterThan(0);
        ui.motion.stop();
    });

    test("stops once every track has played once", () => {
        const ui = liveOnClock({ ...SPINNER, animate: { tweens: SPINNER.animate.tweens } });
        expect(ui.motion.running).toBe(true);
        ui.advance(1_000);
        expect(ui.text()).toContain("loading 100");
        expect(ui.motion.running).toBe(false);
    });

    test("a loop stops after the terminal's budget, on the frame it reached", () => {
        const ui = liveOnClock(SPINNER);
        ui.advance(MOTION_BUDGET_MS);
        expect(ui.motion.running).toBe(false);
        const last = ui.text();
        expect(last).toContain("loading 100");
    });
});
