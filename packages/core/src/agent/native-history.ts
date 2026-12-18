/**
 * Turns that older loop versions ran on a native agent (Claude Code, Cursor,
 * Codex, Antigravity — the agent's own CLI behind loop). Their tool calls ran
 * inside that agent, and their results sit in the same assistant message,
 * tagged with the agent that ran them.
 *
 * loop no longer runs those agents (that moved to the fx app), but their
 * sessions still resume. Any model reading that history would see tool calls
 * it never made and has no results for in its own protocol — OpenAI-style
 * APIs reject the request outright ("assistant message with tool_calls must
 * be followed by tool messages"). So for model-bound history those parts
 * become plain text: the record of what the agent did survives, the protocol
 * stays valid.
 *
 * The stored transcript is untouched — this only shapes what is sent.
 */

/** The providerOptions key those turns stamped on each part. */
const PART_KEY = "nativeAgent";

const LABEL: Record<string, string> = {
    "claude-code": "Claude Code",
    "cursor-agent": "Cursor",
    "codex-cli": "Codex",
    antigravity: "Antigravity",
};
const RESULT_LIMIT = 4_000;

type Part = { type?: string; providerOptions?: Record<string, unknown>; [k: string]: unknown };

function nativeProvider(part: Part): string | undefined {
    const tag = part.providerOptions?.[PART_KEY] as { provider?: string } | undefined;
    return tag?.provider;
}

function stringify(value: unknown): string {
    if (typeof value === "string") return value;
    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
}

function resultText(output: unknown): string {
    const o = output as { type?: string; value?: unknown } | undefined;
    const value = o && typeof o === "object" && "value" in o ? o.value : output;
    const text = stringify(value);
    return text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}…` : text;
}

/** True when any part in the message came from a native agent's own tool loop. */
export function hasNativeAgentParts(content: unknown): boolean {
    return Array.isArray(content) && content.some((p) => nativeProvider(p as Part) !== undefined);
}

/** Replace native-agent tool-call/result parts with one text record of each. */
export function flattenNativeAgentParts(content: unknown[]): unknown[] {
    const out: unknown[] = [];
    for (const raw of content) {
        const part = raw as Part;
        const provider = nativeProvider(part);
        if (!provider) {
            out.push(raw);
            continue;
        }
        if (part.type === "tool-call") {
            const label = LABEL[provider] ?? provider;
            out.push({ type: "text", text: `[${label} ran ${String(part.toolName)}: ${stringify(part.input)}]` });
        } else if (part.type === "tool-result") {
            out.push({ type: "text", text: `[${String(part.toolName)} result]\n${resultText(part.output)}` });
        }
    }
    return out;
}
