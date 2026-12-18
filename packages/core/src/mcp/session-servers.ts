/**
 * MCP servers that belong to one session rather than to the process.
 *
 * An ACP client (fx, Zed) hands each session its own servers, and one agent
 * process serves every session of that client. fx's own server carries a
 * per-thread token, so a server adopted into the process-wide manager would
 * answer thread B with thread A's identity. Each session here gets its own
 * manager holding only the servers it was given; its turns see those tools on
 * top of the user's own, and no other session sees them at all.
 *
 * Nothing is written to settings: these live as long as the session is open
 * in this process.
 */
import type { McpToolSet } from "./client";
import type { McpServerConfig } from "./config";
import { McpManager } from "./manager";

const managers = new Map<string, McpManager>();

/**
 * Connect `servers` for `sessionId`, replacing whatever it had. A server that
 * fails to connect is left out (its status says why); one bad server must not
 * stop the session from opening.
 */
export async function setSessionMcpServers(
    sessionId: string,
    servers: Readonly<Record<string, McpServerConfig>>,
): Promise<void> {
    await closeSessionMcpServers(sessionId);
    if (Object.keys(servers).length === 0) return;
    const manager = new McpManager();
    managers.set(sessionId, manager);
    await Promise.allSettled(Object.entries(servers).map(([name, cfg]) => manager.adopt(name, cfg)));
}

/** The tools of `sessionId`'s own servers, namespaced `mcp__server__tool`; empty when it has none. */
export function sessionMcpTools(sessionId: string): McpToolSet {
    return managers.get(sessionId)?.getTools() ?? {};
}

/** Each of `sessionId`'s servers and whether it connected. */
export function sessionMcpServers(sessionId: string): ReturnType<McpManager["listServers"]> {
    return managers.get(sessionId)?.listServers() ?? [];
}

export async function closeSessionMcpServers(sessionId: string): Promise<void> {
    const manager = managers.get(sessionId);
    if (!manager) return;
    managers.delete(sessionId);
    await manager.close();
}

/** The process is leaving: close every session's servers. */
export async function closeAllSessionMcpServers(): Promise<void> {
    const all = [...managers.keys()];
    await Promise.allSettled(all.map((id) => closeSessionMcpServers(id)));
}
