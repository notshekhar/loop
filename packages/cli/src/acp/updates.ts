/**
 * One session's event stream, told to an ACP client as `session/update`s.
 *
 * The parts are the same stream the desktop app draws (`session.event`); this
 * maps them onto ACP's vocabulary: message and thought chunks, tool calls that
 * move pending → in_progress → completed/failed, the todo list as a plan,
 * compaction, and token usage with the session's running cost.
 */
import { randomUUID } from "node:crypto";
import type { ContentBlock, SessionUpdate, ToolCall, Usage } from "@agentclientprotocol/sdk/unstable";
import { contextTokensFromUsage, type TodoItem, type UsageBlock } from "@notshekhar/loop-core";
import { describeToolCall, finishedContent, outputText, textContent, toolKind } from "./tool-view";

/** One event of a session's stream, as loop's RPC host broadcasts it. */
export interface StreamPart {
    type: string;
    data: unknown;
}

export type SendUpdate = (update: SessionUpdate) => void;

/** A tool call the stream has announced, kept so later parts update it rather than start it. */
export interface KnownToolCall {
    readonly toolCallId: string;
    /** Empty while only a permission prompt has named the call. */
    toolName: string;
    input: unknown;
    done: boolean;
}

export interface SessionStreamOptions {
    cwd: string;
    /** The model's context window, for the client's usage meter; 0 = unknown. */
    contextWindow: () => number;
    /** What the session has cost so far in USD — ACP reports it cumulative. */
    sessionUsd: () => Promise<number>;
}

const PLAN_STATUS: Record<TodoItem["status"], "pending" | "in_progress" | "completed" | null> = {
    pending: "pending",
    in_progress: "in_progress",
    completed: "completed",
    cancelled: null,
};

/** loop's todo list as an ACP plan. ACP has no "cancelled", so those are left out. */
export function planUpdate(items: readonly TodoItem[]): SessionUpdate {
    const entries = items.flatMap((item) => {
        const status = PLAN_STATUS[item.status];
        return status ? [{ content: item.content, priority: "medium" as const, status }] : [];
    });
    return { sessionUpdate: "plan", entries };
}

/** A turn's token totals in ACP's shape. */
export function acpUsage(usage: UsageBlock | undefined): Usage | undefined {
    if (!usage) return undefined;
    const input = usage.inputTokens ?? 0;
    const output = usage.outputTokens ?? 0;
    const cachedRead = usage.inputTokenDetails?.cacheReadTokens ?? usage.cachedInputTokens;
    const cachedWrite = usage.inputTokenDetails?.cacheWriteTokens;
    const thought = usage.outputTokenDetails?.reasoningTokens ?? usage.reasoningTokens;
    return {
        inputTokens: input,
        outputTokens: output,
        totalTokens: usage.totalTokens ?? input + output,
        ...(cachedRead !== undefined ? { cachedReadTokens: cachedRead } : {}),
        ...(cachedWrite !== undefined ? { cachedWriteTokens: cachedWrite } : {}),
        ...(thought !== undefined ? { thoughtTokens: thought } : {}),
    };
}

function text(t: string): ContentBlock {
    return { type: "text", text: t };
}

/** The message of whatever a turn or tool threw, Error or not. */
export function errorText(error: unknown): string {
    if (error instanceof Error) return error.message;
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === "string" ? message : String(error);
}

export class SessionStream {
    private readonly calls = new Map<string, KnownToolCall>();
    /** ACP groups chunks into messages by id; a new one starts at each user message. */
    private messageId = randomUUID();
    private compactionId: string | undefined;
    private turnError: unknown;
    private turnUsage: UsageBlock | undefined;

    constructor(
        private readonly send: SendUpdate,
        private readonly options: SessionStreamOptions,
    ) {}

    /** The first error of the running turn; turns wind down normally after one. */
    get error(): unknown {
        return this.turnError;
    }

    /** The running turn's token totals, from its `finish`. */
    get usage(): UsageBlock | undefined {
        return this.turnUsage;
    }

    /** A new turn starts: forget the last one's outcome. */
    beginTurn(): void {
        this.turnError = undefined;
        this.turnUsage = undefined;
        this.messageId = randomUUID();
    }

    /**
     * Start a call a permission prompt names before the model's own parts
     * have: loop asks from inside the tool, which runs before the stream
     * carries the call. Its later parts then update this call.
     */
    announceCall(toolCallId: string, toolName: string, view: Omit<ToolCall, "toolCallId" | "status">): void {
        if (this.calls.has(toolCallId)) return;
        this.calls.set(toolCallId, { toolCallId, toolName, input: undefined, done: false });
        this.send({ sessionUpdate: "tool_call", toolCallId, ...view, status: "pending" });
    }

