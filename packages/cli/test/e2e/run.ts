#!/usr/bin/env bun
/**
 * End-to-end screen tests for the TUI.
 *
 * The renderer's bugs do not show up in unit tests, because none of them are
 * about what a component renders — they are about where the terminal ends up
 * putting it. A conversation printed twice into the scrollback, a blank band
 * where a menu closed, /new leaving the previous session on screen: every one of
 * those is a correct frame, drawn wrong. The only way to catch them is to run
 * loop in a real pty and look at the screen.
 *
 * Two invariants carry most of the weight:
 *
 *   NOTHING IS EVER PRINTED TWICE. A line that has scrolled off is committed; the
 *   terminal cannot be made to move it, only to print it again. So a duplicate in
 *   the scrollback means the renderer tried to move history and made a copy.
 *
 *   TRANSIENT UI COSTS THE FRAME NOTHING. Opening a menu or a completion list
 *   must not scroll the terminal, because the rows it scrolls off cannot come
 *   back when it closes — which is what leaves a band behind.
 *
 * Run: bun packages/cli/test/e2e/run.ts [name ...]
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session, withSession, type SessionOptions } from "./harness";

const NOIR = '{"theme": "night"}';

const failures: string[] = [];
let checks = 0;

function check(cond: unknown, label: string, detail?: unknown): void {
    checks++;
    if (cond) {
        console.log(`    ok   ${label}`);
        return;
    }
    console.log(`    FAIL ${label}`);
    if (detail !== undefined && detail !== "") {
        const text = typeof detail === "string" ? detail : JSON.stringify(detail, null, 1);
        for (const line of String(text).split("\n")) console.log(`         ${line}`);
    }
    failures.push(label);
}

/** Lines printed more than once across scrollback + screen. */
function duplicates(session: Session, needle = "filler "): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const raw of [...session.historyRows(), ...session.screenRows()]) {
        const line = raw.trim();
        if (!line.includes(needle)) continue;
        counts[line] = (counts[line] ?? 0) + 1;
    }
    return Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 1));
}

function hasDuplicates(session: Session, needle = "filler "): boolean {
    return Object.keys(duplicates(session, needle)).length > 0;
}

/** A conversation taller than the screen, with identifiable lines. */
async function fill(session: Session, n: number, settle = 0.25): Promise<void> {
    for (let i = 0; i < n; i++) await session.send(`filler ${i}\r`, settle);
    await session.pump(0.8);
}

/** Index of a run of `size` blank rows, or -1 — the shape of a shrink gap. */
function blankBand(rows: string[], size = 3): number {
    for (let i = 0; i <= rows.length - size; i++) {
        let all = true;
        for (let j = i; j < i + size; j++) if (rows[j]!.trim()) all = false;
        if (all) return i;
    }
    return -1;
}

/** The filler indices as printed, in the order they appear. */
function fillerOrder(session: Session): number[] {
    const printed = [...session.historyRows(), ...session.screenRows()].filter((r) => r.includes("filler "));
    const order: number[] = [];
    for (const r of printed) {
        const tail = r.split("filler ")[1]!;
        const head = tail.split(/\s+/)[0]!;
        if (/^\d+$/.test(tail.trim())) order.push(Number(head));
    }
    return order;
}

const isSorted = (xs: number[]) => xs.every((x, i) => i === 0 || xs[i - 1]! <= x);

/** The status line under the editor, not the masthead's "shift+tab agents" hint. */
const promptRows = (rows: string[]): number[] =>
    rows.map((r, i) => (r.includes("agent default (shift+tab)") ? i : -1)).filter((i) => i >= 0);

const rowsWith = (rows: string[], needle: string): number[] =>
    rows.map((r, i) => (r.includes(needle) ? i : -1)).filter((i) => i >= 0);

/**
 * A user-scope MCP server that publishes resources and prompts as well as
 * tools. User scope, not project scope, so it connects without the trust
 * prompt standing between the test and the thing being tested.
 */
function mcpSettings(): string {
    const fixture = join(
        import.meta.dir,
        "..",
        "..",
        "..",
        "core",
        "test",
        "fixtures",
        "mock-mcp-features.mjs",
    );
    return JSON.stringify({
        theme: "night",
        mcpServers: { feat: { type: "stdio", command: process.execPath, args: [fixture] } },
    });
}

// ---------------------------------------------------------------- scenarios

/** The first screen: masthead, and a prompt block that is actually drawn. */
async function testBoot(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        const rows = s.screenRows();
        check(
            rows.some((r) => r.includes("Welcome back")),
            "masthead is on screen",
        );
        check(s.committed() === 0, "nothing scrolled off a fresh boot");
        check(
            rows.some((r) => r.trim().startsWith("─")),
            "the prompt block is on screen",
            rows,
        );
    });
}

/**
 * A fresh install has no model and no probe cache, so finding out which
 * providers are usable means running every agent CLI. The first screen must
 * not wait for that: here each CLI hangs for 4s, and the prompt block has to
 * be drawn long before, with the no-model hint arriving once they answer.
 */
async function testFreshInstallDrawsBeforeProbes(): Promise<void> {
    const bin = mkdtempSync(join(tmpdir(), "loop-slow-cli-"));
    const slowCli = join(bin, "slow-cli");
    writeFileSync(slowCli, "#!/bin/sh\nsleep 4\n", { mode: 0o755 });
    const envExtra = Object.fromEntries(
        ["LOOP_CLAUDE_CODE_BIN", "LOOP_CURSOR_AGENT_BIN", "LOOP_CODEX_BIN", "LOOP_ANTIGRAVITY_BIN"].map((name) => [name, slowCli]),
    );
    try {
        await withSession({ settings: NOIR, envExtra }, async (s) => {
            await s.pump(2);
            const early = s.screenRows();
            check(
                early.some((r) => r.trim().startsWith("─")),
                "the prompt block is drawn while the agent CLIs are still running",
                early,
            );
            await s.pump(6);
            const rows = s.screenRows();
            check(
                rows.some((r) => r.includes("No model selected")),
                "the no-model hint arrives once they answer",
                rows,
            );
        });
    } finally {
        rmSync(bin, { recursive: true, force: true });
    }
}

/** The masthead's model row follows a model switched after it is on screen. */
async function testBannerFollowsModel(): Promise<void> {
    const provider = { name: "fake", sdk: "anthropic", baseURL: "http://127.0.0.1:1", apiKey: "k" };
    const auth = {
        active: "custom:fake",
        customProviders: {
            fake: { ...provider, models: [{ id: "first", name: "First" }, { id: "second", name: "Second" }] },
        },
    };
    await withSession({ settings: '{"defaultModel": "custom:fake/first"}' }, async (s) => {
        s.writeHome(".loop/auth.json", JSON.stringify(auth));
        await s.pump(5);
        const modelRow = () => s.screenRows().find((r) => /\bmodel\s+custom:/.test(r)) ?? "";
        check(modelRow().includes("custom:fake/first"), "the masthead shows the starting model", s.screenRows());

        await s.send("/model custom:fake/second\r", 1.5);
        check(modelRow().includes("custom:fake/second"), "the masthead shows the switched model", s.screenRows());
    });
}

/** A conversation past the fold is printed once, in order. */
async function testNoDuplicatesWhileGrowing(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 30);
        check(!hasDuplicates(s), "no line was printed twice while the transcript grew", duplicates(s));
        const order = fillerOrder(s);
        check(isSorted(order), "the transcript is in order", order.slice(0, 40));
    });
}

/** Typing `/` and deleting it must leave the screen exactly as it was. */
async function testCompletionListCostsNothing(): Promise<void> {
    for (const [label, settings] of [["noir", NOIR]] as const) {
        await withSession({ settings }, async (s) => {
            await s.pump(7);
            await fill(s, 20);
            const before = s.screenRows();
            const committedBefore = s.committed();

            await s.send("/", 1.6);
            const openRows = s.screenRows();
            check(
                openRows.some((r) => r.includes("help")),
                `[${label}] the completion list is showing`,
            );
            check(
                s.committed() === committedBefore,
                `[${label}] opening it scrolled nothing off`,
                `${s.committed() - committedBefore} rows committed`,
            );

            await s.send("\x7f", 1.6);
            const after = s.screenRows();
            check(
                JSON.stringify(after) === JSON.stringify(before),
                `[${label}] deleting it put the screen back exactly`,
                after
                    .map((a, i) => (a !== before[i] ? `${i}|${JSON.stringify(a)} != ${JSON.stringify(before[i])}` : ""))
                    .filter(Boolean)
                    .join("\n"),
            );
            check(!hasDuplicates(s), `[${label}] and printed nothing twice`, duplicates(s));
        });
    }
}

/** A menu opening and closing must not move the conversation. */
async function testSelectorCostsNothing(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 20);
        const committedBefore = s.committed();
        const topBefore = s.screenRows();

        await s.send("/settings\r", 3.0);
        const rows = s.screenRows();
        check(
            rows.some((r) => r.includes("theme:")),
            "the settings menu is showing",
        );
        // Running the command appends its own echo to the transcript ("/settings"
        // plus a blank), and on a full screen those two rows legitimately scroll
        // off. The MENU must cost nothing on top of that: inline it was fifteen
        // rows tall, and all fifteen came out of the top of the screen.
        const echoRows = 2;
        const committed = s.committed() - committedBefore;
        check(
            committed <= echoRows,
            "the menu itself scrolled nothing off — only the command's echo",
            `${committed} rows committed, at most ${echoRows} expected`,
        );
        // Scrolling by the echo means row N of the new screen is row N+echo of
        // the old one — the conversation moved by exactly that and no more.
        check(
            JSON.stringify(s.screenRows().slice(0, 6)) === JSON.stringify(topBefore.slice(echoRows, echoRows + 6)),
            "the transcript above the menu moved by exactly that echo",
            `${JSON.stringify(s.screenRows().slice(0, 3))}\n${JSON.stringify(topBefore.slice(echoRows, echoRows + 3))}`,
        );

        await s.send("\x1b", 2.5);
        const after = s.screenRows();
        check(blankBand(after.slice(0, 20)) === -1, "no blank band where the menu was", after.slice(0, 20));
        check(!hasDuplicates(s), "and nothing was printed twice", duplicates(s));
    });
}

/** /new on a long conversation starts clean: banner back, old chat gone. */
async function testNewSession(): Promise<void> {
    for (const [label, settings] of [["noir", NOIR]] as const) {
        await withSession({ settings }, async (s) => {
            await s.pump(7);
            await fill(s, 30);
            await s.send("/new\r", 3.5);
            const rows = s.screenRows();
            check(
                rows.some((r) => r.includes("Welcome back")),
                `[${label}] /new shows the masthead again`,
                rows.slice(0, 12),
            );
            check(
                !rows.some((r) => r.includes("filler ")),
                `[${label}] /new leaves none of the old conversation on screen`,
                rows.filter((r) => r.includes("filler ")).slice(0, 5),
            );
        });
    }
}

/** /clear wipes the screen and starts the session's header again. */
async function testClearScreen(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 30);
        await s.send("/clear\r", 3.0);
        const rows = s.screenRows();
        check(
            rows.some((r) => r.includes("Welcome back")),
            "/clear shows the masthead again",
            rows.slice(0, 12),
        );
        check(
            !rows.some((r) => r.includes("filler ")),
            "/clear leaves no old conversation on screen",
        );
    });
}

/** A local stand-in for a provider, so a screen test can send a real first message. */
function fakeModelServer(port: number, reply: string): { stop(): void } {
    const event = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
    const usage = { input_tokens: 5, output_tokens: 1 };
    const message = { id: "m", type: "message", role: "assistant", model: "fake-1", content: [], usage };
    const body = [
        { type: "message_start", message: { ...message, stop_reason: null } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: reply } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
        { type: "message_stop" },
    ]
        .map(event)
        .join("");
    const server = Bun.serve({
        port,
        hostname: "127.0.0.1",
        fetch: () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
    });
    return { stop: () => server.stop(true) };
}

