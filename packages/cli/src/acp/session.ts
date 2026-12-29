/**
 * One ACP session: a loop session on the host, followed and told to the
 * client.
 *
 * A session the client opens with `session/new` is not written until its
 * first prompt — fx opens throwaway sessions to read the model list, and
 * those must not land in `loop sessions`. Its id is a real loop id from the
 * start, so the client can resume it after this process restarts.
 */
import {
    RequestError,
    type ContentBlock,
    type CreateElicitationRequest,
    type CreateElicitationResponse,
    type PromptResponse,
    type RequestPermissionRequest,
    type RequestPermissionResponse,
    type SessionUpdate,
    type StopReason,
} from "@agentclientprotocol/sdk/unstable";
import { closeSessionMcpServers, parseModelId } from "@notshekhar/loop-core";
import { availableCommands, expandSkillCommand } from "./commands";
import { type SessionChoices } from "./config-options";
import { askAnswers, askForm, declinedAll, type AskPart } from "./elicitation";
import type { LoopHost } from "./host";
import { PermissionPrompts, type ApprovalPart } from "./permissions";
import { compactRequest, loopPrompt, type LoopPrompt } from "./prompt";
import type { SteerOutcome } from "./steering";
import { toolKind } from "./tool-view";
import { acpUsage, errorText, SessionStream, type StreamPart } from "./updates";

/** The calls a session makes back to the client. */
export interface SessionClient {
    update(sessionId: string, update: SessionUpdate): void;
    requestPermission(params: RequestPermissionRequest, signal: AbortSignal): Promise<RequestPermissionResponse>;
    /** Undefined when the client cannot show forms. */
    elicit?: (params: CreateElicitationRequest) => Promise<CreateElicitationResponse>;
}

export interface AcpSessionInit {
    id: string;
    cwd: string;
    choices: SessionChoices;
    /** The session already exists in loop's store. */
    created: boolean;
    contextWindow: number;
}

interface TurnSummary {
    sessions: { name?: string }[];
}

export class AcpSession {
    readonly id: string;
    readonly cwd: string;
    choices: SessionChoices;
    contextWindow: number;
    private created: boolean;
    private readonly stream: SessionStream;
    private readonly permissions: PermissionPrompts;
    private unwatch: (() => void) | undefined;
    private turnEnded: (() => void) | undefined;
    private cancelled = false;
    private title: string | undefined;

    constructor(
        init: AcpSessionInit,
        private readonly host: LoopHost,
        private readonly client: SessionClient,
    ) {
        this.id = init.id;
        this.cwd = init.cwd;
        this.choices = init.choices;
        this.created = init.created;
        this.contextWindow = init.contextWindow;
        const send = (update: SessionUpdate) => client.update(this.id, update);
        this.stream = new SessionStream(send, {
            cwd: this.cwd,
            contextWindow: () => this.contextWindow,
            sessionUsd: () => this.sessionUsd(),
        });
        this.permissions = new PermissionPrompts({
            sessionId: this.id,
            stream: this.stream,
            request: (params, signal) => client.requestPermission(params, signal),
            answer: (approvalId, decision) => host.call("session.approve", { approvalId, decision }),
        });
    }

    /** Start following the host's stream for this session (it must be open there). */
    follow(): void {
        this.unwatch ??= this.host.watch(this.id, (part) => this.onPart(part));
    }

    async prompt(blocks: readonly ContentBlock[]): Promise<PromptResponse> {
        await this.ensureCreated();
        const prompt = loopPrompt(blocks);
        this.cancelled = false;
        this.stream.beginTurn();
        const ended = new Promise<void>((resolve) => (this.turnEnded = resolve));
        const compact = compactRequest(prompt);
        try {
            if (compact) await this.host.call("session.compact", { sessionId: this.id, ...compact });
            else await this.host.call("session.send", { sessionId: this.id, ...(await this.withSkill(prompt)), ...this.turnChoices() });
        } catch (err) {
            this.turnEnded = undefined;
            if (this.cancelled) return { stopReason: "cancelled" };
            throw RequestError.internalError(undefined, err instanceof Error ? err.message : String(err));
        }
        await ended;
        await this.announceTitle();
        return this.outcome();
    }

