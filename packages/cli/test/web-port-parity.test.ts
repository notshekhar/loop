/**
 * The modules apps/web ports from here, held to the CLI's behaviour.
 *
 * apps/web is a browser bundle and imports nothing from packages/*, so the
 * verb-group vocabulary and the streaming-input parser exist twice on purpose —
 * each file says "KEEP IN SYNC" at the top. A comment does not keep anything in
 * sync: when background shells shipped, the CLI gained a `shell` verb group and
 * the web copy did not, so the same run of `shells` calls read "Checked 2
 * shells" in the terminal and "Called 2 tools" in the app.
 *
 * Both ports are dependency-free, so this compares them by BEHAVIOUR rather
 * than by text — the copies differ in formatting and in type annotations
 * (apps/web compiles under noUncheckedIndexedAccess), and neither difference
 * means anything.
 */
import { describe, expect, test } from "bun:test";

import * as cliVerbGroup from "../src/interactive/ui/verb-group";
import { runTitle as cliRunTitle } from "../src/interactive/ui/blocks/tool-group";
import * as cliStreaming from "../src/interactive/ui/streaming-input";
import * as webVerbGroup from "../../../apps/web/src/components/loop/loopVerbGroup";
import * as webStreaming from "../../../apps/web/src/loop/handlers/streamingInput";
import * as webUiTool from "../../../apps/web/src/loop/uiTool";
import { formatUiSubmission, UI_TOOL_NAME } from "@notshekhar/loop-core";

/** Every builtin, plus the shapes the classifier has to handle by rule. */
const TOOL_NAMES = [
    "read",
    "write",
    "edit",
    "bash",
    "shells",
    "ls",
    "tree",
    "glob",
    "grep",
    "find",
    "sql",
    "websearch",
    "webfetch",
    "memory",
    "task",
    "todo",
    "skill",
    "artifact",
    "ask",
    "ui",
    "plan",
    "enter_plan_mode",
    "exit_plan_mode",
    "code",
    "spawn_threads",
    "wait_for_team",
    "report",
    "send_message",
    "team_board",
    "threads",
    // not ours: an MCP tool (namespaced) and an unknown one
    "sentry__list_errors",
    "some_extension_tool",
];

describe("verb-group parity with the apps/web port", () => {
    test("every tool classifies into the same kind, with the same grammar", () => {
        for (const name of TOOL_NAMES) {
            const cli = cliVerbGroup.kindOf(name);
            const web = webVerbGroup.kindOf(name);
            expect({ name, ...web }).toEqual({ name, ...cli });
        }
    });

    test("the same tools fold, and the same ones are plan surfaces", () => {
        for (const name of TOOL_NAMES) {
            expect({ name, folds: webVerbGroup.foldsEagerly(name) }).toEqual({
                name,
                folds: cliVerbGroup.foldsEagerly(name),
            });
            expect({ name, plan: webVerbGroup.isPlanSurface(name) }).toEqual({
                name,
                plan: cliVerbGroup.isPlanSurface(name),
            });
        }
    });

    test("a run of thoughts and calls gets the same counts", () => {
        const thought: cliVerbGroup.GroupMember = { kind: "thought" };
        const call = (toolName: string, isError = false): cliVerbGroup.GroupMember => ({ kind: "tool", toolName, isError });
        const runs: cliVerbGroup.GroupMember[][] = [
            [call("read")],
            [call("read"), call("read")],
            [thought, call("shells"), call("shells", true)],
            [call("ls"), thought, call("grep"), thought, call("read")],
            [call("sentry__list_errors")],
            [call("some_extension_tool")],
        ];
        for (const members of runs) {
            expect(webVerbGroup.runCountLabel(members)).toEqual(cliVerbGroup.runCountLabel(members));
        }
    });

    test("a run's title reads the same", () => {
        for (const working of [true, false]) {
            for (const elapsed of [undefined, 0, 400, 1_000, 18_400, 59_600, 65_000, 3_725_000]) {
                expect(webVerbGroup.runTitle(working, elapsed)).toBe(cliRunTitle({ working, elapsedMs: elapsed }));
            }
        }
    });
});

describe("streaming-input parity with the apps/web port", () => {
    // Every prefix of a real streaming buffer, which is what the parsers see:
    // the chunk almost always ends mid-string, mid-escape, or mid-\u sequence.
    const buffers = [
        String.raw`{"path":"src/index.ts","content":"line one\nline two"}`,
        String.raw`{"path":"a \"quoted\" path.ts","content":"tab\there"}`,
        String.raw`{"content":"é中","path":"unicode.ts"}`,
        String.raw`{"command":"echo hi","timeout":30}`,
        String.raw`{"edits":[{"oldText":"a","newText":"b"},{"oldText":"c","newText":"d"}]}`,
        String.raw`{"edits":[{"newText":"only new"}]}`,
    ];

    test("parsePartialToolInput agrees on every prefix", () => {
        for (const buffer of buffers) {
            for (let i = 0; i <= buffer.length; i++) {
                const prefix = buffer.slice(0, i);
                expect({ prefix, out: webStreaming.parsePartialToolInput(prefix) }).toEqual({
                    prefix,
                    out: cliStreaming.parsePartialToolInput(prefix),
                });
            }
        }
    });

    test("parsePartialEditInput agrees on every prefix", () => {
        for (const buffer of buffers) {
            for (let i = 0; i <= buffer.length; i++) {
                const prefix = buffer.slice(0, i);
                expect({ prefix, out: webStreaming.parsePartialEditInput(prefix) }).toEqual({
                    prefix,
                    out: cliStreaming.parsePartialEditInput(prefix),
                });
            }
        }
    });
});

describe("ui tool parity with the apps/web port", () => {
    test("the same name, and a submitted UI sends the same message", () => {
        expect(webUiTool.UI_TOOL_NAME).toBe(UI_TOOL_NAME);
        const submissions = [{ state: {} }, { result: { plan: "team" }, state: { name: "a\nb", picks: [1, 2] } }];
        for (const submission of submissions) {
            expect(webUiTool.formatUiSubmission("Sign up", submission)).toBe(formatUiSubmission("Sign up", submission));
        }
    });
});