/**
 * Shells follow the session they belong to. One started before the first
 * message joins the session that message creates; a session with one running
 * is not replaced by /new, and the panel never shows another session's rows.
 */
async function testShellsFollowTheSession(): Promise<void> {
    const port = 47394;
    const server = fakeModelServer(port, "fake-reply");
    const provider = { name: "fake", sdk: "anthropic", baseURL: `http://127.0.0.1:${port}`, apiKey: "k" };
    const auth = {
        active: "custom:fake",
        customProviders: { fake: { ...provider, models: [{ id: "fake-1", name: "Fake" }] } },
    };
    try {
        await withSession({ settings: '{"defaultModel": "custom:fake/fake-1"}' }, async (s) => {
            s.writeHome(".loop/auth.json", JSON.stringify(auth));
            await s.pump(5);
            const onScreen = (text: string) => s.screenRows().some((r) => r.includes(text));

            await s.send("/shells run sleep 7601\r", 1.5);
            await s.send("hello\r", 3);
            check(onScreen("fake-reply"), "the first message was answered", s.screenRows().slice(-12));
            await s.send("/shells\r", 1.5);
            check(onScreen("bash_1"), "/shells still lists the shell started before it", s.screenRows().slice(-12));
            // Bare /shells is a picker; close it before typing the next command.
            await s.send("\x1b", 1);

            await s.send("/new\r", 2.5);
            check(onScreen("keeps running in the background"), "/new keeps a session with a shell running");
            check(!onScreen("sleep 7601"), "the new session's panel has no row of the old one's", s.screenRows());

            await s.send("\x13", 1);
            // Past "+ New session" and this session, to the one with the shell.
            await s.send("\x1b[B", 0.5);
            await s.send("\x1b[B", 0.5);
            await s.send("\r", 2);
            check(onScreen("[~] bash_1"), "going back shows the shell in the panel again", s.screenRows().slice(-12));
            await s.send("/shells kill all\r", 1.5);
        });
    } finally {
        server.stop();
    }
}

/**
 * A stdio MCP server shaped like an `npx` wrapper: it answers the handshake,
 * ignores stdin closing, and runs a worker of its own (`sleep <marker>`).
 */
const STUB_MCP_SERVER = `
const { spawn } = require("child_process");
spawn("sleep", [process.argv[2]], { stdio: "ignore" });
setInterval(() => {}, 1 << 30);
let buf = "";
process.stdin.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\\n")) >= 0; ) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        if (m.id === undefined) continue;
        const result =
            m.method === "initialize"
                ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1" } }
                : m.method === "tools/list"
                  ? { tools: [{ name: "noop", description: "noop", inputSchema: { type: "object" } }] }
                  : {};
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
    }
});
`;

/** A provider that streams half an answer and then never finishes it. */
function hangingModelServer(port: number, partial: string): { stop(): void } {
    const event = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
    const message = { id: "m", type: "message", role: "assistant", model: "fake-1", content: [], usage: { input_tokens: 5, output_tokens: 1 } };
    const head = [
        { type: "message_start", message: { ...message, stop_reason: null } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: partial } },
    ]
        .map(event)
        .join("");
    const server = Bun.serve({
        port,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        fetch: () =>
            new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode(head)) }), {
                headers: { "content-type": "text/event-stream" },
            }),
    });
    return { stop: () => server.stop(true) };
}

/** Pids of processes whose whole command line is `command` — a substring would match the shell running this suite. */
function processesMatching(command: string): number[] {
    const out = Bun.spawnSync(["ps", "-Ao", "pid=,command="]).stdout.toString();
    return out
        .split("\n")
        .map((l) => /^\s*(\d+)\s+(.*)$/.exec(l))
        .filter((m) => m?.[2]?.trim() === command)
        .map((m) => Number(m![1]));
}

/**
 * Quitting with work still running: /exit says what it would stop and asks;
 * confirming stops a background shell, a busy session's turn (saved where it
 * stopped) and an MCP server together with the worker IT started — which
 * used to be handed to pid 1 and run on forever.
 */
async function testQuitStopsEverything(): Promise<void> {
    const port = 47396;
    const marker = "7793";
    const server = hangingModelServer(port, "half-an-answer");
    const scratch = mkdtempSync(join(tmpdir(), "loop-quit-"));
    const stub = join(scratch, "mcp.js");
    writeFileSync(stub, STUB_MCP_SERVER);
    const auth = {
        active: "custom:fake",
        customProviders: {
            fake: { name: "fake", sdk: "anthropic", baseURL: `http://127.0.0.1:${port}`, apiKey: "k", models: [{ id: "fake-1", name: "Fake" }] },
        },
    };
    const settings = { defaultModel: "custom:fake/fake-1", mcpServers: { stub: { command: "node", args: [stub, marker] } } };
    try {
        await withSession({ settings: JSON.stringify(settings) }, async (s) => {
            s.writeHome(".loop/auth.json", JSON.stringify(auth));
            await s.pump(6);
            const onScreen = (text: string) => s.screenRows().some((r) => r.includes(text));
            await s.send("/shells run sleep 7794\r", 1.5);
            await s.send("hello there\r", 3);
            // + New session: the first one keeps its turn running out of sight.
            await s.send("\x13", 1);
            await s.send("\r", 2);
            check(processesMatching(`sleep ${marker}`).length === 1, "the MCP server's worker is running");

            await s.send("/exit\r", 1.5);
            check(
                onScreen("Quit? That stops 1 background shell and 1 running session."),
                "/exit says what quitting would stop",
                s.screenRows().slice(-8),
            );
            await s.send("\r", 4);
            check(onScreen("Stopped 1 running turn"), "quitting reports the turn it stopped", s.screenRows().slice(-8));
            check(processesMatching(`sleep ${marker}`).length === 0, "the MCP server's worker died with loop");
            check(processesMatching("sleep 7794").length === 0, "the background shell died with loop");

            const db = new Database(join(s.home, ".loop", "agent.db"), { readonly: true });
            const saved = db.query("SELECT payload FROM entries WHERE role = 'assistant'").all() as { payload: string }[];
            db.close();
            check(
                saved.some((r) => r.payload.includes("half-an-answer") && r.payload.includes('"interrupted":true')),
                "the busy session saved its half-finished answer as interrupted",
                saved,
            );
        });
    } finally {
        server.stop();
        for (const pid of processesMatching(`sleep ${marker}`)) process.kill(pid, "SIGKILL");
        rmSync(scratch, { recursive: true, force: true });
    }
}

/**
 * A background shell appears in the pinned panel without disturbing the
 * conversation above it — and killing it does not strand a band.
 */
async function testShellsPanel(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 20);
        const committedBefore = s.committed();

        // A burst ending in silence: the panel must show its last line with
        // no more output arriving to carry it there.
        await s.send("/shells run printf '\\033[32mboot\\033[0m\\n'; sleep 0.1; echo ready-340ms; sleep 30\r", 2.0);
        let rows = s.screenRows();
        check(
            rows.some((r) => r.includes("bash_1")),
            "the shell shows up on screen",
            rows.slice(-12),
        );
        check(
            rows.some((r) => /^\[~\] bash_1 .*\s{2}ready-340ms\s+\d+s$/.test(r.trimEnd())),
            "the panel shows the burst's last line",
            rows.slice(-12),
        );
        check(!hasDuplicates(s), "starting one printed nothing twice", duplicates(s));
        const order = fillerOrder(s);
        check(isSorted(order), "the conversation above it is intact and in order", order.slice(0, 40));

        // The panel grew the frame; growth is safe, but the rows it pushed off
        // must be exactly as many as it added, never a duplicated stretch.
        await s.send("/shells\r", 1.5);
        check(
            s.screenRows().some((r) => r.includes("bash_1")),
            "/shells lists it",
        );
        check(!hasDuplicates(s), "listing printed nothing twice", duplicates(s));
        // Bare /shells is a picker; close it before typing the next command.
        await s.send("\x1b", 1);

        await s.send("/shells kill all\r", 2.0);
        rows = s.screenRows();
        check(
            rows.some((r) => r.includes("Stopped 1 shell")),
            "killing it is reported",
            rows.slice(-12),
        );
        check(!hasDuplicates(s), "killing printed nothing twice", duplicates(s));
        check(blankBand(s.screenRows()) === -1, "no blank band was left behind", s.screenRows());
        check(s.committed() >= committedBefore, "history only ever grew");
    });
}

/** esc ends a turn; it must not take a background shell with it. */
async function testShellsSurviveEsc(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await s.send("/shells run sleep 30\r", 2.0);
        await s.send("\x1b", 0.6);
        await s.send("\x1b", 0.6);
        await s.send("/shells\r", 1.5);
        const rows = s.screenRows();
        check(
            rows.some((r) => r.includes("running")),
            "the shell is still running after esc",
            rows.slice(-14),
        );
        await s.send("/shells kill all\r", 1.5);
    });
}

/** A resize re-wraps without losing or duplicating the conversation. */
async function testResize(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 20);
        await s.resize(90, 24);
        await s.pump(2.5);
        const rows = s.screenRows();
        check(rows.length === 24, "the frame follows the new height");
        check(
            rows.some((r) => r.trim()),
            "the screen is not blank after a resize",
            rows,
        );
    });
}

/**
 * The chat is on the alternate screen: nothing is committed while it runs.
 *
 * This is the property the alt screen was adopted for. Committed rows were
 * the source of the duplicated chat, the blank bands and the stranded frames,
 * because a row that has scrolled off can only be reprinted, never moved. On
 * the alternate screen there are no committed rows at all — and the
 * conversation is not lost either, because leaving the screen prints it once,
 * whole, into the terminal.
 */
async function testAltScreenKeepsScrollbackClean(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 40);
        check(s.committed() === 0, "40 messages committed nothing to the terminal's scrollback", s.committed());
        check(
            s.screenRows().some((r) => r.trim().startsWith("─")),
            "the prompt is still drawn after a long conversation",
        );

        await s.send("\x03", 0.4);
        await s.send("\x03", 2.5);
        await s.pump(2.0);
        const left = [...s.historyRows(), ...s.screenRows()];
        check(
            left.some((r) => r.includes("Welcome back")),
            "quitting prints the transcript into the terminal instead of losing it",
        );
    });
}

/**
 * A menu on a SHORT conversation must not cover the editor's status rows.
 *
 * Overlays are anchored to where the frame's content ends, not to the bottom
 * of the terminal. Those are the same row once the conversation fills the
 * screen, and differ by one while it does not — so this only reproduces on a
 * short transcript, which is why the other selector scenario (20 messages,
 * frame already full) cannot see it. The alt-screen move first reported the
 * padded viewport height as the content height and landed every menu one row
 * low, over the "agent … (shift+tab)" line.
 */
async function testMenuAnchorsToTheFrameNotTheScreen(): Promise<void> {
    for (const [label, keys] of [
        ["settings", "/settings\r"],
        ["completion", "/"],
    ] as const) {
        await withSession({ settings: NOIR }, async (s) => {
            await s.pump(7);
            await fill(s, 2); // deliberately short: the frame must not fill the screen
            await s.send(keys, 2.5);
            const rows = s.screenRows();
            check(
                rows.some((r) => r.includes("shift+tab")),
                `[${label}] the menu left the editor's status rows visible`,
                rows.slice(-5),
            );
            check(
                rows.some((r) => r.includes("session") && r.includes("ctx")),
                `[${label}] and the session line below them too`,
                rows.slice(-3),
            );
        });
    }
}

