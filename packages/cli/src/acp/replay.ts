/**
 * A saved conversation, replayed to an ACP client on `session/load`.
 *
 * The spec has the agent stream the whole history as ordinary
 * `session/update`s before answering the load. loop's transcript (one
 * assistant message per turn, its parts in written order — what
 * `session.messages` returns) is already that shape, so each part becomes one
 * update, and the checklist goes last.
 */
import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import type { TodoItem } from "@notshekhar/loop-core";
import type { TranscriptMessage, TranscriptPart } from "@notshekhar/loop-core/transcript";
import { describeToolCall, finishedContent, outputText } from "./tool-view";
import { planUpdate } from "./updates";

type ToolLike = Extract<TranscriptPart, { toolCallId: string }>;

function isToolPart(part: TranscriptPart): part is ToolLike {
    return part.type.startsWith("tool-") && "toolCallId" in part;
}

function toolCallReplay(part: ToolLike, cwd: string): SessionUpdate {
    const failed = part.state === "output-error";
    const result = failed ? (part.errorText ?? "") : outputText(part.toolName, part.output);
    return {
        sessionUpdate: "tool_call",
        toolCallId: part.toolCallId,
        ...describeToolCall(part.toolName, part.input, cwd),
        status: failed ? "failed" : "completed",
        content: finishedContent(part.toolName, part.input, result, cwd),
        rawOutput: result,
    };
}

function partReplay(message: TranscriptMessage, part: TranscriptPart, cwd: string): SessionUpdate | null {
    const messageId = message.id;
    if (part.type === "text" && part.text) {
        const sessionUpdate = message.role === "user" ? "user_message_chunk" : "agent_message_chunk";
        return { sessionUpdate, content: { type: "text", text: part.text }, messageId };
    }
    if (part.type === "reasoning" && part.text) {
        return { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: part.text }, messageId };
    }
    if (isToolPart(part)) return toolCallReplay(part, cwd);
    return null;
}

/** Every update that redraws a conversation from the start. */
export function replayUpdates(
    messages: readonly TranscriptMessage[],
    todos: readonly TodoItem[],
    cwd: string,
): SessionUpdate[] {
    const updates = messages
        .filter((m) => m.role !== "system")
        .flatMap((m) => m.parts.flatMap((p) => partReplay(m, p, cwd) ?? []));
    if (todos.length) updates.push(planUpdate(todos));
    return updates;
}