    apply(part: StreamPart): void {
        const data = part.data as Record<string, unknown> | string | undefined;
        switch (part.type) {
            case "user-message":
                this.messageId = randomUUID();
                return;
            case "text-delta":
                return this.chunk("agent_message_chunk", data);
            case "reasoning-delta":
                return this.chunk("agent_thought_chunk", data);
            case "tool-input-start":
                return this.onInputStart(data as { toolCallId?: string; toolName?: string });
            case "tool-call":
                return this.onCall(data as { toolCallId?: string; toolName?: string; input?: unknown });
            case "tool-input-updated":
                return this.onInputUpdated(data as { toolCallId?: string; toolName: string; input: unknown });
            case "tool-result":
                return this.onResult(data as { toolCallId?: string; output?: unknown });
            case "tool-error":
                return this.onToolError(data as { toolCallId?: string; error: unknown });
            case "todo-update":
                return this.send(planUpdate((data as { items: TodoItem[] }).items));
            case "step-usage":
                return void this.onUsage((data as { usage: UsageBlock }).usage);
            case "compact-start":
                return this.onCompactStart();
            case "compact-end":
                return this.onCompactEnd(data as { summary?: string; aborted?: boolean; error?: string });
            case "finish":
                this.turnUsage = (data as { usage?: UsageBlock } | undefined)?.usage;
                return;
            case "error":
                this.turnError ??= data;
                return;
        }
    }

    private chunk(kind: "agent_message_chunk" | "agent_thought_chunk", data: unknown): void {
        if (typeof data !== "string" || data === "") return;
        this.send({ sessionUpdate: kind, content: text(data), messageId: this.messageId });
    }

    private onInputStart({ toolCallId, toolName }: { toolCallId?: string; toolName?: string }): void {
        if (!toolCallId || !toolName || this.calls.has(toolCallId)) return;
        this.calls.set(toolCallId, { toolCallId, toolName, input: undefined, done: false });
        this.send({ sessionUpdate: "tool_call", toolCallId, title: toolName, kind: toolKind(toolName), status: "pending" });
    }

    private onCall({ toolCallId, toolName, input }: { toolCallId?: string; toolName?: string; input?: unknown }): void {
        if (!toolCallId || !toolName) return;
        const known = this.calls.get(toolCallId);
        if (known) Object.assign(known, { toolName, input });
        else this.calls.set(toolCallId, { toolCallId, toolName, input, done: false });
        const fields = { toolCallId, ...describeToolCall(toolName, input, this.options.cwd), status: "in_progress" as const };
        this.send(known ? { sessionUpdate: "tool_call_update", ...fields } : { sessionUpdate: "tool_call", ...fields });
    }

    private onInputUpdated({ toolCallId, toolName, input }: { toolCallId?: string; toolName: string; input: unknown }): void {
        const known = toolCallId ? this.calls.get(toolCallId) : undefined;
        if (!known) return;
        known.input = input;
        this.send({
            sessionUpdate: "tool_call_update",
            toolCallId: known.toolCallId,
            ...describeToolCall(toolName, input, this.options.cwd),
        });
    }

    private onResult({ toolCallId, output }: { toolCallId?: string; output?: unknown }): void {
        const known = toolCallId ? this.calls.get(toolCallId) : undefined;
        if (!known) return;
        known.done = true;
        const result = outputText(known.toolName, output);
        this.send({
            sessionUpdate: "tool_call_update",
            toolCallId: known.toolCallId,
            status: "completed",
            content: finishedContent(known.toolName, known.input, result, this.options.cwd),
            // Text, not loop's object: fx reads a string rawOutput as the call's output.
            rawOutput: result,
        });
    }

    private onToolError({ toolCallId, error }: { toolCallId?: string; error: unknown }): void {
        const known = toolCallId ? this.calls.get(toolCallId) : undefined;
        if (!known) return;
        known.done = true;
        const message = errorText(error);
        this.send({
            sessionUpdate: "tool_call_update",
            toolCallId: known.toolCallId,
            status: "failed",
            content: [textContent(message)],
            rawOutput: message,
        });
    }

    /** What the last step put in the window, and the session's cost so far. */
    async onUsage(usage: UsageBlock | undefined): Promise<void> {
        const size = this.options.contextWindow();
        const used = contextTokensFromUsage(usage);
        if (!size && !used) return;
        this.send({
            sessionUpdate: "usage_update",
            used,
            size,
            cost: { amount: await this.options.sessionUsd(), currency: "USD" },
        });
    }

    private onCompactStart(): void {
        this.compactionId = randomUUID();
        this.send({ sessionUpdate: "compaction_update", compactionId: this.compactionId, status: "in_progress" });
    }

    private onCompactEnd(end: { summary?: string; aborted?: boolean; error?: string }): void {
        const compactionId = this.compactionId ?? randomUUID();
        this.compactionId = undefined;
        if (end.aborted) return this.send({ sessionUpdate: "compaction_update", compactionId, status: "cancelled" });
        if (end.error) {
            return this.send({ sessionUpdate: "compaction_update", compactionId, status: "failed", error: end.error });
        }
        this.send({
            sessionUpdate: "compaction_update",
            compactionId,
            status: "completed",
            ...(end.summary ? { summary: [text(end.summary)] } : {}),
        });
    }
}
