/**
 * What a finished tool call hands an ACP client: its status, its text and any
 * pictures. An MCP tool answers with MCP's own result object, which says
 * inside itself whether the tool failed; every other tool answers in loop's
 * own shape and fails by throwing.
 */
import type { ToolCallContent } from "@agentclientprotocol/sdk/unstable";
import { outputText, textContent, toolDiffs } from "./tool-view";

/** One block of an MCP answer: as the server sent it, or, for a picture from a saved conversation, as loop stored it. */
interface McpBlock {
    type?: string;
    text?: string;
    data?: string | { data?: unknown };
    mimeType?: string;
    mediaType?: string;
}

interface McpResult {
    blocks: McpBlock[];
    isError: boolean;
}

export interface FinishedCall {
    status: "completed" | "failed";
    content: ToolCallContent[];
    /** Text, not loop's object: oren reads a string rawOutput as the call's output. */
    rawOutput: string;
}

function mcpResultOf(toolName: string, output: unknown): McpResult | null {
    if (!toolName.startsWith("mcp__")) return null;
    // A saved conversation keeps only the blocks.
    if (Array.isArray(output)) return { blocks: output, isError: false };
    const { content, isError } = (output ?? {}) as { content?: unknown; isError?: boolean };
    return Array.isArray(content) ? { blocks: content, isError: isError === true } : null;
}

function blockText({ type, text }: McpBlock): string[] {
    return type === "text" && text ? [text] : [];
}

function blockImage({ data, mimeType, mediaType }: McpBlock): ToolCallContent[] {
    const type = mimeType ?? mediaType;
    const bytes = typeof data === "object" ? data.data : data;
    if (!type?.startsWith("image/") || typeof bytes !== "string") return [];
    return [{ type: "content", content: { type: "image", data: bytes, mimeType: type } }];
}

/** A call that returned. `failedCall` is for one that threw. */
export function finishedCall(toolName: string, input: unknown, output: unknown, cwd: string): FinishedCall {
    const mcp = mcpResultOf(toolName, output);
    const text = mcp ? mcp.blocks.flatMap(blockText).join("\n") : outputText(toolName, output);
    return {
        status: mcp?.isError ? "failed" : "completed",
        content: [
            ...toolDiffs(toolName, input, cwd),
            ...(text ? [textContent(text)] : []),
            ...(mcp?.blocks.flatMap(blockImage) ?? []),
        ],
        rawOutput: text,
    };
}

export function failedCall(message: string): FinishedCall {
    return { status: "failed", content: message ? [textContent(message)] : [], rawOutput: message };
}
