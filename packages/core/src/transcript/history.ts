/**
 * A session's saved branch as a transcript (types.ts) — the same rules the
 * terminal replays it with (cli/src/interactive/replay.ts), and the same
 * blocks reduce.ts builds while the turn streams.
 *
 * Kept free of runtime imports, like the rest of transcript/, so a client can
 * run it too; the entry shapes are read structurally.
 */
import type {
    SubagentRun,
    SubagentStep,
    TextPart,
    ToolPart,
    Transcript,
    TranscriptMessage,
    TranscriptPart,
    TranscriptTodo,
} from "./types";
import { isToolPart } from "./types";
import { isCodeRunPayload, type CodeRunPayload } from "./code-run";
import { resultFailure } from "./reduce";
import { btwOf } from "./btw";
import { teamPartOf, type TeamEntryMeta } from "./team";
import { ReplayTimes, runEntryStart, type StoredStepTiming } from "./run-times";

/** The parts of a saved entry this reads (packages/core/src/types.ts Entry). */
interface EntryLike {
    readonly id?: string;
    readonly type: string;
    readonly ts?: number;
    readonly role?: string;
    readonly content?: unknown;
    readonly interrupted?: boolean;
    readonly reasoningMs?: readonly number[];
    /** The step's wall clock, recorded since v0.19.26 (run-times.ts). */
    readonly timing?: StoredStepTiming;
    // compact
    readonly summary?: string;
    readonly cutAt?: number;
    readonly tokensBefore?: number;
    readonly tokensAfter?: number;
    readonly handoff?: string;
    readonly trigger?: string;
    // subagent
    readonly agent?: string;
    readonly prompt?: string;
    readonly result?: string;
    readonly toolCallId?: string;
    readonly activity?: readonly { type: string; text?: string; name?: string; summary?: string }[];
    readonly steps?: number;
    readonly durationMs?: number;
    readonly usage?: { usd?: number };
    /** Older entries carried the cost here rather than in `usage`. */
    readonly usd?: number;
    // custom
    readonly payload?: unknown;
    // a user message the thread team wrote (teams/)
    readonly team?: TeamEntryMeta;
    // a `/btw` question: where it was asked from
    readonly btw?: unknown;
}


interface ContentPart {
    readonly type?: string;
    readonly text?: string;
    readonly toolName?: string;
    readonly toolCallId?: string;
    readonly input?: unknown;
    readonly output?: unknown;
    readonly image?: unknown;
    readonly mediaType?: string;
}

/** A saved tool result's output, as the live `tool-result` carries it. */
function unwrapOutput(output: unknown): { value: unknown; error?: string } {
    if (output && typeof output === "object" && "type" in output) {
        const typed = output as { type: string; value?: unknown };
        if (typed.type === "error-text" || typed.type === "error-json") {
            return { value: typed.value, error: typeof typed.value === "string" ? typed.value : JSON.stringify(typed.value) };
        }
        if (typed.type === "text" || typed.type === "json" || typed.type === "content") {
            const failure = resultFailure(typed.value);
            return failure === undefined ? { value: typed.value } : { value: typed.value, error: failure };
        }
    }
    const failure = resultFailure(output);
    return failure === undefined ? { value: output } : { value: output, error: failure };
}

function userParts(content: unknown): TranscriptPart[] {
    if (typeof content === "string") return content ? [{ type: "text", text: content, state: "done" }] : [];
    if (!Array.isArray(content)) return [];
    const parts: TranscriptPart[] = [];
    for (const part of content as ContentPart[]) {
        if (part.type === "text" && part.text) {
            const last = parts[parts.length - 1];
            if (last?.type === "text") parts[parts.length - 1] = { ...last, text: last.text + part.text };
            else parts.push({ type: "text", text: part.text, state: "done" });
        } else if ((part.type === "image" || part.type === "file") && typeof part.image === "string") {
            parts.push({ type: "file", url: part.image, mediaType: part.mediaType ?? "image/*" });
        }
    }
    return parts;
}

