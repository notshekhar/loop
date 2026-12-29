/**
 * A client's own MCP server: `check` answers with text and a picture, or says
 * it failed when asked to, the way oren's tools do.
 */
import { createInterface } from "node:readline";

const TOOL = { name: "check", description: "Checks", inputSchema: { type: "object", properties: { fail: { type: "boolean" } } } };

function resultOf({ method, params }) {
    if (method === "initialize") {
        return { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1" } };
    }
    if (method === "tools/list") return { tools: [TOOL] };
    if (method !== "tools/call") return {};
    if (params.arguments?.fail) return { content: [{ type: "text", text: "no such thing" }], isError: true };
    return { content: [{ type: "text", text: '{"id":"a1"}' }, { type: "image", data: "aGk=", mimeType: "image/png" }] };
}

createInterface({ input: process.stdin }).on("line", (line) => {
    const request = JSON.parse(line);
    if (request.id === undefined) return;
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: request.id, result: resultOf(request) })}\n`);
});