/**
 * With pinning off, the prompt scrolls away with the transcript — and a
 * menu belongs to the prompt, not to the screen.
 *
 * What broke: overlays anchored to `rows - contentHeight`, the document's
 * length, which knows nothing about where the window onto it is. Scrolled
 * back, the prompt was below the screen and `/` or `/settings` painted a
 * menu floating over the transcript with no prompt under it.
 *
 * The contract now: a key brings the prompt back into view (a shell scrolls
 * to the bottom on a keystroke), so a menu always opens ON the prompt; and
 * wheeling away while one is open takes the menu along — it is hidden with
 * the prompt and back when either the wheel or a key returns.
 */
async function testMenuFollowsThePromptWhenScrolled(): Promise<void> {
    const up = "\x1b[<64;20;10M";
    const down = "\x1b[<65;20;10M";
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 30);
        for (let i = 0; i < 3; i++) await s.send(up, 0.12);
        await s.pump(0.6);
        check(promptRows(s.screenRows()).length === 0, "scrolled back, the prompt is off the screen");

        await s.send("/", 1.6);
        let rows = s.screenRows();
        let at = promptRows(rows);
        check(at.length > 0, "typing brought the prompt back", rows.slice(-4));
        const listing = rows
            .map((r, i) => (r.includes("help") && r.includes("Show available commands") ? i : -1))
            .filter((i) => i >= 0);
        check(
            listing.length > 0 && at.length > 0 && listing[0]! < at[0]!,
            "and the completion list opened above it, not floating in the transcript",
            rows.slice(-12),
        );

        for (let i = 0; i < 3; i++) await s.send(up, 0.12);
        await s.pump(0.6);
        rows = s.screenRows();
        check(promptRows(rows).length === 0, "wheeling away takes the prompt off again");
        check(
            !rows.some((r) => r.includes("Show available commands")),
            "and the completion list went with it instead of floating",
            rows.slice(-12),
        );
        for (let i = 0; i < 6; i++) await s.send(down, 0.1);
        await s.pump(0.6);
        rows = s.screenRows();
        check(
            rows.some((r) => r.includes("Show available commands")) && promptRows(rows).length > 0,
            "wheeling back shows both again",
            rows.slice(-12),
        );

        await s.send("\x7f", 1.0);
        for (let i = 0; i < 3; i++) await s.send(up, 0.12);
        await s.pump(0.6);
        await s.send("/settings\r", 2.5);
        rows = s.screenRows();
        at = promptRows(rows);
        const menu = rowsWith(rows, "theme:");
        check(
            menu.length > 0 && at.length > 0 && menu[0]! < at[0]!,
            "/settings opens on the prompt too",
            rows.slice(-8),
        );
    });
}

/**
 * A trackpad keeps sending wheel-up for a few hundred ms after the fingers
 * lift. Scroll back, start typing: the first key jumps to the prompt, and the
 * tail must NOT drag the view up again — that was the prompt and the
 * completion list flickering, and the jump "only working on the second key".
 *
 * The wheel yields to a keyboard jump for a moment (extended while keys keep
 * coming), and is back to normal once the typing stops.
 */
async function testWheelTailYieldsToTyping(): Promise<void> {
    const up = "\x1b[<64;20;10M";
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 30);
        for (let i = 0; i < 4; i++) await s.send(up, 0.03); // the flick
        await s.send("h", 0.05);
        check(promptRows(s.screenRows()).length > 0, "the FIRST key brings the prompt back", s.screenRows().slice(-4));
        // The tail keeps coming while the user types on. (pump() polls at 20 ms,
        // so each "60 ms" here can run a little over; keys are interleaved
        // densely, the way typing actually is, rather than after a long silent
        // tail.)
        for (const ch of "ey") {
            for (let i = 0; i < 2; i++) await s.send(up, 0.06);
            await s.send(ch, 0.05);
        }
        for (let i = 0; i < 2; i++) await s.send(up, 0.06);
        await s.pump(0.3);
        const rows = s.screenRows();
        check(promptRows(rows).length > 0, "the tail did not drag the prompt away again", rows.slice(-4));
        check(
            rows.some((r) => r.trim() === "hey"),
            "and what was typed is on it",
            rows.slice(-6),
        );

        await s.pump(0.6); // the hold has lapsed
        for (let i = 0; i < 3; i++) await s.send(up, 0.12);
        await s.pump(0.5);
        check(promptRows(s.screenRows()).length === 0, "a real scroll afterwards still works");
    });
}

/**
 * The wheel scrolls the conversation, the way the terminal's own
 * scrollback would — and the prompt goes with it, because it is part of
 * the same document, exactly as it is when a shell command's output is
 * scrolled back over.
 *
 * On the alternate screen there is no terminal scrollback, so the wheel has
 * to reach loop or there is no scrolling at all. What broke it: loop's
 * Terminal.start() cleanses stale modes (`?1000l ?1006l`) AFTER the alt
 * screen asks for mouse tracking, switching it straight back off.
 */
async function testWheelScrollsTheDocument(): Promise<void> {
    const up = "\x1b[<64;20;10M";
    const down = "\x1b[<65;20;10M";
    await withSession({ settings: NOIR }, async (s) => {
        await s.pump(7);
        await fill(s, 30);
        const rest = s.screenRows();
        check(
            rest.slice(-5).some((r) => r.includes("shift+tab")),
            "the prompt is drawn at rest",
        );

        for (let i = 0; i < 6; i++) await s.send(up, 0.12);
        await s.pump(0.8);
        const scrolled = s.screenRows();
        check(
            JSON.stringify(rest.slice(0, 6)) !== JSON.stringify(scrolled.slice(0, 6)),
            "the wheel scrolled the conversation",
            scrolled.slice(0, 3),
        );
        check(s.committed() === 0, "scrolling committed nothing to the terminal");
        // A real terminal only SENDS wheel reports to an app that asked for
        // them, and this harness sends them regardless — so the request itself
        // has to be asserted, or the cleanse switching mouse tracking back off
        // after startup goes unnoticed here.
        check(s.mouseTrackingEnabled(), "loop still has mouse tracking on after startup");

        for (let i = 0; i < 12; i++) await s.send(down, 0.1);
        await s.pump(0.8);
        check(
            JSON.stringify(s.screenRows()) === JSON.stringify(rest),
            "scrolling back down returns to the live end",
        );
    });
}

/**
 * `pinnedInput`: the prompt is held on the last rows from the first frame,
 * the wheel scrolls only the transcript above it, and quitting still prints
 * the whole conversation.
 *
 * The last point is the one that bit: the pinned frame is a VStack, and the
 * exit path renders it WITHOUT a viewport, where a `basis: 0` transcript is
 * zero rows — the conversation was gone from the terminal on quit.
 */
async function testPinnedInput(): Promise<void> {
    const up = "\x1b[<64;20;10M";
    const down = "\x1b[<65;20;10M";
    await withSession({ settings: '{"theme": "night", "pinnedInput": true}' }, async (s) => {
        await s.pump(7);
        const boot = s.screenRows();
        check(
            boot.some((r) => r.includes("Welcome back")),
            "masthead is on screen",
        );
        const atBoot = promptRows(boot);
        check(
            atBoot.length > 0 && atBoot[atBoot.length - 1]! >= boot.length - 4,
            "the prompt is on the last rows from the start",
            atBoot,
        );

        await fill(s, 30);
        const rest = s.screenRows();
        for (let i = 0; i < 6; i++) await s.send(up, 0.12);
        await s.pump(0.8);
        const scrolled = s.screenRows();
        check(
            JSON.stringify(rest.slice(0, 6)) !== JSON.stringify(scrolled.slice(0, 6)),
            "the wheel scrolled the transcript",
            scrolled.slice(0, 3),
        );
        check(
            JSON.stringify(promptRows(scrolled)) === JSON.stringify(promptRows(rest)),
            "and the prompt stayed put while it did",
        );
        check(s.committed() === 0, "scrolling committed nothing to the terminal");
        for (let i = 0; i < 12; i++) await s.send(down, 0.1);
        await s.pump(0.8);
        check(
            JSON.stringify(s.screenRows()) === JSON.stringify(rest),
            "scrolling back down returns to the live end",
        );

        await s.send("\x03", 0.4);
        await s.send("\x03", 2.5);
        await s.pump(2.0);
        const left = [...s.historyRows(), ...s.screenRows()];
        check(
            left.some((r) => r.includes("Welcome back")),
            "quitting prints the whole transcript, masthead included",
        );
    });
}

/** Recipes are discovered live; their input prompts can be cancelled cleanly. */
async function testRecipes(): Promise<void> {
    await withSession({ settings: NOIR }, async (s) => {
        s.writeHome(
            ".loop/recipes/endpoint.md",
            "# Endpoint workflow\n\nCreate {{resource}} and run the endpoint tests.\n",
        );
        const path = join(s.home, ".loop", "recipes", "endpoint.md");
        await s.pump(7);
        await s.send("/recipe list\r", 1.5);
        check(
            s.screenRows().some((r) => r.includes("/recipe endpoint")),
            "recipe file is listed",
            s.screenRows(),
        );
        await s.send("/recipe show endpoint\r", 1.5);
        check(
            s.screenRows().some((r) => r.includes("Endpoint workflow")),
            "recipe Markdown is visible",
            s.screenRows(),
        );
        await s.send("/recipe endpoint\r", 1.5);
        check(
            s.screenRows().some((r) => r.includes("resource (blank/Esc cancels)")),
            "missing input opens a prompt",
            s.screenRows(),
        );
        await s.send("\x1b", 1.0);
        check(
            s.screenRows().some((r) => r.includes("Recipe cancelled")),
            "Esc cancels without running",
            s.screenRows(),
        );
        await s.send("/recipe\r", 1.5);
        check(
            s.screenRows().some((r) => r.includes("choose a workflow")),
            "recipe picker opens after cancellation",
            s.screenRows(),
        );
        await s.send("\x1b", 1.0);
        await s.send("/recipe rm endpoint\r", 1.0);
        await s.send("\r", 1.0);
        check(existsSync(path), "delete defaults to keeping the recipe");
    });
}

/**
 * A session whose only model is the local fixture listening on `port`: a
 * custom Anthropic-compatible provider, set as the default model.
 */
function withFixtureSession(
    port: number | undefined,
    body: (s: Session) => Promise<void>,
    opts: SessionOptions = {},
): Promise<void> {
    const settings = JSON.stringify({ theme: "night", defaultModel: "custom:fixture/fixture" });
    return withSession({ settings, envExtra: { LOOP_SKIP_VERSION_CHECK: "1" }, ...opts }, async (s) => {
        s.writeHome(
            ".loop/auth.json",
            JSON.stringify({
                active: "custom:fixture",
                customProviders: {
                    fixture: {
                        name: "fixture",
                        sdk: "anthropic",
                        baseURL: `http://127.0.0.1:${port}/v1`,
                        apiKey: "fixture",
                        auth: { kind: "apikey", apiKey: "fixture" },
                        models: [{ id: "fixture", contextWindow: 100000, maxOutput: 4096 }],
                    },
                },
            }),
        );
        await body(s);
    });
}

