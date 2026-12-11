/**
 * `threads` — find other threads, start one, message one, read its reply.
 *
 * One multi-action tool, like `shells`: every tool's schema rides every
 * request, and these are one small surface over the same sessions. It works
 * with or without a thread team; inside one, teammates are threads like any
 * other.
 */
import { tool } from "ai";
import { z } from "zod";
import { parseModelId } from "../providers";
import { formatDuration } from "../tools/utils/shell-registry";
import { findThreads, repliesSince, threadExists, type ThreadRow } from "./find";
import { sendThreadMessage, startThread, stopThread } from "./deliver";
import { readCursor, setReadCursor } from "./watch";

export const THREADS_TOOL_NAME = "threads";

const DEFAULT_LIST_LIMIT = 10;
const MAX_LIST_LIMIT = 30;

export interface ThreadsToolContext {
    /** The calling thread. */
    readonly sessionId: string;
    readonly cwd: string;
    /** "provider/model" — a started thread runs on the caller's model. */
    readonly modelId: string;
}

function row(t: ThreadRow, now: number): string {
    const state = t.running ? "running" : `idle · ${formatDuration(now - t.updatedAt)} ago`;
    return `${t.id}  "${t.title}"  ${state}  ${t.cwd}`;
}

function list(ctx: ThreadsToolContext, query: string | undefined, limit: number | undefined): string {
    const rows = findThreads({
        query,
        limit: Math.min(limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT),
        exclude: ctx.sessionId,
    });
    if (rows.length === 0) return query ? `No thread mentions "${query}".` : "No other threads yet.";
    const now = Date.now();
    return rows.map((t) => row(t, now)).join("\n");
}

function read(ctx: ThreadsToolContext, id: string): string {
    const reply = repliesSince(id, readCursor(ctx.sessionId, id) ?? 0);
    setReadCursor(ctx.sessionId, id, reply.cursor);
    if (!reply.text) return `No new reply from ${id} since your last read.`;
    const skipped = reply.skippedChars > 0 ? `[${reply.skippedChars} earlier characters skipped]\n\n` : "";
    return `${skipped}${reply.text}`;
}

function requireThread(ctx: ThreadsToolContext, id: string | undefined, action: string): string {
    if (!id) throw new Error(`threads: \`id\` is required for "${action}". Find one with action "list".`);
    if (id === ctx.sessionId) throw new Error("threads: that id is this thread.");
    if (!threadExists(id)) throw new Error(`threads: no thread ${id}. Find one with action "list".`);
    return id;
}

function requireText(value: string | undefined, field: string, action: string): string {
    if (!value?.trim()) throw new Error(`threads: \`${field}\` is required for "${action}".`);
    return value;
}

export function createThreadsTool(ctx: ThreadsToolContext) {
    return tool({
        description:
            "Work with other loop threads (sessions), in the background.\n\n" +
            "- list: recent threads, newest first. Pass `query` to search titles and what was said in them.\n" +
            "- start: open a new thread with a `title` and a first `message`; it works in the background.\n" +
            "- send: message a thread by `id`. It runs now, or after its current turn.\n" +
            "- read: what a thread replied since your last read.\n" +
            "- stop: stop a thread's running turn.\n\n" +
            "start and send return at once. When a thread finishes the turn that read your message, you are " +
            "told automatically — do NOT poll or sleep waiting for it. Read its reply when told, or when you need it.",
        inputSchema: z.object({
            action: z.enum(["list", "start", "send", "read", "stop"]),
            id: z.string().optional().describe("Thread id, for send, read and stop."),
            query: z.string().optional().describe("list: text to search for in titles and messages."),
            limit: z.number().int().positive().optional().describe(`list: how many (default ${DEFAULT_LIST_LIMIT}).`),
            title: z.string().optional().describe("start: the new thread's name."),
            message: z.string().optional().describe("start and send: what to tell the thread."),
        }),
        execute: async ({ action, id, query, limit, title, message }) => {
            switch (action) {
                case "list":
                    return list(ctx, query, limit);
                case "read":
                    return read(ctx, requireThread(ctx, id, action));
                case "stop": {
                    const target = requireThread(ctx, id, action);
                    return stopThread(target) ? `Stopped ${target}'s turn.` : `${target} has no turn running here.`;
                }
                case "send": {
                    const target = requireThread(ctx, id, action);
                    await sendThreadMessage(ctx.sessionId, target, requireText(message, "message", action));
                    return `Sent to ${target}. You will be told when it has answered.`;
                }
                case "start": {
                    const name = requireText(title, "title", action).trim();
                    const started = await startThread({
                        from: ctx.sessionId,
                        title: name,
                        message: requireText(message, "message", action),
                        cwd: ctx.cwd,
                        provider: parseModelId(ctx.modelId).provider,
                        modelId: ctx.modelId,
                    });
                    return `Started thread ${started} ("${name}"). You will be told when it has answered.`;
                }
            }
        },
    });
}
