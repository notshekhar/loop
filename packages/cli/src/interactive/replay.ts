import {
    type CodeRunPayload,
    type TeamTurnMeta,
    CODE_TOOL_NAME,
    isCodeRunPayload,
    isRecapPayload,
    latestTodos,
    parseModelId,
    seedSessionTodos,
    type Entry,
    type Session,
} from "@notshekhar/loop-core";
import type { ChatHistory } from "./components/chat-history";
import type { TodoPanel } from "./components/todo-panel";
import { ReplayTimes, type TimedStep } from "@notshekhar/loop-core";

/** AI-SDK content part shapes we replay from persisted assistant/tool messages. */
interface ReplayPart {
    type?: string;
    text?: string;
    toolName?: string;
    toolCallId?: string;
    input?: unknown;
    output?: { type?: string; value?: unknown };
}

/**
 * The provider half of a model id, or "" when it has none.
 *
 * Replay only uses it to label the rebuilt messages, and it must never be a
 * reason a conversation cannot be reopened: sessions from older versions carry
 * bare ids (`grok-4`) or none at all, and a fresh install resuming with
 * `--session` has no model selected yet. `parseModelId` rightly refuses those
 * — as a request to CALL a model — but reading history is not that.
 */
function providerOf(modelId: string): string {
    try {
        return parseModelId(modelId).provider;
    } catch {
        return "";
    }
}

/**
 * Render the session's current branch path (root → leaf) into the chat.
 * Shared by /resume, /fork, and /tree navigation so all three replay the
 * same way. Path-based: abandoned branches don't render.
 */
export function renderSessionBranch(
    session: Session,
    history: ChatHistory,
    modelId: string,
    todoPanel?: TodoPanel,
): void {
    renderBranchEntries(session.getBranch(), session.id, history, modelId, todoPanel);
}

/**
 * The same replay from a branch's entries alone — what a remote host's
 * `session.history` returns, where there is no local Session to read.
 */