/** A subagent run is saved when it finishes; it ran for its recorded duration before that. */
function subagentClock(entry: EntryLike, savedAt: number): { start: number; end: number } {
    return { start: savedAt - (entry.durationMs ?? 0), end: savedAt };
}

function subagentRun(entry: EntryLike): SubagentRun {
    const steps: SubagentStep[] = [];
    for (const step of entry.activity ?? []) {
        if (step.type === "text" && step.text) steps.push({ type: "text", text: step.text });
        else if (step.type === "reasoning" && step.text) steps.push({ type: "reasoning", text: step.text });
        else if (step.type === "tool") steps.push({ type: "tool", name: step.name ?? "tool", input: step.summary });
    }
    return {
        agent: entry.agent ?? "agent",
        steps,
        ...(entry.steps !== undefined ? { stepCount: entry.steps } : {}),
        ...((entry.usage?.usd ?? entry.usd) !== undefined ? { usd: entry.usage?.usd ?? entry.usd } : {}),
        ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
        finished: true,
    };
}

function isTodos(payload: unknown): payload is { kind: "todos"; items: TranscriptTodo[] } {
    const p = payload as { kind?: unknown; items?: unknown } | null;
    return !!p && typeof p === "object" && p.kind === "todos" && Array.isArray(p.items);
}

function isRecap(payload: unknown): payload is { kind: "recap"; text: string } {
    const p = payload as { kind?: unknown; text?: unknown } | null;
    return !!p && typeof p === "object" && p.kind === "recap" && typeof p.text === "string";
}

/**
 * The branch (root → leaf, as `session.history` returns it) as a transcript.
 * `running` is the host's own word on whether a turn is still going.
 */
