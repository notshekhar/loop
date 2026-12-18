/**
 * The MCP servers an ACP client hands a session, as loop configs. They are
 * connected for that session only (core's session MCP servers) and never
 * written to settings. `acp`-transport servers (MCP over the ACP connection)
 * are not advertised, so a client never sends them; one that does is skipped.
 */
import type { McpServer } from "@agentclientprotocol/sdk/unstable";
import type { McpServerConfig } from "@notshekhar/loop-core";

function pairs(list: readonly { name: string; value: string }[] | undefined): Record<string, string> {
    return Object.fromEntries((list ?? []).map(({ name, value }) => [name, value]));
}

function toLoopConfig(server: McpServer): McpServerConfig | null {
    if ("type" in server && (server.type === "http" || server.type === "sse")) {
        return { type: server.type, url: server.url, headers: pairs(server.headers) };
    }
    if ("command" in server) {
        return { command: server.command, args: server.args ?? [], env: pairs(server.env) };
    }
    return null;
}

export function sessionServers(servers: readonly McpServer[] | undefined): Record<string, McpServerConfig> {
    const out: Record<string, McpServerConfig> = {};
    for (const server of servers ?? []) {
        const config = toLoopConfig(server);
        if (config) out[server.name] = config;
    }
    return out;
}
