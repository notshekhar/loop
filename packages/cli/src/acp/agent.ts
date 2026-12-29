/**
 * loop as an ACP agent: every method a client calls, wired to the sessions.
 * The SDK parses and validates each request against the ACP schema before a
 * handler runs, and turns a thrown `RequestError` into the JSON-RPC error.
 */
import { agent, type AgentApp, type AgentContext } from "@agentclientprotocol/sdk/unstable";
import { PRODUCT_NAME } from "@notshekhar/loop-core";
import type { LoopHost } from "./host";
import type { SessionClient } from "./session";
import { AcpSessions } from "./sessions";
import { parseSteerRequest, STEER_METHOD } from "./steering";

/** The client's side of the connection, as the sessions call it. */
function sessionClient(client: AgentContext, canElicit: () => boolean): SessionClient {
    return {
        update: (sessionId, update) => void client.notify("session/update", { sessionId, update }).catch(() => {}),
        requestPermission: (params, signal) => client.request("session/request_permission", params, { cancellationSignal: signal }),
        ...(canElicit() ? { elicit: (params) => client.request("elicitation/create", params) } : {}),
    };
}

export function loopAgent(host: LoopHost, version: string): { app: AgentApp; sessions: AcpSessions } {
    let client: AgentContext | undefined;
    const sessions: AcpSessions = new AcpSessions(host, version, () => {
        if (!client) throw new Error("no ACP client connected");
        return sessionClient(client, () => sessions.canElicit);
    });
    const app = agent({ name: PRODUCT_NAME })
        .onConnect((connection) => {
            client = connection.client;
        })
        .onRequest("initialize", ({ params }) => sessions.initialize(params))
        .onRequest("authenticate", () => sessions.authenticate())
        .onRequest("session/new", ({ params }) => sessions.newSession(params))
        .onRequest("session/load", ({ params }) => sessions.loadSession(params))
        .onRequest("session/resume", ({ params }) => sessions.resumeSession(params))
        .onRequest("session/fork", ({ params }) => sessions.forkSession(params))
        .onRequest("session/list", ({ params }) => sessions.listSessions(params))
        .onRequest("session/close", ({ params }) => sessions.closeSession(params.sessionId))
        .onRequest("session/set_config_option", ({ params }) => sessions.setConfigOption(params))
        .onRequest("session/prompt", ({ params }) => sessions.require(params.sessionId).prompt(params.prompt))
        .onRequest(STEER_METHOD, parseSteerRequest, async ({ params }) => ({
            outcome: await sessions.require(params.sessionId).steer(params.prompt),
        }))
        .onNotification("session/cancel", ({ params }) => sessions.require(params.sessionId).cancel());
    return { app, sessions };
}
