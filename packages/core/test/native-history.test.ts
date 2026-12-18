import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { flattenNativeAgentParts, hasNativeAgentParts } from "../src/agent/native-history";

describe("old native-agent sessions, sent to another model", () => {
    const tag = { nativeAgent: { provider: "claude-code" } };
    const content = [
        { type: "text", text: "Reading." },
        { type: "tool-call", toolCallId: "1", toolName: "read", input: { path: "n.txt" }, providerExecuted: true, providerOptions: tag },
        { type: "tool-result", toolCallId: "1", toolName: "read", output: { type: "text", value: "banana" }, providerOptions: tag },
        { type: "text", text: "It is banana." },
    ];
    test("native tool parts become text; others untouched", () => {
        expect(hasNativeAgentParts(content)).toBe(true);
        const flat = flattenNativeAgentParts(content) as Array<{ type: string; text: string }>;
        expect(flat.every((p) => p.type === "text")).toBe(true);
        expect(flat[1].text).toBe('[Claude Code ran read: {"path":"n.txt"}]');
        expect(flat[2].text).toBe("[read result]\nbanana");
        expect(hasNativeAgentParts([{ type: "tool-call", toolName: "bash" }])).toBe(false);
    });
});

/**
 * The error a model id gets from the real `getModel`. In a child process:
 * other test files mock the providers module, and bun shares module mocks
 * across files. These ids throw before any config is read.
 */
function modelError(id: string): string {
    const script = `const { getModel } = await import(${JSON.stringify(PROVIDERS)});
getModel(${JSON.stringify(id)}).then(() => console.log("no error"), (e) => console.log(e.message));`;
    const run = Bun.spawnSync(["bun", "-e", script]);
    return run.stdout.toString().trim();
}
const PROVIDERS = join(import.meta.dir, "../src/providers/index.ts");

describe("old native-agent sessions, resumed", () => {
    test("their model says where the agent went instead of an unknown provider", () => {
        expect(modelError("claude-code/opus")).toContain("loop no longer runs Claude Code");
        expect(modelError("codex-cli/gpt-5.6")).toContain("moved to the fx app");
        expect(modelError("nope/model")).toBe("Unknown provider: nope");
    });
});