export function fromEntries(
    entries: readonly EntryLike[],
    opts: { running?: boolean; todos?: readonly TranscriptTodo[] } = {},
): Transcript {
    const messages: TranscriptMessage[] = [];
    let reply: TranscriptMessage | null = null;
    // The checklist as the branch last wrote it (each write is the whole list).
    let todos: readonly TranscriptTodo[] = [];

    let latestCompact: EntryLike | undefined;
    for (const entry of entries) if (entry.type === "compact") latestCompact = entry;
    const cutAt = latestCompact?.cutAt ?? 0;
    let boundaryDrawn = cutAt === 0;
    let messageIndex = 0;

    // Subagent runs are saved when they finish — before the step's assistant
    // message that holds their `task` call. Held until that message is in.
    // Each with where the reply stood when the run was written, for a run whose
    // call the reply never recorded (older sessions): it goes where it happened.
    const pendingRuns: { entry: EntryLike; at: number }[] = [];
    const attachRuns = () => {
        if (pendingRuns.length === 0) return;
        const target = currentReply(reply?.metadata.createdAt ?? 0);
        for (const { entry: run, at: position } of pendingRuns) {
            const index = run.toolCallId ? findTool(target.parts, run.toolCallId) : -1;
            if (index >= 0) {
                const tool = target.parts[index] as ToolPart;
                target.parts[index] = {
                    ...tool,
                    ...(tool.clock || run.ts === undefined ? {} : { clock: subagentClock(run, run.ts) }),
                    subagent: subagentRun(run),
                    // The run's report is the call's result when no tool entry says otherwise.
                    ...(tool.output === undefined && tool.state !== "output-error" && run.result !== undefined
                        ? { state: "output-available" as const, output: run.result }
                        : {}),
                };
            } else {
                // An older session that never linked the run to its call.
                target.parts.splice(Math.min(position, target.parts.length), 0, {
                    type: "tool-task",
                    toolCallId: run.toolCallId ?? `task-${run.ts ?? 0}`,
                    toolName: "task",
                    state: "output-available",
                    input: { agent: run.agent, ...(run.prompt === undefined ? {} : { prompt: run.prompt }) },
                    output: run.result,
                    subagent: subagentRun(run),
                    ...(run.ts === undefined ? {} : { clock: subagentClock(run, run.ts) }),
                });
            }
        }
        pendingRuns.length = 0;
    };

    /** How far the reply has got (read through a function: closures assign it). */
    const currentLength = (): number => (reply as TranscriptMessage | null)?.parts.length ?? 0;

    const currentReply = (at: number): TranscriptMessage => {
        if (reply) return reply;
        const last = messages[messages.length - 1];
        const id = last?.role === "user" ? `${last.id}:reply` : `reply-${at}`;
        reply = { id, role: "assistant", parts: [], metadata: { createdAt: at } };
        messages.push(reply);
        return reply;
    };

    const drawBoundary = () => {
        if (boundaryDrawn) return;
        boundaryDrawn = true;
        attachRuns();
        if (!latestCompact) return;
        reply = null;
        messages.push({
            id: `${latestCompact.id ?? "compact"}:boundary`,
            role: "system",
            parts: [
                {
                    type: "data-compaction",
                    data: {
                        running: false,
                        ...(latestCompact.trigger === "idle" ? { reason: "idle" } : {}),
                        ...(latestCompact.summary ? { summary: latestCompact.summary } : {}),
                        ...(latestCompact.tokensBefore !== undefined ? { tokensBefore: latestCompact.tokensBefore } : {}),
                        ...(latestCompact.tokensAfter !== undefined ? { tokensAfter: latestCompact.tokensAfter } : {}),
                        ...(latestCompact.handoff ? { handoff: latestCompact.handoff } : {}),
                    },
                },
            ],
            metadata: { createdAt: latestCompact.ts ?? 0 },
        });
    };

    const codeRuns = codeRunsIn(entries);
    // When each thought and call ran, for its run's "Worked for 18s".
    const times = new ReplayTimes();
    let promptAt: number | undefined;
    for (const [position, entry] of entries.entries()) {
        const at = entry.ts ?? 0;
        if (entry.type === "message") {
            if (messageIndex++ >= cutAt) drawBoundary();
            const team = entry.role === "user" ? teamPartOf(entry.team, typeof entry.content === "string" ? entry.content : "") : null;
            if (team?.data.midTurn) {
                // Mail handed over between two steps: part of the reply it
                // interrupted, drawn where it arrived.
                currentReply(at).parts.push(team);
            } else if (entry.role === "user") {
                attachRuns();
                reply = null;
                promptAt = at;
                const btw = btwOf(entry.btw);
                messages.push({
                    id: entry.id ?? `entry-${position}`,
                    role: "user",
                    parts: team ? [team] : userParts(entry.content),
                    metadata: { createdAt: at, ...(btw ? { btw } : {}) },
                });
            } else if (entry.role === "assistant") {
                const target = currentReply(at);
                if (entry.interrupted) target.metadata = { ...target.metadata, interrupted: true };
                const parts = Array.isArray(entry.content)
                    ? (entry.content as ContentPart[])
                    : [{ type: "text", text: String(entry.content ?? "") }];
                const step = times.step(
                    entry,
                    parts.flatMap((part) => (part.type === "tool-call" && part.toolCallId ? [part.toolCallId] : [])),
                );
                for (const part of parts) {
                    if (part.type === "text" && part.text) {
                        const last = target.parts[target.parts.length - 1];
                        const writtenAt = step.textAt();
                        if (last?.type === "text") {
                            target.parts[target.parts.length - 1] = { ...last, text: last.text + part.text, writtenAt } as TextPart;
                        } else {
                            target.parts.push({ type: "text", text: part.text, state: "done", writtenAt });
                        }
                    } else if (part.type === "reasoning" && part.text) {
                        const thought = step.nextThought();
                        target.parts.push({
                            type: "reasoning",
                            text: part.text,
                            state: "done",
                            ...(thought.durationMs !== undefined ? { durationMs: thought.durationMs } : {}),
                            clock: { start: runEntryStart(target.parts, promptAt, thought.at.start), end: thought.at.end },
                        });
                    } else if (part.type === "tool-call" && part.toolCallId) {
                        if (findTool(target.parts, part.toolCallId) >= 0) continue;
                        const toolName = part.toolName ?? "tool";
                        const startedAt = step.toolStart(part.toolCallId);
                        target.parts.push({
                            type: `tool-${toolName}`,
                            toolCallId: part.toolCallId,
                            toolName,
                            state: "input-available",
                            input: part.input ?? {},
                            clock: { start: runEntryStart(target.parts, promptAt, startedAt) },
                        });
                        const run = codeRuns.get(part.toolCallId);
                        if (run) target.parts.push(...codeRunParts(run, startedAt));
                    }
                }
                attachRuns();
            } else if (entry.role === "tool" && Array.isArray(entry.content)) {
                const target = currentReply(at);
                for (const part of entry.content as ContentPart[]) {
                    if (part.type !== "tool-result" || !part.toolCallId) continue;
                    const index = findTool(target.parts, part.toolCallId);
                    if (index < 0) continue;
                    const { value, error } = unwrapOutput(part.output);
                    const tool = { ...(target.parts[index] as ToolPart) };
                    tool.clock = { ...tool.clock, end: times.toolEnd(part.toolCallId, at) };
                    if (error !== undefined) {
                        tool.state = "output-error";
                        tool.errorText = error;
                    } else {
                        tool.state = "output-available";
                        tool.output = value;
                    }
                    target.parts[index] = tool;
                }
            }
            times.noteRow(at);
        } else if (entry.type === "subagent") {
            pendingRuns.push({ entry, at: currentLength() });
        } else if (entry.type === "branch-summary" && entry.summary) {
            attachRuns();
            reply = null;
            messages.push({
                id: entry.id ?? `entry-${position}`,
                role: "system",
                parts: [{ type: "data-branch-summary", data: { summary: entry.summary } }],
                metadata: { createdAt: at },
            });
        } else if (entry.type === "custom" && isTodos(entry.payload)) {
            todos = entry.payload.items;
        } else if (entry.type === "custom" && isRecap(entry.payload)) {
            const text = entry.payload.text.trim();
            if (text) currentReply(at).parts.push({ type: "data-recap", data: { text } });
        }
    }
    drawBoundary();
    attachRuns();

    // Whatever was cut off with no result when its turn ended stays marked as
    // such, as live settling would have marked it — unless the turn is still
    // running, in which case those calls are simply still going.
    if (!opts.running) {
        for (const message of messages) {
            if (message.role !== "assistant") continue;
            for (let i = 0; i < message.parts.length; i++) {
                const part = message.parts[i]!;
                if (isToolPart(part) && (part.state === "input-streaming" || part.state === "input-available")) {
                    message.parts[i] = {
                        ...part,
                        state: "output-error",
                        errorText: "Interrupted",
                    };
                }
            }
        }
    }

    return { messages, running: opts.running === true, todos: [...(opts.todos ?? todos)] };
}

