/**
 * loop's approval prompts (bash, file access, plan mode), asked through the
 * ACP client.
 *
 * loop's own allow/ask/deny rules still decide WHETHER to ask; the RPC host
 * puts the question on the session's stream as an `approval` part, and this
 * only carries it to the client and the answer back. The choices are loop's
 * own (the terminal shows the same ones), so "always" and "never" are
 * remembered by loop exactly as in the TUI.
 */
import { isAbsolute, resolve } from "node:path";
import type {
    PermissionOption,
    PermissionOptionKind,
    RequestPermissionRequest,
    RequestPermissionResponse,
    ToolCall,
    ToolCallUpdate,
} from "@agentclientprotocol/sdk/unstable";
import { describeToolCall } from "./tool-view";
import type { SessionStream } from "./updates";

type Decision = "once" | "always" | "never" | "deny";

/** An `approval` part, as the RPC host broadcasts it. */
export interface ApprovalPart {
    approvalId: string;
    kind: "bash" | "path" | "plan" | "exit-plan";
    command: string;
    cwd: string;
    patterns: string[];
    title?: string;
    /** The model's call this prompt gates (bash and file prompts). */
    toolCallId?: string;
    choices: { decision: Decision; label: string; description: string }[];
}

export interface PermissionDeps {
    sessionId: string;
    stream: SessionStream;
    request(params: RequestPermissionRequest, signal: AbortSignal): Promise<RequestPermissionResponse>;
    answer(approvalId: string, decision: Decision): Promise<unknown>;
}

const KIND: Record<Decision, PermissionOptionKind> = {
    once: "allow_once",
    always: "allow_always",
    deny: "reject_once",
    never: "reject_always",
};

function options(part: ApprovalPart): PermissionOption[] {
    return part.choices.map((c) => ({ optionId: c.decision, name: c.label, kind: KIND[c.decision] }));
}

/** What the client shows for a gated call it has not seen yet; its own parts fill in the rest. */
function gatedCallView(part: ApprovalPart): Omit<ToolCall, "toolCallId" | "status"> {
    if (part.kind === "bash") {
        const { title, kind, rawInput } = describeToolCall("bash", { command: part.command }, part.cwd);
        return { title, kind, rawInput };
    }
    const path = isAbsolute(part.command) ? part.command : resolve(part.cwd, part.command);
    return { title: part.command, kind: "other", locations: [{ path }] };
}

/**
 * The call the client shows this prompt on. Bash and file prompts name their
 * call; plan mode in or out has none, so it gets one of its own.
 */
function toolCallFor(stream: SessionStream, part: ApprovalPart): ToolCallUpdate {
    if (part.toolCallId) {
        stream.announceCall(part.toolCallId, part.kind === "bash" ? "bash" : "", gatedCallView(part));
        return { toolCallId: part.toolCallId };
    }
    return {
        toolCallId: `loop-${part.approvalId}`,
        title: part.title ?? "Plan mode",
        kind: "switch_mode",
        status: "pending",
        rawInput: { command: part.command, cwd: part.cwd },
    };
}

function decisionOf(response: RequestPermissionResponse): Decision {
    if (response.outcome.outcome !== "selected") return "deny";
    const id = response.outcome.optionId;
    return id in KIND ? (id as Decision) : "deny";
}

/** The prompts this session has open with the client, so a settled one can be withdrawn. */
export class PermissionPrompts {
    private readonly open = new Map<string, AbortController>();

    constructor(private readonly deps: PermissionDeps) {}

    /** Ask the client; whatever goes wrong on the way is a deny, never a hang. */
    async ask(part: ApprovalPart): Promise<void> {
        const abort = new AbortController();
        this.open.set(part.approvalId, abort);
        const decision = await this.deps
            .request(
                { sessionId: this.deps.sessionId, toolCall: toolCallFor(this.deps.stream, part), options: options(part) },
                abort.signal,
            )
            .then(decisionOf, () => "deny" as const);
        this.open.delete(part.approvalId);
        if (!abort.signal.aborted) await this.deps.answer(part.approvalId, decision).catch(() => {});
    }

    /** The turn answered it some other way (aborted, or another client): withdraw the question. */
    settled(approvalId: string): void {
        this.open.get(approvalId)?.abort();
        this.open.delete(approvalId);
    }

    withdrawAll(): void {
        for (const abort of this.open.values()) abort.abort();
        this.open.clear();
    }
}
