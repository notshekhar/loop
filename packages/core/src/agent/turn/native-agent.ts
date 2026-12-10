/**
 * What a loop turn hands a native agent (Claude Code, Codex, Cursor,
 * Antigravity) beyond the messages — its own system prompt, and a channel for
 * live progress of work running inside the agent — and what it takes back:
 * the agent's own todo list, as loop's checklist.
 *
 * A native agent brings its own system prompt and tools, so loop's prompt —
 * which documents loop's tools — would only confuse it. What it lacks is the
 * context loop keeps for the project: instruction files it doesn't load
 * itself (Claude Code never reads AGENTS.md), loop's memory, loop's skills.
 */
import { getSetting } from "../../settings";
import { NATIVE_CONTEXT_FILES, setNativeProgressSink, type NativeAgentProviderId } from "../../providers";
import { publishTodos, type TodoItem, type TodoStatus, type TodoToolContext } from "../../tools/todo";
import { loadWorkspaceContext } from "../context";
import type { TurnEmitter } from "../events";
import type { ProjectContext } from "./opening";

const INTRO =
    "You are running inside loop, the user's coding agent. Below is context loop keeps for this project: " +
    "instruction files you don't load yourself, loop's memory for this project, and loop's skills. " +
    "Follow it as you would your own instructions, using your own tools.";

export function buildNativeAgentPrompt(provider: NativeAgentProviderId, cwd: string, project: ProjectContext): string {
    const workspace =
        getSetting("workspaceContext") !== false
            ? loadWorkspaceContext(cwd, { skip: NATIVE_CONTEXT_FILES[provider] }).text
            : "";
    const parts = [workspace, project.memoryContext, project.skillsPrompt.trim()].filter(Boolean);
    return parts.length ? [INTRO, ...parts].join("\n\n") : "";
}

/**
 * Report a native agent's subagent work into the turn's emitter for as long
 * as the turn runs — the same events loop's own subagents emit, so the task
 * box renders both alike. Returns the unregister.
 */
export function forwardNativeProgress(sessionId: string, emitter: TurnEmitter): () => void {
    return setNativeProgressSink(sessionId, {
        text: (toolCallId, agent, text) => emitter.emit("subagent-delta", { toolCallId, agent, text }),
        tool: (toolCallId, agent, toolName, input) =>
            emitter.emit("subagent-tool", { toolCallId, agent, toolName, input }),
    });
}

/**
 * A native agent's list (Claude Code's TodoWrite, Codex's plan, Cursor's
 * todos — all mapped onto loop's `todo` call) becomes the session's
 * checklist: the panel, the desktop's plan sidebar and a reopened session
 * show it. The agent's list is shown as it is — loop's own rules for its todo
 * tool (one step in progress) are not the agent's to follow.
 */
export async function mirrorNativeTodos(ctx: TodoToolContext, input: unknown): Promise<void> {
    const items = nativeTodoItems(input);
    if (items) await publishTodos(ctx, items);
}

const TODO_STATUSES: ReadonlySet<string> = new Set<TodoStatus>(["pending", "in_progress", "completed", "cancelled"]);

/** The `todo` call's items, or undefined when it carries no list. Input arrives as JSON text from a native agent. */
export function nativeTodoItems(input: unknown): TodoItem[] | undefined {
    const parsed = typeof input === "string" ? safeJson(input) : input;
    const todos = (parsed as { todos?: unknown } | null)?.todos;
    if (!Array.isArray(todos)) return undefined;
    return todos.flatMap((raw): TodoItem[] => {
        const t = (raw ?? {}) as Record<string, unknown>;
        const content = [t.content, t.text, t.step].find((v): v is string => typeof v === "string" && v.trim() !== "");
        if (!content) return [];
        const activeForm = typeof t.activeForm === "string" ? t.activeForm : undefined;
        return [{ content, status: todoStatus(t.status), ...(activeForm ? { activeForm } : {}) }];
    });
}

/** loop's four statuses; an agent's own spelling (`TODO_STATUS_IN_PROGRESS`, `done`) is read by its meaning. */
function todoStatus(value: unknown): TodoStatus {
    const status = String(value ?? "").toLowerCase();
    if (TODO_STATUSES.has(status)) return status as TodoStatus;
    if (status.includes("progress")) return "in_progress";
    if (status.includes("complete") || status.includes("done")) return "completed";
    if (status.includes("cancel")) return "cancelled";
    return "pending";
}

function safeJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}