function findTool(parts: readonly TranscriptPart[], toolCallId: string): number {
    for (let i = parts.length - 1; i >= 0; i--) {
        const part = parts[i]!;
        if (isToolPart(part) && part.toolCallId === toolCallId) return i;
    }
    return -1;
}

/**
 * Code Mode runs by the code call they belong to. A run is saved while its
 * script executes — before the step's assistant message — so it is looked up
 * by id, not drawn where it sits.
 */
function codeRunsIn(entries: readonly EntryLike[]): Map<string, CodeRunPayload> {
    const runs = new Map<string, CodeRunPayload>();
    for (const entry of entries) {
        if (entry.type === "custom" && isCodeRunPayload(entry.payload)) runs.set(entry.payload.toolCallId, entry.payload);
    }
    return runs;
}

/** A script's calls as the tool parts they were live, right after its code part. */
/**
 * A script's calls, as rows under its `code` call. Their own times were never
 * stored; they sit at the script's start so they never stretch its run's time.
 */
function codeRunParts(run: CodeRunPayload, at: number): ToolPart[] {
    return run.calls.map((call) => ({
        type: `tool-${call.toolName}` as const,
        toolCallId: call.id,
        toolName: call.toolName,
        input: call.input ?? {},
        clock: { start: at, end: at },
        ...(call.error !== undefined
            ? { state: "output-error" as const, errorText: call.error }
            : { state: "output-available" as const, output: call.output }),
    }));
}
