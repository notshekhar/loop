import { describe, expect, test } from "bun:test";
import { computeFolds, type RunStep } from "../src/interactive/transcript-folds";

/**
 * The run scan is grok-build's (`state/groups.rs`, `verb_group.rs`), kept to
 * what loop uses, so these read as its rules: steps in, one role per entry out.
 */

const member = (opts: { running?: boolean; failed?: boolean } = {}): RunStep => ({
    kind: "member",
    running: opts.running ?? false,
    failed: opts.failed ?? false,
});
const thought = (opts: { running?: boolean } = {}): RunStep => ({
    kind: "member",
    running: opts.running ?? false,
    failed: false,
    thought: true,
});
const transparent: RunStep = { kind: "transparent" };
const silent: RunStep = { kind: "silent" };
const brk: RunStep = { kind: "break" };

const closed = () => false;
const open = () => true;
const roles = (steps: RunStep[], isOpen = closed): string[] => computeFolds(steps, isOpen).roles.map((r) => r.kind);

describe("runs of tool calls", () => {
    test("a run of members folds behind its first entry", () => {
        expect(computeFolds([member(), member(), member()], closed).spans).toEqual([
            { start: 0, end: 3, members: 3, running: false, failed: 0, open: false },
        ]);
        expect(roles([member(), member(), member()])).toEqual(["header", "hidden", "hidden"]);
    });

    test("one member is enough to fold", () => {
        expect(roles([member()])).toEqual(["header"]);
    });

    test("anything that is not a call or a thought breaks the run", () => {
        // A prompt, a response, a system line.
        expect(roles([member(), brk, member()])).toEqual(["header", "self", "header"]);
    });

    test("a transparent call keeps its rows without splitting the run", () => {
        // Opening one call must never dissolve the group around it.
        const { spans } = computeFolds([member(), transparent, member()], closed);
        expect(spans).toHaveLength(1);
        expect(spans[0]).toMatchObject({ start: 0, end: 3, members: 2 });
        expect(roles([member(), transparent, member()])).toEqual(["header", "self", "hidden"]);
    });

    test("a transparent call after the last member stays outside the run", () => {
        // An action still running at the end of a turn is its own row.
        expect(computeFolds([member(), transparent], closed).spans[0]).toMatchObject({ start: 0, end: 1 });
        expect(roles([member(), transparent])).toEqual(["header", "self"]);
    });

    test("an opened first entry keeps the header above it", () => {
        // Opening the first thought or call of a run must not move the header
        // below it — the run draws its header, then the opened entry.
        const { roles: r } = computeFolds([transparent, member()], closed);
        expect(r.map((x) => x.kind)).toEqual(["header", "hidden"]);
        expect(r[0]).toMatchObject({ kind: "header", showsSelf: true });
    });

    test("opened entries alone are not a run", () => {
        expect(roles([transparent, transparent, brk, member()])).toEqual(["self", "self", "self", "header"]);
    });

    test("running members fold too, and say so", () => {
        expect(computeFolds([member(), member({ running: true })], closed).spans[0]).toMatchObject({
            running: true,
            members: 2,
        });
    });

    test("failures are counted on the header", () => {
        const steps = [member({ failed: true }), member(), member({ failed: true })];
        expect(computeFolds(steps, closed).spans[0]).toMatchObject({ failed: 2 });
    });

    test("an open run keeps its header and shows everything under it", () => {
        expect(roles([member(), transparent, member()], open)).toEqual(["header", "self", "self"]);
    });

    test("openness is asked of exactly the run's range", () => {
        const asked: Array<[number, number]> = [];
        computeFolds([brk, member(), member(), brk, member()], (start, end) => {
            asked.push([start, end]);
            return false;
        });
        expect(asked).toEqual([
            [1, 3],
            [4, 5],
        ]);
    });
});

describe("running steps", () => {
    test("a step still running stays on screen under the header", () => {
        // The run counts it, but it is what is being worked on right now.
        expect(roles([member(), member({ running: true })])).toEqual(["header", "self"]);
        expect(roles([member(), member({ running: true }), member()])).toEqual(["header", "self", "hidden"]);
    });

    test("a run that starts on a running step draws the header and the step", () => {
        expect(computeFolds([member({ running: true })], closed).roles[0]).toMatchObject({
            kind: "header",
            showsSelf: true,
        });
        expect(computeFolds([member()], closed).roles[0]).toMatchObject({ kind: "header", showsSelf: false });
    });
});

describe("thoughts in a run", () => {
    test("thoughts and calls between two answers are one run, in order", () => {
        const steps = [brk, thought(), member(), thought(), member(), brk];
        expect(computeFolds(steps, closed).spans).toEqual([
            { start: 1, end: 5, members: 4, running: false, failed: 0, open: false },
        ]);
        expect(roles(steps)).toEqual(["self", "header", "hidden", "hidden", "hidden", "self"]);
    });

    test("a thought on its own never folds", () => {
        // "Thought for 2s" says more than a group of one thought would.
        expect(computeFolds([brk, thought(), brk], closed).spans).toEqual([]);
        expect(roles([thought(), thought(), brk, member()])).toEqual(["self", "self", "self", "header"]);
    });

    test("a streaming thought is the step being worked on", () => {
        expect(roles([member(), thought({ running: true })])).toEqual(["header", "self"]);
        // Before any call the thought is just itself — no header for one thought.
        expect(roles([thought({ running: true })])).toEqual(["self"]);
    });
});

describe("silent entries (a blank answer before a call)", () => {
    test("a silent entry never holds the header — it could not draw it", () => {
        // The bug this guards: a model that sends "\n" before its first call
        // put the header on that blank answer, which draws nothing, and the
        // whole run vanished.
        const { roles: r, spans } = computeFolds([brk, silent, member(), silent, member(), brk], closed);
        expect(spans[0]).toMatchObject({ start: 2, end: 5, members: 2 });
        expect(r.map((x) => x.kind)).toEqual(["self", "self", "header", "self", "hidden", "self"]);
    });

    test("a silent entry neither splits a run nor joins it", () => {
        expect(computeFolds([member(), silent, member()], closed).spans).toHaveLength(1);
        expect(computeFolds([silent, silent], closed).spans).toEqual([]);
    });
});
