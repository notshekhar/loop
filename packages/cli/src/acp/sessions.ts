/**
 * The ACP methods that open, list and configure sessions, over loop's host.
 *
 * Sessions are ordinary loop sessions: one started from fx shows in
 * `loop sessions` and resumes in the TUI, and the other way round.
 */
import {
    RequestError,
    type ClientCapabilities,
    type ForkSessionRequest,
    type InitializeRequest,
    type InitializeResponse,
    type ListSessionsRequest,
    type ListSessionsResponse,
    type LoadSessionRequest,
    type McpServer,
    type NewSessionRequest,
    type ResumeSessionRequest,
    type SessionConfigOption,
    type SetSessionConfigOptionRequest,
} from "@agentclientprotocol/sdk/unstable";
import { newSessionId, PRODUCT_NAME, setSessionMcpServers, type TodoItem } from "@notshekhar/loop-core";
import type { TranscriptMessage } from "@notshekhar/loop-core/transcript";
import {
    applyChoice,
    configOptions,
    contextWindowOf,
    DEFAULT_AGENT,
    defaultModelFor,
    defaultThinking,
    type AgentSummary,
    type SessionChoices,
} from "./config-options";
import type { LoopHost } from "./host";
import { sessionServers } from "./mcp-servers";
import { replayUpdates } from "./replay";
import { AcpSession, type SessionClient } from "./session";

const LOGIN_METHOD_ID = "loop-login";
/** ACP's "resource not found" error code. */
const RESOURCE_NOT_FOUND = -32002;
/** Sessions per `session/list` page. */
const LIST_PAGE = 100;

interface SessionRow {
    id: string;
    cwd: string;
    name?: string;
    firstUserMessage?: string;
    mtime: number;
    lastModel?: string;
    model?: string;
}

/** `session.messages`: the conversation, and what the session runs on now. */
interface SessionView {
    info: { cwd: string };
    model?: string;
    messages?: TranscriptMessage[];
    todos?: TodoItem[];
}

function notFound(sessionId: string): RequestError {
    return new RequestError(RESOURCE_NOT_FOUND, `Session not found: ${sessionId}`);
}

function authRequired(): RequestError {
    return RequestError.authRequired(
        undefined,
        `No model selected. Run \`${PRODUCT_NAME}\` in a terminal, /login, then pick a model with /model.`,
    );
}

export class AcpSessions {
    private readonly open = new Map<string, AcpSession>();
    private capabilities: ClientCapabilities = {};

    constructor(
        private readonly host: LoopHost,
        private readonly version: string,
        private readonly client: () => SessionClient,
    ) {}

    initialize(req: InitializeRequest): InitializeResponse {
        this.capabilities = req.clientCapabilities ?? {};
        return {
            protocolVersion: 1,
            agentCapabilities: {
                loadSession: true,
                promptCapabilities: { image: true, audio: false, embeddedContext: true },
                mcpCapabilities: { http: true, sse: true },
                sessionCapabilities: { close: {}, list: {}, resume: {}, fork: {} },
            },
            authMethods: [
                {
                    id: LOGIN_METHOD_ID,
                    name: `Log in to ${PRODUCT_NAME}`,
                    description: `Opens ${PRODUCT_NAME} in a terminal to sign in to a provider.`,
                    type: "terminal",
                    args: ["--login"],
                },
            ],
            _meta: { steering: { supported: true } },
            agentInfo: { name: PRODUCT_NAME, title: PRODUCT_NAME, version: this.version },
        };
    }

    /** Terminal auth happens outside this process; this only checks it took. */
    authenticate(): Record<string, never> {
        if (!defaultModelFor(process.cwd())) throw authRequired();
        return {};
    }

    /** A fresh session: an id now, written to loop's store on its first prompt. */
    async newSession(req: NewSessionRequest) {
        const modelId = defaultModelFor(req.cwd);
        if (!modelId) throw authRequired();
        const choices: SessionChoices = { modelId, thinking: defaultThinking(), agent: DEFAULT_AGENT };
        const session = await this.attach({ id: newSessionId(), cwd: req.cwd, choices, created: false }, req.mcpServers);
        return { sessionId: session.id, configOptions: await this.options(session) };
    }

    /** Reopen a saved session and replay it to the client. */
    async loadSession(req: LoadSessionRequest) {
        const { session, messages, todos } = await this.reopen(req.sessionId, req.cwd, req.mcpServers);
        const client = this.client();
        for (const update of replayUpdates(messages, todos, session.cwd)) client.update(session.id, update);
        return { configOptions: await this.options(session) };
    }

