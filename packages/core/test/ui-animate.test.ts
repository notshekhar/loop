/**
 * Motion in a `ui` spec: the `animate` block's check (its errors go to the
 * model), and the value every animated path has at a given moment — which
 * both the terminal and the desktop play from.
 */
import { describe, expect, test } from "bun:test";
import {
    animationSettled,
    animationValues,
    checkUiAnimation,
    checkUiSpec,
    createUiSession,
    splitAnimation,
    type UiAnimation,
} from "../src/tools/ui";

function animation(raw: unknown): UiAnimation {
    const checked = checkUiAnimation(raw);
    if (!checked.ok || !checked.animation) throw new Error(checked.ok ? "no animation" : checked.error);
    return checked.animation;
}

const valueAt = (a: UiAnimation, ms: number, path: string) => new Map(animationValues(a, ms)).get(path);

describe("tweens", () => {
    test("move from → to over ms, easing in between, then hold", () => {
        const a = animation({ tweens: [{ path: "/p", from: 0, to: 1, ms: 1000, ease: "linear" }] });
        expect(valueAt(a, 0, "/p")).toBe(0);
        expect(valueAt(a, 250, "/p")).toBe(0.25);
        expect(valueAt(a, 1000, "/p")).toBe(1);
        expect(valueAt(a, 5000, "/p")).toBe(1);
    });

    test("ease out is ahead of linear halfway through", () => {
        const a = animation({ tweens: [{ path: "/p", from: 0, to: 1, ms: 1000, ease: "out" }] });
        expect(valueAt(a, 500, "/p") as number).toBeGreaterThan(0.5);
    });

    test("loop restarts and bounce comes back", () => {
        const a = animation({
            tweens: [
                { path: "/loop", from: 0, to: 10, ms: 1000, ease: "linear", repeat: "loop" },
                { path: "/bounce", from: 0, to: 10, ms: 1000, ease: "linear", repeat: "bounce" },
            ],
        });
        expect(valueAt(a, 1250, "/loop")).toBe(2.5);
        expect(valueAt(a, 1250, "/bounce")).toBe(7.5);
    });

    test("tween arrays element by element — a chart growing in", () => {
        const a = animation({ tweens: [{ path: "/data", from: [0, 0, 0], to: [4, 8, 2], ms: 100, ease: "linear" }] });
        expect(valueAt(a, 50, "/data")).toEqual([2, 4, 1]);
    });

    test("delay holds the start value, round trims the digits", () => {
        const a = animation({ tweens: [{ path: "/n", from: 0, to: 100, ms: 300, delay: 200, ease: "linear", round: 0 }] });
        expect(valueAt(a, 100, "/n")).toBe(0);
        expect(valueAt(a, 300, "/n")).toBe(33);
    });
});

describe("cycles", () => {
    test("step through their values, looping by default", () => {
        const a = animation({ cycles: [{ path: "/spin", values: ["a", "b", "c"], ms: 100 }] });
        expect([0, 100, 250, 300].map((ms) => valueAt(a, ms, "/spin"))).toEqual(["a", "b", "c", "a"]);
    });

    test("once stops on the last value", () => {
        const a = animation({ cycles: [{ path: "/s", values: [1, 2], ms: 100, repeat: "once" }] });
        expect(valueAt(a, 900, "/s")).toBe(2);
    });
});

describe("settling", () => {
    test("settles once every track has played once", () => {
        const a = animation({
            tweens: [{ path: "/p", from: 0, to: 1, ms: 500 }],
            cycles: [{ path: "/s", values: [1, 2], ms: 100, repeat: "once" }],
        });
        expect(animationSettled(a, 400)).toBe(false);
        expect(animationSettled(a, 500)).toBe(true);
    });

    test("a loop never settles", () => {
        const a = animation({ cycles: [{ path: "/s", values: [1, 2], ms: 100 }] });
        expect(animationSettled(a, 10_000_000)).toBe(false);
    });
});

describe("the check", () => {
    test("no block, or an empty one, is no animation", () => {
        expect(checkUiAnimation(undefined)).toEqual({ ok: true, animation: null });
        expect(checkUiAnimation({})).toEqual({ ok: true, animation: null });
    });

    test("names what is wrong, so the model can fix it", () => {
        const error = (raw: unknown) => {
            const checked = checkUiAnimation(raw);
            return checked.ok ? "" : checked.error;
        };
        expect(error({ tweens: [{ path: "p", from: 0, to: 1, ms: 100 }] })).toContain("animate.tweens[0].path");
        expect(error({ tweens: [{ path: "/p", from: [0], to: [1, 2], ms: 100 }] })).toContain("same length");
        expect(error({ tweens: [{ path: "/p", from: 0, to: 1, ms: 1 }] })).toContain("animate.tweens[0].ms");
        expect(error({ tweens: [{ path: "/p", from: 0, to: 1, ms: 100, ease: "wobbly" }] })).toContain("ease");
        expect(error({ cycles: [{ path: "/s", values: [], ms: 100 }] })).toContain("animate.cycles[0].values");
        expect(error({ fps: 240 })).toContain("fps");
    });

    test("a spec with motion passes the catalog check, motion apart", () => {
        const raw = {
            root: "t",
            state: { load: 0 },
            elements: { t: { type: "Meter", props: { value: { $state: "/load" } }, children: [] } },
            animate: { tweens: [{ path: "/load", from: 0, to: 0.7, ms: 800 }] },
        };
        const checked = checkUiSpec(raw);
        expect(checked.ok).toBe(true);
        if (!checked.ok) return;
        expect(checked.animation?.tweens).toHaveLength(1);
        expect("animate" in checked.spec).toBe(false);
        expect(splitAnimation(raw).spec).not.toHaveProperty("animate");
    });

    test("a spec with broken motion is refused with the motion's error", () => {
        const checked = checkUiSpec({
            root: "t",
            elements: { t: { type: "Text", props: { text: "x" }, children: [] } },
            animate: { tweens: "fast" },
        });
        expect(checked).toEqual({ ok: false, error: "animate.tweens must be an array." });
    });
});

describe("a frame landing in a session", () => {
    test("sets every value with one notification", () => {
        const session = createUiSession({ root: "t", state: { a: 0, b: "x" }, elements: { t: { type: "Text", props: {}, children: [] } } });
        let notified = 0;
        session.subscribe(() => notified++);
        session.setValues([
            ["/a", 5],
            ["/b", "y"],
        ]);
        expect(session.state).toEqual({ a: 5, b: "y" });
        expect(notified).toBe(1);
        session.setValues([["/a", 5]]);
        expect(notified).toBe(1);
    });
});