/** A local model fixture drives extraction, review and the destination pickers. */
async function testHandoff(): Promise<void> {
    const server = Bun.serve({
        port: 0,
        fetch: async (req) => {
            await req.arrayBuffer();
            return Response.json({
                id: "msg_fixture",
                type: "message",
                role: "assistant",
                model: "fixture",
                content: [
                    {
                        type: "text",
                        text: "## Objective\nFix endpoint validation.\n\n## Next steps\nRun the regression tests.",
                    },
                ],
                stop_reason: "end_turn",
                stop_sequence: null,
                usage: { input_tokens: 20, output_tokens: 15 },
            });
        },
    });
    try {
        await withFixtureSession(server.port, async (s) => {
            s.writeHome(
                "source.jsonl",
                JSON.stringify({
                    type: "message",
                    role: "user",
                    content: "Fix endpoint validation; tests remain to run.",
                    ts: 1,
                }) + "\n",
            );
            const transcript = join(s.home, "source.jsonl");
            await s.pump(7);
            await s.send(`/import ${transcript}\r`, 1.5);
            await s.send("/handoff validation\r", 3.0);
            check(
                s.screenRows().some((r) => r.includes("Review handoff")),
                "generated brief reaches the review menu",
                s.screenRows(),
            );
            await s.send("\r", 1.5);
            check(
                s.screenRows().some((r) => r.includes("Handoff model")),
                "destination model picker opens",
                s.screenRows(),
            );
            await s.send("\r", 1.0);
            check(
                s.screenRows().some((r) => r.includes("Handoff agent")),
                "destination agent picker opens",
                s.screenRows(),
            );
            await s.send("\r", 1.5);
            const rows = s.screenRows();
            check(
                rows.some((r) => r.includes("Handoff opened:")),
                "fresh session opens",
                rows,
            );
            check(
                rows.some((r) => r.includes("Original session:")),
                "source session reference is visible",
                rows,
            );
            check(
                rows.some((r) => r.includes("Ready for your next prompt")),
                "opening waits for the user's next prompt",
                rows,
            );
        });
    } finally {
        await server.stop(true);
    }
}

/**
 * The two surfaces an MCP server's resources and prompts reach the USER
 * through: `@mcp:` in the composer and `/mcp:<server>:<prompt>` in the command
 * list. Both are built from a live server's catalog, so neither can be tested
 * without actually connecting one.
 */
async function testMcpSurfaces(): Promise<void> {
    await withSession({ settings: mcpSettings(), cols: 100, rows: 30 }, async (s) => {
        // Servers connect in the background; the banner is the signal.
        await s.pump(10);

        // A prompt the server published is a real slash command, with the
        // server's own description on it.
        await s.send("/mcp:feat:", 1.5);
        check(
            s.screenRows().some((r) => r.includes("mcp:feat:review")),
            "a server prompt appears as a slash command",
            s.screenRows(),
        );
        check(
            s.screenRows().some((r) => r.includes("Review a diff")),
            "the command carries the server's description",
            s.screenRows(),
        );
        for (let i = 0; i < 10; i++) await s.send("\x7f", 0.05);
        await s.pump(0.5);

        // Resources complete in the composer. A bare `@` is still file-only —
        // that is what the `mcp:` prefix is for.
        await s.send("@mcp:", 1.5);
        const rows = s.screenRows();
        check(
            rows.some((r) => r.includes("feat:notes://standup")),
            "@mcp: completes a server resource",
            rows,
        );
        check(
            rows.some((r) => r.includes("Today's standup notes")),
            "the resource's description is shown",
            rows,
        );
        for (let i = 0; i < 5; i++) await s.send("\x7f", 0.05);
        await s.pump(0.5);

        // Opening either list must not have cost the frame anything.
        check(!hasDuplicates(s, "mcp:feat"), "the completion list printed nothing twice");
    });
}

/** The /mcp panel counts what a server actually contributes, not just tools. */
async function testMcpPanel(): Promise<void> {
    await withSession({ settings: mcpSettings(), cols: 100, rows: 30 }, async (s) => {
        await s.pump(10);
        await s.send("/mcp", 0.6);
        await s.send("\r", 3.0);
        const rows = s.screenRows();
        check(
            rows.some((r) => r.includes("feat")),
            "the server is listed in the panel",
            rows,
        );
        check(
            rows.some((r) => r.includes("resources") && r.includes("prompts")),
            "the row counts resources and prompts, not only tools",
            rows,
        );
        await s.send("\x1b", 1.0);
        check(
            s.screenRows().some((r) => r.includes("agent default (shift+tab)")),
            "esc closed the panel and gave the prompt back",
            s.screenRows(),
        );
    });
}


/** A reply the fixture model streams back, in Anthropic's event stream. */
/** The fixture's reply when it calls a tool: one tool_use block, its input streamed as JSON. */
function streamedToolCall(id: string, name: string, input: unknown): Response {
    const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const message = { id: "msg_tool", type: "message", role: "assistant", model: "fixture", content: [] };
    const body =
        sse("message_start", {
            type: "message_start",
            message: { ...message, stop_reason: null, stop_sequence: null, usage: { input_tokens: 20, output_tokens: 0 } },
        }) +
        sse("content_block_start", {
            type: "content_block_start",
            index: 0,
            content_block: { type: "tool_use", id, name, input: {} },
        }) +
        sse("content_block_delta", {
            type: "content_block_delta",
            index: 0,
            delta: { type: "input_json_delta", partial_json: JSON.stringify(input) },
        }) +
        sse("content_block_stop", { type: "content_block_stop", index: 0 }) +
        sse("message_delta", {
            type: "message_delta",
            delta: { stop_reason: "tool_use", stop_sequence: null },
            usage: { output_tokens: 15 },
        }) +
        sse("message_stop", { type: "message_stop" });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/**
 * A tool call whose input arrives the way most providers send it — hundreds
 * of small deltas over seconds (DeepSeek, measured: 649 deltas over 3.5s) —
 * so a test can watch what is drawn while the input is still arriving.
 */
function trickledToolCall(id: string, name: string, input: unknown, deltas: number, gapMs: number): Response {
    const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const json = JSON.stringify(input);
    const size = Math.ceil(json.length / deltas);
    const encoder = new TextEncoder();
    const body = new ReadableStream({
        async start(controller) {
            const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(sse(event, data)));
            send("message_start", {
                type: "message_start",
                message: { id: "msg_tool", type: "message", role: "assistant", model: "fixture", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 20, output_tokens: 0 } },
            });
            send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name, input: {} } });
            for (let at = 0; at < json.length; at += size) {
                send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: json.slice(at, at + size) } });
                await Bun.sleep(gapMs);
            }
            send("content_block_stop", { type: "content_block_stop", index: 0 });
            send("message_delta", { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 15 } });
            send("message_stop", { type: "message_stop" });
            controller.close();
        },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

function streamedReply(text: string, inputTokens = 20): Response {
    const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const body =
        sse("message_start", {
            type: "message_start",
            message: {
                id: "msg_fixture",
                type: "message",
                role: "assistant",
                model: "fixture",
                content: [],
                stop_reason: null,
                stop_sequence: null,
                usage: { input_tokens: inputTokens, output_tokens: 0 },
            },
        }) +
        sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }) +
        sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }) +
        sse("content_block_stop", { type: "content_block_stop", index: 0 }) +
        sse("message_delta", {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 15 },
        }) +
        sse("message_stop", { type: "message_stop" });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/**
 * A session wired to a local model fixture that answers every request with
 * `respond()`, with one prompt already sent. A turn STREAMS, so a successful
 * fixture has to speak Anthropic's event stream (see streamedReply).
 */
async function withFixtureModel(
    respond: (request: { stream?: boolean }) => Response,
    body: (s: Session) => Promise<void>,
): Promise<void> {
    const server = Bun.serve({
        port: 0,
        fetch: async (req) => respond((await req.json().catch(() => ({}))) as { stream?: boolean }),
    });
    try {
        await withFixtureSession(server.port, async (s) => {
            await s.pump(7);
            await s.send("does validation run before the write?\r", 4.0);
            await body(s);
        });
    } finally {
        server.stop(true);
    }
}

/**
 * Notes belong to the session and work mid-turn: /note adds one while a reply
 * is still streaming, /notes opens over it, and a submitted note queues behind
 * the running turn like typed input, then leaves the list. Delete and remove
 * all take notes off without sending them.
 */
async function testNotes(): Promise<void> {
    const SLOW_MS = 6_000;
    const lastUserText = (body: { messages?: { role: string; content: unknown }[] }): string => {
        const last = [...(body.messages ?? [])].reverse().find((m) => m.role === "user");
        if (!last) return "";
        if (typeof last.content === "string") return last.content;
        return (last.content as { text?: string }[]).map((b) => b.text ?? "").join(" ");
    };
    const server = Bun.serve({
        port: 0,
        idleTimeout: 30,
        fetch: async (req) => {
            const text = lastUserText((await req.json().catch(() => ({}))) as never);
            if (text.includes("slow task")) {
                await Bun.sleep(SLOW_MS);
                return streamedReply("SLOW-DONE.");
            }
            return streamedReply(`GOT ${text.trim()}`);
        },
    });
    try {
        await withFixtureSession(server.port, async (s) => {
            const screen = () => s.screenRows().join("\n");
            await s.pump(7);

            await s.send("slow task first\r", 1.0);
            await s.send("/note ship the parser fix\r", 1.0);
            check(screen().includes("note saved · 1 note"), "/note adds a note mid-turn", s.screenRows());
            await s.send("/note second thought\r", 1.0);

            await s.send("/notes\r", 1.0);
            check(screen().includes("Notes · 2"), "/notes opens mid-turn with both notes", s.screenRows());
            check(screen().includes("ship the parser fix") && screen().includes("second thought"), "both are listed");
            check(!screen().includes("SLOW-DONE"), "and the turn is still running", s.screenRows());

            await s.send("\r", 1.0);
            check(screen().includes("submit") && screen().includes("delete"), "a note offers submit and delete");
            await s.send("\r", 1.0);
            await s.pump(SLOW_MS / 1000 + 3);
            check(screen().includes("SLOW-DONE."), "the running turn finished first", s.screenRows());
            check(screen().includes("GOT ship the parser fix"), "then the submitted note was sent", s.screenRows());

            await s.send("/notes\r", 1.0);
            check(screen().includes("Notes · 1"), "a submitted note leaves the list", s.screenRows());
            check(!screen().includes("GOT second thought"), "and the other was never sent");
            await s.send("\r", 1.0);
            await s.send("\x1b[B", 0.5);
            await s.send("\r", 1.0);
            check(screen().includes("Notes · none yet"), "delete removes a note", s.screenRows());
            await s.send("\x1b", 0.8);

            await s.send("/note one\r", 0.8);
            await s.send("/note two\r", 0.8);
            await s.send("/notes\r", 1.0);
            await s.send("remove all", 0.6);
            await s.send("\r", 1.0);
            check(screen().includes("remove all 2 notes"), "remove all asks first", s.screenRows());
            await s.send("\r", 1.0);
            check(screen().includes("Notes · none yet"), "remove all clears the session's notes", s.screenRows());
            await s.send("\x1b", 0.8);
            check(screen().includes("removed 2 notes"), "and says how many went", s.screenRows());
        });
    } finally {
        server.stop(true);
    }
}

/**
 * `/btw` mid-turn: the question runs in a fresh side thread while the main turn
 * keeps streaming, its answer lands in this chat as a card, and neither model
 * sees the other's conversation. `/btw` alone lists it and opens it.
 */