    /** Reattach without replay — the client kept the conversation (fx restarts idle agents). */
    async resumeSession(req: ResumeSessionRequest) {
        const { session } = await this.reopen(req.sessionId, req.cwd, req.mcpServers);
        return { configOptions: await this.options(session) };
    }

    /** A copy of the whole conversation as a new session, on the same choices. */
    async forkSession(req: ForkSessionRequest) {
        const source = await this.reopen(req.sessionId, req.cwd, []);
        const fork = await this.host.call<{ sessionId: string }>("session.fork", { sessionId: req.sessionId });
        const { session } = await this.reopen(fork.sessionId, req.cwd, req.mcpServers, source.session.choices);
        return { sessionId: session.id, configOptions: await this.options(session) };
    }

    async listSessions(req: ListSessionsRequest): Promise<ListSessionsResponse> {
        const offset = Number(req.cursor ?? 0) || 0;
        const rows = await this.host.call<SessionRow[]>("session.list", {
            ...(req.cwd ? { cwd: req.cwd } : {}),
            limit: LIST_PAGE + 1,
            offset,
        });
        const page = rows.slice(0, LIST_PAGE);
        return {
            sessions: page.map((row) => ({
                sessionId: row.id,
                cwd: row.cwd,
                title: row.name ?? row.firstUserMessage?.slice(0, 80) ?? null,
                updatedAt: new Date(row.mtime).toISOString(),
            })),
            ...(rows.length > LIST_PAGE ? { nextCursor: String(offset + LIST_PAGE) } : {}),
        };
    }

    async closeSession(sessionId: string): Promise<Record<string, never>> {
        const session = this.open.get(sessionId);
        this.open.delete(sessionId);
        await session?.close();
        return {};
    }

    async setConfigOption(req: SetSessionConfigOptionRequest): Promise<{ configOptions: SessionConfigOption[] }> {
        const session = this.require(req.sessionId);
        const next = await applyChoice(session.choices, req.configId, String(req.value), await this.agents());
        if (typeof next === "string") throw RequestError.invalidParams(undefined, next);
        session.choices = next;
        session.contextWindow = await contextWindowOf(next.modelId);
        return { configOptions: await this.options(session) };
    }

    require(sessionId: string): AcpSession {
        const session = this.open.get(sessionId);
        if (!session) throw notFound(sessionId);
        return session;
    }

    /** The client went away: stop every turn and let go of every session. */
    async closeAll(): Promise<void> {
        await Promise.allSettled([...this.open.keys()].map((id) => this.closeSession(id)));
    }

    /** Open a saved session here (once), with the client's MCP servers for it. */
    private async reopen(
        sessionId: string,
        cwd: string,
        servers: readonly McpServer[] | undefined,
        choices?: SessionChoices,
    ) {
        const view = await this.host.call<SessionView>("session.messages", { sessionId }).catch(() => {
            throw notFound(sessionId);
        });
        let session = this.open.get(sessionId);
        if (session) {
            await setSessionMcpServers(sessionId, sessionServers(servers));
        } else {
            const modelId = view.model || defaultModelFor(cwd) || "";
            const picked = choices ?? { modelId, thinking: defaultThinking(), agent: DEFAULT_AGENT };
            session = await this.attach({ id: sessionId, cwd: view.info.cwd || cwd, choices: picked, created: true }, servers);
            session.follow();
        }
        return { session, messages: view.messages ?? [], todos: view.todos ?? [] };
    }

    private async attach(
        init: { id: string; cwd: string; choices: SessionChoices; created: boolean },
        servers: readonly McpServer[] | undefined,
    ): Promise<AcpSession> {
        await setSessionMcpServers(init.id, sessionServers(servers));
        const session = new AcpSession(
            { ...init, contextWindow: await contextWindowOf(init.choices.modelId) },
            this.host,
            this.client(),
        );
        this.open.set(init.id, session);
        // After this request's response, so the client already knows the session.
        setTimeout(() => void session.announceCommands().catch((e) => console.error("loop acp: could not list commands:", e)), 0);
        return session;
    }

    private async options(session: AcpSession): Promise<SessionConfigOption[]> {
        return configOptions(session.choices, await this.agents());
    }

    private agents(): Promise<AgentSummary[]> {
        return this.host.call<AgentSummary[]>("agent.list").catch(() => []);
    }

    /** Whether the client can show `elicitation/create` forms. */
    get canElicit(): boolean {
        return Boolean(this.capabilities.elicitation?.form);
    }
}