    /** Hand a follow-up to the running turn; `promptRequired` when it has to be a prompt of its own. */
    async steer(blocks: readonly ContentBlock[]): Promise<SteerOutcome> {
        const prompt = loopPrompt(blocks);
        if (!this.turnEnded || this.cancelled || compactRequest(prompt)) return "promptRequired";
        const message = { sessionId: this.id, ...(await this.withSkill(prompt)) };
        return (await this.host.call<{ outcome: SteerOutcome }>("session.steer", message)).outcome;
    }

    /** Tell the client which slash commands this session takes. */
    async announceCommands(): Promise<void> {
        const commands = await availableCommands(this.cwd);
        this.client.update(this.id, { sessionUpdate: "available_commands_update", availableCommands: commands });
    }

    cancel(): void {
        this.cancelled = true;
        this.permissions.withdrawAll();
        if (this.created) void this.host.call("session.cancel", { sessionId: this.id }).catch(() => {});
    }

    async close(): Promise<void> {
        if (this.turnEnded) this.cancel();
        this.unwatch?.();
        this.unwatch = undefined;
        await closeSessionMcpServers(this.id);
    }

    /** A typed skill command sends the skill itself, as the terminal does. */
    private async withSkill(prompt: LoopPrompt): Promise<LoopPrompt> {
        const input = await expandSkillCommand(prompt.input, this.cwd);
        return input ? { ...prompt, input } : prompt;
    }

    private turnChoices(): Record<string, unknown> {
        const { modelId, thinking, agent } = this.choices;
        return { model: modelId, thinking, agent };
    }

    private outcome(): PromptResponse {
        const usage = acpUsage(this.stream.usage);
        const stopReason: StopReason = this.cancelled ? "cancelled" : "end_turn";
        if (!this.cancelled && this.stream.error !== undefined) {
            throw RequestError.internalError(undefined, errorText(this.stream.error));
        }
        return { stopReason, ...(usage ? { usage } : {}) };
    }

    /** Write the session to loop's store, under the id the client already holds. */
    private async ensureCreated(): Promise<void> {
        if (this.created) return;
        const { modelId } = this.choices;
        await this.host.call("session.create", {
            sessionId: this.id,
            cwd: this.cwd,
            model: modelId,
            provider: parseModelId(modelId).provider,
        });
        this.created = true;
        this.follow();
    }

    private onPart(part: StreamPart): void {
        switch (part.type) {
            case "approval":
                return void this.permissions.ask(part.data as ApprovalPart);
            case "approval-settled":
                return this.permissions.settled((part.data as { approvalId: string }).approvalId);
            case "ask":
                return void this.answerAsk(part.data as AskPart);
            case "session-running":
                if ((part.data as { running?: boolean }).running === false) this.endTurn();
                return;
            default:
                this.stream.apply(part);
        }
    }

    private endTurn(): void {
        const resolve = this.turnEnded;
        this.turnEnded = undefined;
        resolve?.();
    }

    private async answerAsk(part: AskPart): Promise<void> {
        if (part.toolCallId) this.stream.announceCall(part.toolCallId, "ask", { title: "ask", kind: toolKind("ask") });
        const answers = this.client.elicit
            ? await this.client
                  .elicit(askForm(this.id, part))
                  .then((response) => askAnswers(part.questions, response))
                  .catch(() => declinedAll(part.questions))
            : declinedAll(part.questions);
        await this.host.call("session.answer", { askId: part.askId, answers }).catch(() => {});
    }

    private async sessionUsd(): Promise<number> {
        const cost = await this.host.call<{ usd?: number }>("cost.session", { sessionId: this.id }).catch(() => null);
        return cost?.usd ?? 0;
    }

    /** loop names a session after its first turn; the client hears the name once it changes. */
    private async announceTitle(): Promise<void> {
        const rows = await this.host
            .call<TurnSummary["sessions"]>("session.list", { ids: [this.id], archived: "all" })
            .catch(() => []);
        const name = rows[0]?.name?.trim();
        if (!name || name === this.title) return;
        this.title = name;
        this.client.update(this.id, { sessionUpdate: "session_info_update", title: name });
    }
}