async function testBtw(): Promise<void> {
    const SLOW_MS = 5_000;
    const QUESTION = "what does this repo do?";
    const sent: string[] = [];
    const allText = (body: { messages?: { content: unknown }[] }): string =>
        JSON.stringify(body.messages ?? []);
    const server = Bun.serve({
        port: 0,
        idleTimeout: 30,
        fetch: async (req) => {
            const text = allText((await req.json().catch(() => ({}))) as never);
            sent.push(text);
            if (text.includes(QUESTION)) return streamedReply("SIDE-ANSWER: it is a parser.");
            if (text.includes("slow task") && !text.includes("SLOW-DONE")) {
                await Bun.sleep(SLOW_MS);
                return streamedReply("SLOW-DONE.");
            }
            return streamedReply("MAIN-AGAIN.");
        },
    });
    try {
        await withFixtureSession(server.port, async (s) => {
            const screen = () => s.screenRows().join("\n");
            await s.pump(7);
            await s.send("slow task first\r", 1.0);
            await s.send(`/btw ${QUESTION}\r`, 3.0);
            check(screen().includes("SIDE-ANSWER: it is a parser."), "the side answer shows mid-turn", s.screenRows());
            check(screen().includes("not part of this conversation"), "marked as outside this chat", s.screenRows());
            check(!screen().includes("SLOW-DONE"), "while the main turn is still running", s.screenRows());

            await s.pump(SLOW_MS / 1000 + 2);
            check(screen().includes("SLOW-DONE."), "the main turn finished where it started", s.screenRows());
            await s.send("and now?\r", 2.5);
            check(screen().includes("MAIN-AGAIN."), "the main chat carries on", s.screenRows());
            const mainRequest = sent[sent.length - 1] ?? "";
            check(!mainRequest.includes(QUESTION), "its model never saw the side question");
            const sideRequest = sent.find((body) => body.includes(QUESTION)) ?? "";
            check(!sideRequest.includes("slow task first"), "and the side thread started fresh, without the main chat");
            check(!mainRequest.includes("SIDE-ANSWER"), "nor the side answer");

            await s.send("/btw\r", 1.2);
            check(screen().includes("Side threads · 1"), "/btw lists the side thread", s.screenRows());
            await s.send("\r", 2.0);
            check(screen().includes("Side question"), "and opens it, tagged", s.screenRows());
            check(screen().includes("SIDE-ANSWER"), "with its answer", s.screenRows());
            await s.send("/btw back\r", 2.0);
            check(screen().includes("MAIN-AGAIN."), "/btw back returns to the chat it was asked from", s.screenRows());

            // A fresh process resuming the side thread draws the same tag.
            const db = new Database(join(s.home, ".loop", "agent.db"), { readonly: true });
            const row = db.query<{ pub_id: string }, []>("SELECT pub_id FROM sessions WHERE name LIKE 'btw:%'").get();
            db.close();
            check(row !== null, "the side thread is saved under its btw name");
            await s.restart(["--session", row!.pub_id]);
            await s.pump(6);
            check(
                screen().includes("Side question from “slow task first”"),
                "a resumed side thread is tagged",
                s.screenRows(),
            );
            await s.send("/btw\r", 1.2);
            check(screen().includes("← Back to “slow task first”"), "its /btw list offers the way back", s.screenRows());
            await s.send("\r", 2.5);
            check(screen().includes("MAIN-AGAIN."), "which opens the chat it was asked from", s.screenRows());
        });
    } finally {
        server.stop(true);
    }
}

/**
 * Two sessions in one loop, one of them mid-turn. The fixture holds any prompt
 * containing "slow" for SLOW_MS before answering, so a turn is provably still
 * running while the other session is used — and must finish where it started.
 */
async function testParallelSessions(): Promise<void> {
    const SLOW_MS = 8_000;
    const lastUserText = (body: { messages?: { role: string; content: unknown }[] }): string => {
        const last = [...(body.messages ?? [])].reverse().find((m) => m.role === "user");
        if (!last) return "";
        if (typeof last.content === "string") return last.content;
        return (last.content as { text?: string }[]).map((b) => b.text ?? "").join(" ");
    };
    const server = Bun.serve({
        port: 0,
        idleTimeout: 30,
        fetch: async (req) => {
            const text = lastUserText((await req.json().catch(() => ({}))) as never);
            if (text.includes("slow task alpha")) {
                await Bun.sleep(SLOW_MS);
                return streamedReply("SLOW-DONE for alpha.");
            }
            if (text.includes("slow task gamma")) {
                await Bun.sleep(SLOW_MS);
                return streamedReply("GAMMA-DONE.");
            }
            return streamedReply("FAST-REPLY for beta.");
        },
    });
    try {
        await withFixtureSession(server.port, async (s) => {
            const screen = () => s.screenRows().join("\n");
            await s.pump(7);

            // Session A starts a slow turn.
            await s.send("slow task alpha\r", 1.5);
            check(screen().includes("slow task alpha"), "A: the prompt is on screen", s.screenRows());

            // Ctrl+S mid-turn opens the switcher, with A listed as working.
            await s.send("\x13", 1.0);
            check(screen().includes("+ New session"), "ctrl+s opens the switcher mid-turn", s.screenRows());
            check(screen().includes("this one keeps running"), "and says the running session is kept", s.screenRows());

            // "+ New session" is the default row: Enter opens B.
            await s.send("\r", 2.0);
            check(!screen().includes("slow task alpha"), "B: A's transcript is off screen", s.screenRows());
            check(screen().includes("1 working"), "B: the status line counts A as working", s.screenRows());

            // B is usable while A is still running.
            await s.send("quick question beta\r", 2.5);
            check(screen().includes("FAST-REPLY for beta."), "B: answers while A is still running", s.screenRows());
            check(!screen().includes("SLOW-DONE"), "A's reply never lands in B", s.screenRows());

            // /resume marks what is live: A working, B here, both above the rest.
            await s.send("/resume\r", 1.5);
            const rows = s.screenRows();
            const aRow = rows.findIndex((r) => r.includes("● ") && r.includes("slow task alpha"));
            const bRow = rows.findIndex((r) => r.includes("○ ") && r.includes("here · ") && r.includes("quick question beta"));
            check(rows.some((r) => r.includes("2 live")), "/resume: the title counts the live sessions", rows);
            check(aRow >= 0, "/resume: the running session wears the working glyph", rows);
            check(bRow >= 0, "/resume: the session on screen is idle and marked here", rows);
            check(aRow >= 0 && bRow >= 0 && aRow < bRow, "/resume: working sorts above idle", rows);
            await s.send("\x1b", 0.8);

            // A finishes out of sight.
            await s.pump(SLOW_MS / 1000);
            check(screen().includes("1 done"), "B: the status line says A finished", s.screenRows());
            await s.send("\x13", 1.0);
            const doneRow = s.screenRows().find((r) => r.includes("slow task alpha")) ?? "";
            check(
                doneRow.includes("✓") && doneRow.includes("done ·") && !doneRow.includes("Generating"),
                "switcher: a finished session says done, not Generating",
                s.screenRows(),
            );
            await s.send("\x1b", 0.8);
            check(!screen().includes("SLOW-DONE"), "and A's reply still is not in B", s.screenRows());

            // Back to A through the switcher (filtering by its title).
            await s.send("\x13", 1.0);
            await s.send("alpha", 0.8);
            await s.send("\r", 2.0);
            check(screen().includes("SLOW-DONE for alpha."), "A: the reply finished in its own transcript", s.screenRows());
            check(!screen().includes("FAST-REPLY"), "A: B's turn is not here", s.screenRows());

            // /new mid-turn moves the turn to the background instead of killing it.
            await s.send("slow task gamma\r", 1.5);
            await s.send("/new\r", 2.0);
            check(
                screen().includes("previous session keeps running"),
                "/new mid-turn keeps the turn running",
                s.screenRows(),
            );
            check(!screen().includes("slow task gamma"), "/new opened a fresh session", s.screenRows());
            await s.pump(SLOW_MS / 1000 + 1);
            check(screen().includes("1 done"), "the backgrounded turn finished", s.screenRows());
            await s.send("\x13", 1.0);
            await s.send("alpha", 0.8);
            await s.send("\r", 2.0);
            check(screen().includes("GAMMA-DONE."), "and its reply is in its own session", s.screenRows());
        }, { rows: 40 });
    } finally {
        server.stop(true);
    }
}

/** A conversation with one prompt and one reply — both selectable. */
function withConversation(body: (s: Session) => Promise<void>): Promise<void> {
    return withFixtureModel(() => streamedReply("Checked it. The validation runs before the write."), body);
}

/**
 * A turn the model fails closes with ONE line saying so — grok's TurnFailed.
 * It used to print `error: …` and then "Turn completed in 0s." under it, and
 * an error raised mid-turn was appended below the turn, so the rest of the
 * turn streamed in above it and the error stuck to the bottom of the screen.
 */
async function testTurnFailed(): Promise<void> {
    const failure = () =>
        Response.json(
            { type: "error", error: { type: "invalid_request_error", message: "fixture says no" } },
            { status: 400 },
        );
    await withFixtureModel(failure, async (s) => {
        const text = s.screenRows().join("\n");
        check(text.includes("Turn failed in"), "the turn closes as failed", s.screenRows());
        check(text.includes("fixture says no"), "and says why", s.screenRows());
        check(!text.includes("Turn completed"), "and never claims it completed", s.screenRows());
        const failed = s.screenRows().findIndex((r) => r.includes("Turn failed in"));
        const asked = s.screenRows().findIndex((r) => r.includes("does validation run before the write?"));
        check(asked >= 0 && failed > asked, "under the prompt it failed on", s.screenRows());
    });
}

/**
 * /context after a compaction shows the context that is left, not the one
 * that was just replaced. It used to keep the last reported size: the status
 * bar and /context both still said 87% after /compact had cut the history
 * down to a summary, until the next reply happened to correct them.
 */
async function testContextAfterCompact(): Promise<void> {
    const respond = (request: { stream?: boolean }) =>
        request.stream
            ? streamedReply("Checked it. The validation runs before the write.", 87_000)
            : Response.json({
                  id: "msg_summary",
                  type: "message",
                  role: "assistant",
                  model: "fixture",
                  content: [{ type: "text", text: "## Goal\nCheck validation order." }],
                  stop_reason: "end_turn",
                  stop_sequence: null,
                  usage: { input_tokens: 400, output_tokens: 30 },
              });
    await withFixtureModel(respond, async (s) => {
        /** The rows of the most recent /context block. */
        const lastReport = () => {
            const rows = s.screenRows();
            const at = rows.findLastIndex((r) => r.includes("Context usage"));
            return at >= 0 ? rows.slice(at) : [];
        };
        await s.send("/context\r", 2.0);
        check(
            lastReport().some((r) => r.includes("87k/100k tokens (87%)")),
            "before: /context shows the reported 87%",
            lastReport(),
        );
        check(
            s.screenRows().some((r) => r.includes("(87.0%)")),
            "before: the status bar shows 87%",
            s.screenRows(),
        );

        await s.send("/compact\r", 3.0);
        await s.send("/context\r", 2.0);
        const after = lastReport();
        check(after.length > 0, "after: /context renders", s.screenRows());
        check(!after.some((r) => r.includes("(87%)")), "after: /context no longer claims 87%", after);
        check(
            !after.some((r) => r.includes("last provider-reported")),
            "after: and does not call its estimate provider-reported",
            after,
        );
        check(!s.screenRows().some((r) => r.includes("(87.0%)")), "after: the status bar drops 87%", s.screenRows());
    });
}

/**
 * Navigation is FOCUS and nothing else.
 *
 * The transcript used to swap itself for a windowed viewport when it took the
 * keyboard: the same conversation re-laid-out around you, rows regrouping, the
 * page jumping — a second mode wearing the first one's clothes. Now the only
 * thing ctrl+e changes is who the arrows belong to, which is what these checks
 * are: the conversation must not move, and leaving must put the frame back
 * exactly as it was.
 */