export function renderBranchEntries(
    path: Entry[],
    sessionId: string,
    history: ChatHistory,
    modelId: string,
    todoPanel?: TodoPanel,
): void {
    // Branch navigation restores the branch's own latest checklist (or clears
    // the panel on a branch that never had one). The core map seeds alongside
    // the panel so the staleness nudger and RPC readers agree with the screen —
    // after a process restart the map would otherwise be empty.
    const todos = latestTodos(path) ?? [];
    todoPanel?.setItems(todos);
    seedSessionTodos(sessionId, todos);

    let latestCompact: Extract<Entry, { type: "compact" }> | undefined;
    for (const e of path) {
        if (e.type === "compact") latestCompact = e;
    }

    const provider = providerOf(modelId);
    const codeRuns = codeRunsOn(path);
    let messageIndex = 0;
    // Subagent entries persist when the run FINISHES — before the step's own
    // assistant message (which persists at step end). Live, the task boxes
    // appear after the text that streamed before them. Buffer them and flush
    // after the next assistant message so replay matches the live order.
    const pendingSubagents: Array<Extract<Entry, { type: "subagent" }>> = [];
    const flushSubagents = (): void => {
        for (const e of pendingSubagents) {
            const id = `replay-task-${e.ts}`;
            // Saved when the subagent finished; it ran for its recorded duration before that.
            history.addToolCall("task", id, { agent: e.agent, prompt: e.prompt }, e.ts - (e.durationMs ?? 0));
            const stats =
                e.steps !== undefined || e.durationMs !== undefined || e.usage?.usd !== undefined
                    ? { steps: e.steps, durationMs: e.durationMs, usd: e.usage?.usd }
                    : undefined;
            history.addToolResult(
                id,
                e.activity || stats ? { history: e.activity ?? [], report: e.result, stats } : e.result,
                false,
                e.ts,
            );
        }
        pendingSubagents.length = 0;
    };

    // A compaction removed these entries from the MODEL's context, not from the
    // session — they are still on the branch, and the web surfaces always showed
    // them. Replay used to skip them, so the same session read as two different
    // conversations depending on where you opened it. Render everything; the
    // compaction summary already marks where the model's memory resumes.
    //
    // That summary goes at cutAt, not at the compact entry's own position: the
    // entry is appended when compaction runs, so it sits LATER on the branch
    // than the cut it recorded, and drawing it there would put surviving
    // messages above their own boundary.
    const cutAt = latestCompact?.cutAt ?? 0;
    let boundaryDrawn = cutAt === 0;
    const drawBoundary = (): void => {
        if (boundaryDrawn) return;
        boundaryDrawn = true;
        flushSubagents(); // buffered task boxes belong above the line
        if (latestCompact) {
            history.addCompactionSummary(
                latestCompact.summary,
                latestCompact.tokensBefore,
                latestCompact.ts,
                latestCompact.handoff,
                latestCompact.focus,
            );
        }
    };

    const times = new ReplayTimes();
    for (const e of path) {
        if (e.type === "message") {
            const currentMessageIndex = messageIndex++;
            if (currentMessageIndex >= cutAt) drawBoundary();
            const team = (e as { team?: TeamTurnMeta }).team;
            if (e.role === "user" && team) {
                // Written by the thread team, not typed: a card. Mail that
                // arrived mid-turn sits inside that turn's reply.
                if (!team.midTurn) flushSubagents();
                history.addTeamCard(team, String(e.content ?? ""));
                if (team.midTurn) history.ensureAssistant(provider, modelId, e.ts);
            } else if (e.role === "user" && e.btw) {
                flushSubagents();
                history.addBtwQuestion(e.btw, String(e.content ?? ""), e.ts);
            } else if (e.role === "user") {
                flushSubagents(); // turn boundary — anything left renders first
                history.addUser(String(e.content ?? ""), e.ts);
            } else if (e.role === "assistant") {
                history.ensureAssistant(provider, modelId, e.ts);
                const parts = Array.isArray(e.content) ? (e.content as ReplayPart[]) : [];
                // Persisted per-reasoning-part durations ("Thought for Xs") and
                // step timing, read in part order.
                const step = times.step(
                    e as TimedStep,
                    parts.flatMap((p) => (p.type === "tool-call" && p.toolCallId ? [p.toolCallId] : [])),
                );
                // Structured content (text + tool-call parts) replays the tool
                // boxes; legacy string content is plain assistant text.
                if (Array.isArray(e.content)) {
                    for (const part of parts) {
                        if (part.type === "text" && part.text) {
                            history.appendAssistantDelta(part.text, provider, modelId, step.textAt());
                        } else if (part.type === "reasoning" && part.text) {
                            const thought = step.nextThought();
                            history.appendAssistantThinking(part.text, provider, modelId, thought.durationMs, thought.at);
                        } else if (part.type === "tool-call" && part.toolCallId) {
                            const startedAt = step.toolStart(part.toolCallId);
                            history.addToolCall(
                                part.toolName ?? "tool",
                                part.toolCallId,
                                (part.input ?? {}) as Record<string, unknown>,
                                startedAt,
                            );
                            const run = part.toolName === CODE_TOOL_NAME ? codeRuns.get(part.toolCallId) : undefined;
                            if (run) replayCodeRun(history, run, startedAt);
                        }
                    }
                } else {
                    history.appendAssistantDelta(String(e.content ?? ""), provider, modelId, step.textAt());
                }
                history.finishAssistant();
                flushSubagents(); // this step's task boxes follow its text
            } else if (e.role === "tool") {
                // Tool results: resolve the matching tool box created above.
                if (Array.isArray(e.content)) {
                    for (const part of e.content as ReplayPart[]) {
                        if (part.type === "tool-result" && part.toolCallId) {
                            const isError = part.output?.type === "error-text" || part.output?.type === "error-json";
                            const endedAt = times.toolEnd(part.toolCallId, e.ts);
                            history.addToolResult(part.toolCallId, part.output ?? "", isError, endedAt);
                        }
                    }
                }
            }
            times.noteRow(e.ts);
        } else if (e.type === "subagent") {
            pendingSubagents.push(e);
        } else if (e.type === "branch-summary" && e.summary) {
            history.addBranchSummary(e.summary);
        } else if (e.type === "custom" && isRecapPayload(e.payload)) {
            history.addRecap(e.payload.text);
        }
    }
    // A cut past the last message (nothing survived it) still gets its marker.
    drawBoundary();
    flushSubagents();
}

/**
 * Code Mode runs on the branch, by the code call they belong to. A run is
 * saved while its script executes — before the step's assistant message — so
 * it is looked up by id rather than drawn where it sits.
 */
function codeRunsOn(path: Entry[]): Map<string, CodeRunPayload> {
    const runs = new Map<string, CodeRunPayload>();
    for (const e of path) {
        if (e.type === "custom" && isCodeRunPayload(e.payload)) runs.set(e.payload.toolCallId, e.payload);
    }
    return runs;
}

/**
 * A script's calls, drawn as the rows they were live: right under its Code
 * row. Their own times were never stored; they sit at the script's start so
 * they never stretch its run's time.
 */
function replayCodeRun(history: ChatHistory, run: CodeRunPayload, at: number): void {
    for (const call of run.calls) {
        history.addToolCall(call.toolName, call.id, (call.input ?? {}) as Record<string, unknown>, at);
        if (call.error !== undefined) history.addToolResult(call.id, call.error, true, at);
        else history.addToolResult(call.id, call.output ?? "", false, at);
    }
}
