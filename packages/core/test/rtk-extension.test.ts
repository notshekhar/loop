/**
 * The rtk extension against the real `rtk` binary: a known command is
 * rewritten, an unknown one is left alone, and asking never blocks the
 * process. Skipped where rtk is not installed.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, test } from "bun:test";
import rtk from "../src/extensions/builtin/rtk/index";

const installed = spawnSync("rtk", ["--version"], { stdio: "ignore" }).status === 0;

type OnCall = (input: unknown) => unknown;

/** Activate the extension against a stub API and hand back its bash hook. */
function bashHook(): OnCall {
    let hook: OnCall | undefined;
    const api = {
        extension: { setStatus: () => {}, log: () => {} },
        settings: { getOwn: () => undefined, setOwn: () => {} },
        commands: { register: () => {} },
        tools: { onCall: (_match: string, fn: OnCall) => (hook = fn) },
    };
    rtk.activate(api as never);
    if (!hook) throw new Error("rtk registered no bash hook");
    return hook;
}

describe.skipIf(!installed)("rtk extension", () => {
    test("a command rtk knows is rewritten; one it doesn't is left alone", async () => {
        const hook = bashHook();
        expect(await hook({ command: "git status" })).toEqual({ command: "rtk git status" });
        expect(await hook({ command: "true" })).toBeUndefined();
        expect(await hook({ command: "cat <<EOF\nx\nEOF" })).toBeUndefined();
    });

    test("asking rtk leaves the event loop free", async () => {
        const hook = bashHook();
        let ticks = 0;
        const timer = setInterval(() => ticks++, 0);
        await Promise.all(Array.from({ length: 5 }, () => hook({ command: "git status" })));
        clearInterval(timer);
        // A synchronous spawn per call would starve the timer until every rewrite was done.
        expect(ticks).toBeGreaterThan(0);
    });
});
