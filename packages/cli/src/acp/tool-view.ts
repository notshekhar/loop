/**
 * How one of loop's tool calls looks to an ACP client: its kind (which icon),
 * a one-line title, the files it touches (so the client can follow along) and,
 * for file edits, the diff to review.
 *
 * The call keeps loop's own tool name and input (`bash {command}`,
 * `edit {path, edits}`): fx draws loop's names natively, and any other client
 * gets the kind, title and diff.
 */
import { isAbsolute, resolve } from "node:path";
import type { ToolCallContent, ToolCallLocation, ToolKind } from "@agentclientprotocol/sdk/unstable";
import { modelFacingResult } from "@notshekhar/loop-core";

const KIND_BY_TOOL: Record<string, ToolKind> = {
    read: "read",
    ls: "read",
    mcp_resource: "read",
    write: "edit",
    edit: "edit",
    bash: "execute",
    shells: "execute",
    grep: "search",
    find: "search",
    mcp_tools: "search",
    todo: "think",
    plan: "think",
    task: "think",
    enter_plan_mode: "switch_mode",
    exit_plan_mode: "switch_mode",
};

/** A title past this is unreadable in a client's one-line tool header. */
const TITLE_MAX = 120;

type Input = Record<string, unknown>;

function asInput(input: unknown): Input {
    return input && typeof input === "object" ? (input as Input) : {};
}

function str(value: unknown): string | undefined {
    return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** The first line, cut to TITLE_MAX; an ellipsis says something was left out. */
function clip(text: string): string {
    const line = text.split("\n", 1)[0] ?? "";
    if (line.length > TITLE_MAX) return `${line.slice(0, TITLE_MAX - 1)}…`;
    return line === text ? line : `${line} …`;
}

export function toolKind(toolName: string): ToolKind {
    if (toolName.startsWith("web") || toolName.endsWith("fetch")) return "fetch";
    return KIND_BY_TOOL[toolName] ?? "other";
}

export function toolTitle(toolName: string, rawInput: unknown): string {
    const input = asInput(rawInput);
    const path = str(input.path);
    switch (toolName) {
        case "read":
            return path ? `Read ${path}` : "Read";
        case "write":
            return path ? `Write ${path}` : "Write";
        case "edit":
            return path ? `Edit ${path}` : "Edit";
        case "ls":
            return `List ${path ?? "."}`;
        case "bash":
            return str(input.command) ? clip(input.command as string) : "Run command";
        case "grep":
            return str(input.pattern)
                ? clip(`grep ${JSON.stringify(input.pattern)}${path ? ` in ${path}` : ""}`)
                : "Search";
        case "find":
            return str(input.pattern) ? clip(`Find ${input.pattern as string}`) : "Find files";
        case "task":
            return str(input.description) ? clip(input.description as string) : "Subagent";
        case "todo":
            return "Update todos";
        default:
            return toolName;
    }
}

function absolute(path: string, cwd: string): string {
    return isAbsolute(path) ? path : resolve(cwd, path);
}

export function toolLocations(rawInput: unknown, cwd: string): ToolCallLocation[] {
    const input = asInput(rawInput);
    const path = str(input.path);
    if (!path || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return [];
    const location: ToolCallLocation = { path: absolute(path, cwd) };
    if (typeof input.offset === "number") location.line = input.offset;
    return [location];
}

/** The change a file tool is about to make, shown before (and while) it runs. */
export function toolDiffs(toolName: string, rawInput: unknown, cwd: string): ToolCallContent[] {
    const input = asInput(rawInput);
    const path = str(input.path);
    if (!path) return [];
    const file = absolute(path, cwd);
    if (toolName === "write" && typeof input.content === "string") {
        return [{ type: "diff", path: file, oldText: null, newText: input.content }];
    }
    if (toolName === "edit" && Array.isArray(input.edits)) {
        return input.edits
            .map(asInput)
            .filter((e) => typeof e.oldText === "string" && typeof e.newText === "string")
            .map((e) => ({ type: "diff", path: file, oldText: e.oldText as string, newText: e.newText as string }));
    }
    return [];
}

/**
 * A tool's output as text for the client. Edit/write results carry loop's own
 * rendered diff after the summary; the client already has the diff, so only
 * the summary is kept.
 */
export function outputText(toolName: string, output: unknown): string {
    if (output === undefined || output === null) return "";
    if (typeof output === "string") {
        return toolName === "edit" || toolName === "write" ? modelFacingResult(output) : output;
    }
    const text = (output as { text?: unknown }).text;
    if (typeof text === "string") return text;
    try {
        return JSON.stringify(output, null, 2);
    } catch {
        return String(output);
    }
}

export function textContent(text: string): ToolCallContent {
    return { type: "content", content: { type: "text", text } };
}

/** Everything a client draws for a call from its input alone. */
export function describeToolCall(toolName: string, input: unknown, cwd: string) {
    return {
        title: toolTitle(toolName, input),
        kind: toolKind(toolName),
        rawInput: input,
        locations: toolLocations(input, cwd),
        content: toolDiffs(toolName, input, cwd),
    };
}

/**
 * A finished call's content. An update's `content` replaces the call's, so
 * the diff is repeated alongside the result text or the client would lose it.
 */
export function finishedContent(toolName: string, input: unknown, resultText: string, cwd: string): ToolCallContent[] {
    return [...toolDiffs(toolName, input, cwd), ...(resultText ? [textContent(resultText)] : [])];
}