async function testNavigationIsFocusOnly(): Promise<void> {
    await withConversation(async (s) => {
        const before = s.screenRows();
        const committedBefore = s.committed();
        check(
            before.some((r) => r.includes("validation runs before the write")),
            "the reply is on screen",
            before,
        );

        await s.send("\x05", 1.5); // ctrl+e
        const inNav = s.screenRows();
        check(
            inNav.some((r) => r.includes("▌")),
            "entering navigation marks an entry",
            inNav,
        );
        check(s.committed() === committedBefore, "and commits nothing to the terminal");
        // The conversation itself is untouched — the bar takes a column of the
        // selected entry and the hint replaces the status rows; nothing else
        // may differ, and in particular nothing may move.
        const text = (rows: string[]) => rows.map((r) => r.replace(/▌/g, " ").trimEnd());
        const movedRows = text(before).filter((line, i) => line.trim() && line !== text(inNav)[i]);
        check(movedRows.length <= 2, "and leaves the conversation exactly where it was", movedRows);

        await s.send("\x1b", 1.5); // esc
        const after = s.screenRows();
        check(
            !after.some((r) => r.includes("▌")),
            "leaving takes the mark with it",
            after,
        );
        check(after.join("\n") === before.join("\n"), "and puts the frame back as it was", {
            before: before.slice(-8),
            after: after.slice(-8),
        });
    });
}

/**
 * Inside navigation a click selects the entry under the pointer. Outside it a
 * click is the terminal's business and must not move focus or selection —
 * ctrl+e is the one way in.
 */
async function testClickSelectsAnEntry(): Promise<void> {
    await withConversation(async (s) => {
        const rows = s.screenRows();
        const target = rows.findIndex((r) => r.includes("validation runs before the write"));
        check(target > 0, "there is a reply to click on", rows);
        // SGR press + release on the same cell (one-based): a click, not a drag.
        const y = target + 1;

        await s.send(`\x1b[<0;6;${y}M`, 0.3);
        await s.send(`\x1b[<0;6;${y}m`, 1.2);
        check(
            !s.screenRows().some((r) => r.includes("▌")),
            "a click while typing selects nothing",
            s.screenRows(),
        );

        await s.send("\x05", 1.2); // ctrl+e — now clicks mean something
        await s.send(`\x1b[<0;6;${y}M`, 0.3);
        await s.send(`\x1b[<0;6;${y}m`, 1.2);
        const clicked = s.screenRows();
        check(
            clicked.some((r) => r.includes("▌") && r.includes("validation runs before the write")),
            "the clicked entry is the selected one",
            clicked,
        );

        await s.send("\x1b", 1.2);
        check(
            !s.screenRows().some((r) => r.includes("▌")),
            "and Esc hands the keyboard back",
        );
    });
}

/**
 * /hosts: this loop drives a session on ANOTHER loop. The other one is a real
 * `loop serve` in its own HOME, and it alone has a model — this TUI has none —
 * so a reply on screen can only have come from a turn that ran over there.
 */
async function testHosts(): Promise<void> {
    const TOKEN = "e2e".repeat(16);
    const model = Bun.serve({
        port: 0,
        fetch: async (req) => {
            const body = (await req.json().catch(() => ({}))) as { messages?: { content: unknown }[] };
            const said = JSON.stringify(body.messages ?? []);
            return streamedReply(said.includes("from the phone") ? "PHONE-REPLY from the host." : "REMOTE-REPLY from the host.");
        },
    });
    const remoteHome = mkdtempSync(join(tmpdir(), "loop-remote-home-"));
    const remoteProject = mkdtempSync(join(tmpdir(), "loop-remote-project-"));
    mkdirSync(join(remoteHome, ".loop", "agent"), { recursive: true });
    writeFileSync(join(remoteHome, ".loop", "settings.json"), JSON.stringify({ serve: true }));
    writeFileSync(
        join(remoteHome, ".loop", "auth.json"),
        JSON.stringify({
            serveToken: TOKEN,
            active: "custom:fixture",
            customProviders: {
                fixture: {
                    name: "fixture",
                    sdk: "anthropic",
                    baseURL: `http://127.0.0.1:${model.port}/v1`,
                    apiKey: "fixture",
                    auth: { kind: "apikey", apiKey: "fixture" },
                    models: [{ id: "fixture", contextWindow: 100000, maxOutput: 4096 }],
                },
            },
        }),
    );
    const port = 47000 + Math.floor(Math.random() * 2000);
    const base = `http://127.0.0.1:${port}`;
    const serve = Bun.spawn(["bun", join(import.meta.dir, "..", "..", "src", "cli.ts"), "serve", "--host", "127.0.0.1", "--port", String(port)], {
        cwd: remoteProject,
        env: { ...process.env, HOME: remoteHome, LOOP_SKIP_VERSION_CHECK: "1", LOOP_SOUND: "0" },
        stdout: "ignore",
        stderr: "ignore",
    });
    try {
        let label = "";
        for (let i = 0; i < 100 && !label; i++) {
            label = await fetch(`${base}/.well-known/loop/environment`)
                .then((r) => r.json())
                .then((b: { label: string }) => b.label)
                .catch(() => "");
            if (!label) await Bun.sleep(100);
        }
        check(label !== "", "the other loop is serving", base);

        await withSession({ settings: NOIR, envExtra: { LOOP_SKIP_VERSION_CHECK: "1" } }, async (s) => {
            const screen = () => s.screenRows().join("\n");
            await s.pump(7);

            await s.send(`/hosts add ${base}/?token=${TOKEN}\r`, 2.5);
            check(screen().includes(`paired ${label}`), "/hosts add pairs with the printed link", s.screenRows());

            await s.send("/hosts\r", 3.0);
            check(screen().includes("This machine") && screen().includes("online"), "/hosts lists this machine and the paired one, online", s.screenRows());
            await s.send("\x1b[B", 0.4);
            await s.send("\r", 2.0);
            check(screen().includes(`${label} · 0 sessions`) && screen().includes("+ New session"), "picking it lists its sessions", s.screenRows());
            await s.send("\r", 1.0);
            check(screen().includes(`Model to use on ${label}`), "a host with no sessions asks for a model", s.screenRows());
            await s.send("custom:fixture/fixture\r", 1.0);
            check(screen().includes(`Folder on ${label}`), "then for the folder there", s.screenRows());
            await s.send("\r", 2.5);
            check(screen().includes(`${label} ·`) && screen().includes("loop-remote-project-"), "the session opens headed by its machine and its folder there", s.screenRows());

            await s.send("hello from the tui\r", 5.0);
            check(screen().includes("REMOTE-REPLY from the host."), "a message sent here runs THERE and streams back", s.screenRows());

            await s.send("/model\r", 1.0);
            check(screen().includes("acts on this machine"), "a command for this machine is refused, not misapplied", s.screenRows());

            // Another device sends into the same session: it streams here too.
            const ticket = await fetch(`${base}/api/auth/websocket-ticket`, {
                method: "POST",
                headers: { authorization: `Bearer ${TOKEN}` },
            }).then((r) => r.json() as Promise<{ ticket: string }>);
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?wsTicket=${ticket.ticket}`);
            await new Promise((r) => (ws.onopen = r));
            const rpc = (id: number, method: string, params: unknown) =>
                new Promise<unknown>((resolve) => {
                    const on = (e: MessageEvent) => {
                        const msg = JSON.parse(String(e.data));
                        if (msg.id === id) {
                            ws.removeEventListener("message", on);
                            resolve(msg.result);
                        }
                    };
                    ws.addEventListener("message", on);
                    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
                });
            const rows = (await rpc(1, "session.list", {})) as { id: string }[];
            await rpc(2, "session.send", { sessionId: rows[0]!.id, input: "hello from the phone" });
            await s.pump(5);
            check(screen().includes("from another device"), "a turn started elsewhere is announced", s.screenRows());
            check(screen().includes("PHONE-REPLY from the host."), "and streams into this screen too", s.screenRows());
            ws.close();

            await s.send("\x13", 1.0);
            check(
                s.screenRows().some((r) => r.includes("hello from the tui") && r.includes(`on ${label.slice(0, 12)}`)),
                "ctrl+s lists the remote session with its machine",
                s.screenRows(),
            );
            await s.send("\x1b", 0.6);

            await s.send("/hosts\r", 3.0);
            await s.send("\r", 1.5);
            check(!screen().includes("REMOTE-REPLY"), "/hosts → This machine goes back to a local session", s.screenRows());
        });
    } finally {
        serve.kill();
        await serve.exited;
        model.stop(true);
        rmSync(remoteHome, { recursive: true, force: true });
        rmSync(remoteProject, { recursive: true, force: true });
    }
}

/** /rc: this loop becomes pairable, prints its link and QR, and stops again. */
async function testRemoteControl(): Promise<void> {
    await withSession({ settings: NOIR, envExtra: { LOOP_SKIP_VERSION_CHECK: "1" } }, async (s) => {
        const screen = () => s.screenRows().join("\n");
        await s.pump(7);
        await s.send("/rc --local\r", 1.5);
        check(screen().includes("Turn on remote control"), "/rc asks before exposing the machine", s.screenRows());
        await s.send("\r", 3.0);
        // The link is above the fold by now (the QR is tall), and the alt
        // screen keeps no scrollback: read what loop wrote instead.
        const all = s.raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
        const url = /local\s+(http:\/\/127\.0\.0\.1:\d+)\/\?token=([0-9a-f]+)/.exec(all);
        check(url !== null, "it prints the link", s.screenRows());
        check(all.includes("▀") || all.includes("▄"), "and a QR code for the phone", s.screenRows());
        if (!url) return;
        const env = await fetch(`${url[1]}/.well-known/loop/environment`).then((r) => r.json()).catch(() => null);
        check(env?.environmentId, "another device can pair with it", env);
        const exchange = await fetch(`${url[1]}/oauth/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
                subject_token: url[2]!,
            }),
        });
        check(exchange.status === 200, "with the printed token", exchange.status);
        await s.send("/rc off\r", 1.5);
        check(screen().includes("remote control off"), "/rc off stops it", s.screenRows());
        const after = await fetch(`${url[1]}/.well-known/loop/environment`).then(() => "up", () => "down");
        check(after === "down", "and the port is closed", after);
    });
}

/**
 * /resume over more sessions than one page: it opens on the first page and
 * fetches the rest as the cursor nears the end — infinite scroll, not one
 * read of the whole history.
 */
async function testResumePaging(): Promise<void> {
    await withSession({ settings: NOIR, envExtra: { LOOP_SKIP_VERSION_CHECK: "1" } }, async (s) => {
        // 130 sessions in this project, written by a loop of its own HOME.
        const seed = Bun.spawnSync(
            [
                "bun",
                "-e",
                `const { SessionManager } = await import(${JSON.stringify(join(import.meta.dir, "..", "..", "..", "core", "src", "sessions", "index.ts"))});
                 const m = new SessionManager();
                 for (let i = 0; i < 130; i++) await m.create({ cwd: ${JSON.stringify(realpathSync(s.project))}, provider: "xai", model: "xai/grok-" + i });`,
            ],
            { env: { ...process.env, HOME: s.home } },
        );
        check(seed.exitCode === 0, "130 sessions seeded", seed.stderr.toString());
        const screen = () => s.screenRows().join("\n");
        await s.pump(7);
        await s.send("/resume\r", 2.0);
        check(screen().includes("Resume session · 100+"), "/resume opens on the first page and says there is more", s.screenRows());
        // Up from the top wraps to the last row — the end of the first page.
        await s.send("\x1b[A", 1.5);
        check(/\(\d+\/131\)/.test(screen()), "reaching its end loads the rest (130 sessions + the date row)", s.screenRows());
        await s.send("\x1b", 0.6);
    });
}

/**
 * Code Mode: the model is offered `code` instead of the file tools, its script
 * calls them for real — two at once — and each call is drawn as its own row,
 * live and again when the session is reopened.
 */
async function testCodeMode(): Promise<void> {
    const SCRIPT = [
        "const [notes, listing] = await Promise.all([",
        '    tools.read({ path: "notes.txt" }),',
        '    tools.bash({ command: "ls" }),',
        "]);",
        'await tools.write({ path: "out.txt", content: notes.toUpperCase() });',
        'return { lines: notes.split("\\n").length, sawNotes: listing.includes("notes.txt") };',
    ].join("\n");
    const requests: { tools: string[]; messages: string }[] = [];
    const server = Bun.serve({
        port: 0,
        idleTimeout: 30,
        fetch: async (req) => {
            const body = (await req.json().catch(() => ({}))) as { tools?: { name: string }[]; messages?: unknown };
            const tools = (body.tools ?? []).map((t) => t.name);
            const messages = JSON.stringify(body.messages ?? []);
            // Side calls (the session title) carry no tools and are not the turn.
            if (tools.length === 0) return streamedReply("Tidy notes");
            requests.push({ tools, messages });
            // First the script; once its result is back, the answer.
            return messages.includes("tool_result")
                ? streamedReply("CODE-MODE-DONE.")
                : streamedToolCall("toolu_code_1", "code", { code: SCRIPT });
        },
    });
    const settings = JSON.stringify({ theme: "night", defaultModel: "custom:fixture/fixture", codeMode: true });
    try {
        await withFixtureSession(
            server.port,
            async (s) => {
                writeFileSync(join(s.project, "notes.txt"), "alpha\nbeta\n");
                const screen = () => s.screenRows().join("\n");
                await s.pump(7);
                await s.send("tidy the notes\r", 6.0);
                check(screen().includes("CODE-MODE-DONE."), "the turn finished", s.screenRows());

                const offered = requests[0]?.tools ?? [];
                check(offered.includes("code"), "the model is offered code", offered);
                check(!offered.includes("read") && !offered.includes("bash"), "and not the tools it folds", offered);
                check(
                    existsSync(join(s.project, "out.txt")) && readFileSync(join(s.project, "out.txt"), "utf8") === "ALPHA\nBETA\n",
                    "the script's write really happened",
                );
                const result = requests[1]?.messages ?? "";
                check(result.includes("Script completed (3 tool calls)."), "the model reads the script's result", result.slice(-600));
                check(result.includes("sawNotes") && !result.includes("ALPHA"), "only what the script returned, not each call's output", result.slice(-600));

                const live = screen();
                check(/Ran 1 script/.test(live), "the code call folds as a script", s.screenRows());
                check(/Read 1 file/.test(live) && /Ran 1 command/.test(live), "and its calls as their own rows", s.screenRows());

                const db = new Database(join(s.home, ".loop", "agent.db"), { readonly: true });
                const row = db.query<{ pub_id: string }, []>("SELECT pub_id FROM sessions ORDER BY id DESC LIMIT 1").get();
                db.close();
                await s.restart(["--session", row!.pub_id]);
                await s.pump(6);
                const replayed = screen();
                check(/Ran 1 script/.test(replayed), "reopened, the script row is back", s.screenRows());
                check(
                    /Read 1 file/.test(replayed) && /Ran 1 command/.test(replayed) && /Edited 1 file/.test(replayed),
                    "with every call it made",
                    s.screenRows(),
                );

                // The script is detail: hidden until its row is opened (ctrl+e,
                // select the run, open it, open the code row).
                check(!replayed.includes("await tools.write"), "the script itself stays folded away", s.screenRows());
                await s.send("\x05", 1.2);
                await s.send("\x1b[A", 1.0);
                await s.send("\x1b[C", 1.0);
                check(/◆ read notes\.txt/.test(screen()) && /◆ write out\.txt/.test(screen()), "opening the run lists each call", s.screenRows());
                await s.send("\x1b[C", 1.0);
                check(screen().includes('await tools.write({ path: "out.txt"'), "opening the code row shows the script", s.screenRows());
                check(screen().includes('"sawNotes": true'), "above what it returned", s.screenRows());
            },
            { settings },
        );
    } finally {
        server.stop(true);
    }
}

/**
 * /refresh: a second process (another terminal) adds a turn to the session
 * this loop has open. Nothing shows until /refresh, which redraws the
 * session with it; a second /refresh has nothing left to load.
 */
async function testRefresh(): Promise<void> {
    await withSession({ settings: NOIR, envExtra: { LOOP_SKIP_VERSION_CHECK: "1" } }, async (s) => {
        const sessionsModule = JSON.stringify(join(import.meta.dir, "..", "..", "..", "core", "src", "sessions", "index.ts"));
        // Runs as its own process on the harness HOME — the same agent.db the TUI uses.
        const otherTerminal = (body: string) =>
            Bun.spawnSync(["bun", "-e", `const { SessionManager } = await import(${sessionsModule}); ${body}`], {
                env: { ...process.env, HOME: s.home },
            });
        // Shaped the way loop saves them: a user's words as a string, a reply as text parts.
        const say = (role: string, text: string) => {
            const content = role === "user" ? JSON.stringify(text) : `[{ type: "text", text: "${text}" }]`;
            return `await session.append({ type: "message", role: "${role}", content: ${content}, ts: Date.now() });`;
        };
        const seed = otherTerminal(
            `const session = await new SessionManager().create({ cwd: ${JSON.stringify(realpathSync(s.project))}, provider: "xai", model: "xai/grok-4" });
             ${say("user", "FIRST-QUESTION")} ${say("assistant", "FIRST-ANSWER")}
             console.log(session.id);`,
        );
        check(seed.exitCode === 0, "a session is seeded", seed.stderr.toString());
        const id = seed.stdout.toString().trim();
        const screen = () => s.screenRows().join("\n");

        await s.restart(["--session", id]);
        await s.pump(6);
        check(screen().includes("FIRST-ANSWER"), "loop opens the session", s.screenRows());

        const added = otherTerminal(
            `const session = await new SessionManager().open(${JSON.stringify(id)});
             ${say("user", "OTHER-TERMINAL-QUESTION")} ${say("assistant", "OTHER-TERMINAL-ANSWER")}`,
        );
        check(added.exitCode === 0, "another process adds a turn", added.stderr.toString());
        await s.pump(1);
        check(!screen().includes("OTHER-TERMINAL-ANSWER"), "which this loop can't see yet", s.screenRows());

        await s.send("/refresh\r", 2.0);
        check(screen().includes("OTHER-TERMINAL-ANSWER"), "/refresh draws the other terminal's turn", s.screenRows());
        check(screen().includes("· 2 new"), "and says how much it loaded", s.screenRows());
        check(screen().includes("FIRST-ANSWER"), "with the earlier turn still above it", s.screenRows());

        await s.send("/refresh\r", 1.2);
        check(screen().includes("already up to date"), "a second /refresh has nothing to load", s.screenRows());
    });
}

/**
 * /rc shares the TUI's sessions: a client attached to a session the TUI has
 * open sees the TUI's turns stream live, and a message the client sends runs
 * IN the TUI — on its screen — rather than as a second copy beside it.
 */
async function testRcLiveSessions(): Promise<void> {
    const lastUserText = (body: { messages?: { role: string; content: unknown }[] }): string => {
        const last = [...(body.messages ?? [])].reverse().find((m) => m.role === "user");
        if (!last) return "";
        if (typeof last.content === "string") return last.content;
        return (last.content as { text?: string }[]).map((b) => b.text ?? "").join(" ");
    };
    const server = Bun.serve({
        port: 0,
        fetch: async (req) => {
            const said = lastUserText((await req.json().catch(() => ({}))) as never);
            if (said.includes("from the phone")) return streamedReply("PHONE-REPLY rendered in the tui.");
            if (said.includes("second")) return streamedReply("TUI-SECOND-REPLY streamed to the phone.");
            return streamedReply("FIRST-REPLY.");
        },
    });
    try {
        await withFixtureSession(server.port, async (s) => {
            const screen = () => s.screenRows().join("\n");
            await s.pump(7);
            await s.send("first message\r", 4.0);
            check(screen().includes("FIRST-REPLY."), "the TUI runs its own turn", s.screenRows());

            await s.send("/rc --local\r", 1.5);
            await s.send("\r", 3.0);
            const raw = s.raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
            const link = /local\s+http:\/\/127\.0\.0\.1:(\d+)\/\?token=([0-9a-f]+)/.exec(raw);
            check(link !== null, "/rc is on", s.screenRows());
            if (!link) return;
            const [, port, token] = link;

            // A client (the phone, the desktop) on the TUI's host.
            const ticket = await fetch(`http://127.0.0.1:${port}/api/auth/websocket-ticket`, {
                method: "POST",
                headers: { authorization: `Bearer ${token}` },
            }).then((r) => r.json() as Promise<{ ticket: string }>);
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?wsTicket=${ticket.ticket}`);
            await new Promise((r) => (ws.onopen = r));
            const frames: Array<{ id?: number; method?: string; params?: any; result?: any }> = [];
            ws.onmessage = (e) => frames.push(JSON.parse(String(e.data)));
            let nextId = 1;
            const call = async (method: string, params: unknown) => {
                const id = nextId++;
                ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
                for (let i = 0; i < 100; i++) {
                    const hit = frames.find((f) => f.id === id);
                    if (hit) return hit.result;
                    await Bun.sleep(30);
                }
                return undefined;
            };
            const rows = (await call("session.list", { limit: 5 })) as { id: string; firstUserMessage?: string }[];
            const mine = rows?.find((r) => r.firstUserMessage?.includes("first message"));
            check(mine !== undefined, "the client lists the TUI's session", rows);
            if (!mine) return;
            await call("session.attach", { sessionId: mine.id, afterSeq: 0 });

            // Typed in the TUI → streamed to the client.
            frames.length = 0;
            await s.send("second message\r", 4.0);
            const events = frames.filter((f) => f.method === "session.event").map((f) => f.params);
            const streamed = events
                .filter((e) => e.part.type === "text-delta")
                .map((e) => e.part.data)
                .join("");
            check(streamed.includes("TUI-SECOND-REPLY"), "a turn typed in the TUI streams to the client", events.map((e) => e.part.type));
            const running = events.filter((e) => e.part.type === "session-running").map((e) => e.part.data.running);
            check(running.join(",") === "true,false", "with its start and its end", running);
            check(
                frames.some((f) => f.method === "session.status" && f.params.sessionId === mine.id),
                "and every client hears the status change",
                frames.map((f) => f.method),
            );

            // Sent by the client → runs in the TUI, on its screen.
            await call("session.send", { sessionId: mine.id, input: "hello from the phone" });
            await s.pump(4);
            check(screen().includes("hello from the phone"), "a client's message appears in the TUI", s.screenRows());
            check(screen().includes("PHONE-REPLY rendered in the tui."), "and its reply streams there", s.screenRows());
            const replayed = frames
                .filter((f) => f.method === "session.event" && f.params.part.type === "text-delta")
                .map((f) => f.params.part.data)
                .join("");
            check(replayed.includes("PHONE-REPLY"), "and back to the client that sent it", replayed.slice(-120));
            ws.close();
        });
    } finally {
        server.stop(true);
    }
}

/** Settings that turn the ui tool on for a fixture session. */
const UI_SETTINGS = JSON.stringify({ theme: "night", defaultModel: "custom:fixture/fixture", ui: true });

/**
 * A fixture model that answers the first turn with one `ui` call and, once the
 * tool result is back, with "UI-DONE." — recording every turn request so a
 * test can read what the model was sent.
 */
function uiFixtureModel(title: string, spec: unknown) {
    const requests: { tools: string[]; messages: string }[] = [];
    const server = Bun.serve({
        port: 0,
        idleTimeout: 30,
        fetch: async (req) => {
            const body = (await req.json().catch(() => ({}))) as { tools?: { name: string }[]; messages?: unknown };
            const tools = (body.tools ?? []).map((t) => t.name);
            const messages = JSON.stringify(body.messages ?? []);
            if (tools.length === 0) return streamedReply(title);
            requests.push({ tools, messages });
            return messages.includes("tool_result") ? streamedReply("UI-DONE.") : streamedToolCall("toolu_ui_1", "ui", { title, spec });
        },
    });
    return { server, requests };
}

/**
 * The model behind the threads scenario: the lead starts a helper thread and
 * ends its turn; the helper answers a moment later in the background; the
 * lead is woken by the update and reads the answer.
 */
function threadsFixtureModel() {
    const offered: string[][] = [];
    const server = Bun.serve({
        port: 0,
        idleTimeout: 30,
        fetch: async (req) => {
            const body = (await req.json().catch(() => ({}))) as { tools?: { name: string }[]; messages?: unknown[] };
            const tools = (body.tools ?? []).map((t) => t.name);
            if (tools.length === 0) return streamedReply("Helper");
            offered.push(tools);
            const messages = JSON.stringify(body.messages ?? []);
            if (JSON.stringify(body.messages?.[0] ?? "").includes("<thread-message")) {
                // Slower than the lead, so the lead is idle when the answer lands.
                await Bun.sleep(1500);
                return streamedReply("HELPER-ANSWER-42");
            }
            if (messages.includes("HELPER-ANSWER-42")) return streamedReply("LEAD-READ-IT.");
            const update = /Thread update: Thread .{0,40}?\(id (\w+)\)/.exec(messages);
            if (update) return streamedToolCall("toolu_read", "threads", { action: "read", id: update[1] });
            if (messages.includes("Started thread")) return streamedReply("LEAD-STARTED.");
            return streamedToolCall("toolu_start", "threads", { action: "start", title: "Checker", message: "is it green?" });
        },
    });
    return { server, offered };
}

/**
 * The threads tool, no team: the lead starts a helper and its turn ends; the
 * helper answers in the background; the lead is woken by a "Thread update"
 * card (never a raw reminder in a user box) and reads the answer.
 */
async function testThreads(): Promise<void> {
    const { server, offered } = threadsFixtureModel();
    try {
        await withFixtureSession(server.port, async (s) => {
            const screen = () => s.screenRows().join("\n");
            await s.pump(7);
            await s.send("ask a helper thread\r", 8.0);
            check((offered[0] ?? []).includes("threads"), "the model is offered threads", offered[0]);
            check(screen().includes("LEAD-STARTED."), "the lead's own turn ended without waiting", s.screenRows());
            check(screen().includes("Thread update"), "the lead was woken by a thread update card", s.screenRows());
            check(screen().includes("LEAD-READ-IT."), "the woken lead read the helper's answer", s.screenRows());
            check(!screen().includes("<system-reminder>"), "no raw reminder is drawn", s.screenRows());
        });
    } finally {
        server.stop(true);
    }
}

/**
 * The ui tool: the model draws a form, the call returns at once and the turn
 * ends — nothing waits on the UI. The user then works it with the MOUSE (click
 * the field and type, click a list row, click the button) while the prompt
 * keeps the keyboard, and the button sends what they entered to the model as
 * a new message.
 */
async function testUiTool(): Promise<void> {
    const spec = {
        root: "form",
        state: { form: { name: "", plan: "pro" } },
        elements: {
            form: { type: "Stack", props: { border: "rounded", title: "New project" }, children: ["name", "plan", "create"] },
            name: { type: "Input", props: { label: "Name", placeholder: "my-app", value: { $bindState: "/form/name" } }, children: [] },
            plan: {
                type: "Listbox",
                props: {
                    label: "Plan",
                    items: [
                        { value: "free", label: "Free" },
                        { value: "pro", label: "Pro" },
                        { value: "team", label: "Team" },
                    ],
                    value: { $bindState: "/form/plan" },
                },
                children: [],
            },
            create: {
                type: "Button",
                props: { label: "Create" },
                on: { press: { action: "exit", params: { result: { $state: "/form" } } } },
                children: [],
            },
        },
    };
    const { server, requests } = uiFixtureModel("New project", spec);
    try {
        await withFixtureSession(
            server.port,
            async (s) => {
                const screen = () => s.screenRows().join("\n");
                /** Click the first cell showing `text`, as a terminal reports a mouse click (SGR, 1-based). */
                const click = async (text: string) => {
                    const rows = s.screenRows();
                    const y = rows.findIndex((r) => r.includes(text));
                    check(y >= 0, `"${text}" is on screen to click`, rows);
                    const x = rows[y]!.indexOf(text) + 1;
                    await s.send(`\x1b[<0;${x + 1};${y + 1}M`, 0.1);
                    await s.send(`\x1b[<0;${x + 1};${y + 1}m`, 0.6);
                };
                await s.pump(7);
                await s.send("set up a project\r", 5.0);
                check((requests[0]?.tools ?? []).includes("ui"), "the model is offered ui", requests[0]?.tools);
                check(screen().includes("UI-DONE."), "the call returned and the turn ended without waiting", s.screenRows());
                check(/Shown in the chat/.test(requests[1]?.messages ?? ""), "the model was told the UI stays in the chat", requests[1]?.messages.slice(-400));
                check(/╭─ New project/.test(screen()) && screen().includes("[ Create ]"), "the form is in the transcript", s.screenRows());
                check(!screen().includes("◆ ui") && !s.screenRows().some((r) => r.startsWith("▎") && r.includes("New project")), "drawn on its own: no tool header, no rail", s.screenRows());

                // Hovering a clickable widget asks for the hand pointer (OSC 22); leaving it, the arrow.
                const hover = async (text: string) => {
                    const rows = s.screenRows();
                    const y = rows.findIndex((r) => r.includes(text));
                    await s.send(`\x1b[<35;${rows[y]!.indexOf(text) + 2};${y + 1}M`, 0.4);
                };
                const pointerAsks = () => [...s.raw.matchAll(/\x1b\]22;(\w+)\x1b\\/g)].map((m) => m[1]);
                await hover("[ Create ]");
                check(pointerAsks().at(-1) === "pointer", "hovering a button turns the pointer into a hand", pointerAsks());
                await hover("set up a project");
                check(pointerAsks().at(-1) === "default", "and moving off it turns it back", pointerAsks());

                await click("my-app");
                await s.send("demo", 0.6);
                await s.send("\r", 0.6);
                check(screen().includes("› demo"), "clicking the field and typing fills it", s.screenRows());
                check(requests.length === 2, "and Enter in the field sent nothing to the model", requests.length);

                await click("Team");
                check(screen().includes("● Team"), "clicking a row picks it", s.screenRows());

                await click("[ Create ]");
                await s.pump(4);
                const sent = requests[2]?.messages ?? "";
                check(sent.includes("[ui: New project] submitted"), "the button sends the form to the model as a message", sent.slice(-500));
                check(sent.includes('\\"name\\":\\"demo\\"') && sent.includes('\\"plan\\":\\"team\\"'), "with the values typed and picked", sent.slice(-500));
                check(screen().includes("● Team"), "and the UI is still there, as the user left it", s.screenRows());

                // The prompt never lost the keyboard, and clicks still navigate.
                await s.send("\x05", 1.0);
                await click("UI-DONE.");
                check(s.screenRows().some((r) => r.includes("▌") && r.includes("UI-DONE.")), "after all that, ctrl+e and a click still select an entry", s.screenRows());
            },
            { settings: UI_SETTINGS },
        );
    } finally {
        server.stop(true);
    }
}

/**
 * A `ui` call draws while its input streams: with the input trickling in over
 * seconds, the screen must show part of the UI, then more of it, before the
 * call lands — not nothing, then everything.
 */
async function testUiStreaming(): Promise<void> {
    const ROWS = 20;
    const ids = Array.from({ length: ROWS }, (_, i) => `r${i}`);
    const spec = {
        root: "list",
        elements: {
            list: { type: "Stack", props: {}, children: ids },
            ...Object.fromEntries(ids.map((id, i) => [id, { type: "Text", props: { content: `Metric row ${String(i + 1).padStart(2, "0")}` }, children: [] }])),
        },
    };
    const server = Bun.serve({
        port: 0,
        idleTimeout: 30,
        fetch: async (req) => {
            const body = (await req.json().catch(() => ({}))) as { tools?: unknown[]; messages?: unknown };
            const messages = JSON.stringify(body.messages ?? []);
            if (!body.tools?.length) return streamedReply("Rows");
            return messages.includes("tool_result") ? streamedReply("UI-DONE.") : trickledToolCall("toolu_ui_s", "ui", { title: "Rows", spec }, 300, 12);
        },
    });
    try {
        await withFixtureSession(
            server.port,
            async (s) => {
                await s.pump(7);
                await s.send("show rows\r", 0.3);
                const counts: number[] = [];
                for (let i = 0; i < 40 && !s.screenRows().join("\n").includes("UI-DONE."); i++) {
                    counts.push(s.screenRows().filter((r) => /Metric row \d\d/.test(r)).length);
                    await s.pump(0.15);
                }
                const partial = new Set(counts.filter((n) => n > 0 && n < ROWS));
                check(partial.size >= 3, "rows appear a few at a time while the input streams", counts);
                await s.pump(2);
                check(s.screenRows().filter((r) => /Metric row \d\d/.test(r)).length === ROWS, "and every row is there once the call lands", s.screenRows());
            },
            { settings: UI_SETTINGS, rows: 40 },
        );
    } finally {
        server.stop(true);
    }
}

const SCENARIOS: Record<string, () => Promise<void>> = {
    "ui-streaming": testUiStreaming,
    "rc-live": testRcLiveSessions,
    "resume-paging": testResumePaging,
    rc: testRemoteControl,
    hosts: testHosts,
    "context-after-compact": testContextAfterCompact,
    handoff: testHandoff,
    recipes: testRecipes,
    boot: testBoot,
    "fresh-install": testFreshInstallDrawsBeforeProbes,
    growth: testNoDuplicatesWhileGrowing,
    completion: testCompletionListCostsNothing,
    selector: testSelectorCostsNothing,
    "menu-anchor": testMenuAnchorsToTheFrameNotTheScreen,
    "menu-scrolled": testMenuFollowsThePromptWhenScrolled,
    "wheel-tail": testWheelTailYieldsToTyping,
    wheel: testWheelScrollsTheDocument,
    pinned: testPinnedInput,
    new: testNewSession,
    "banner-model": testBannerFollowsModel,
    notes: testNotes,
    btw: testBtw,
    clear: testClearScreen,
    resize: testResize,
    "alt-screen": testAltScreenKeepsScrollbackClean,
    shells: testShellsPanel,
    "shells-esc": testShellsSurviveEsc,
    "shells-sessions": testShellsFollowTheSession,
    quit: testQuitStopsEverything,
    "mcp-surfaces": testMcpSurfaces,
    "mcp-panel": testMcpPanel,
    nav: testNavigationIsFocusOnly,
    "turn-failed": testTurnFailed,
    sessions: testParallelSessions,
    click: testClickSelectsAnEntry,
    refresh: testRefresh,
    "code-mode": testCodeMode,
    "ui-tool": testUiTool,
    threads: testThreads,
};

async function main(): Promise<number> {
    const wanted = Bun.argv.slice(2).length ? Bun.argv.slice(2) : Object.keys(SCENARIOS);
    for (const name of wanted) {
        const fn = SCENARIOS[name];
        if (!fn) {
            console.log(`unknown scenario: ${name} (have: ${Object.keys(SCENARIOS).join(", ")})`);
            return 2;
        }
        console.log(`\n== ${name} ==`);
        await fn();
    }
    console.log(`\n${checks - failures.length}/${checks} checks passed`);
    if (failures.length) {
        console.log("failed:");
        for (const f of failures) console.log(`  - ${f}`);
        return 1;
    }
    return 0;
}

process.exit(await main());
