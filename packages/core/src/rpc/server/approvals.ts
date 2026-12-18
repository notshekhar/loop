/**
 * Approval prompts (bash commands, file access, plan mode), put to RPC clients — the desktop and web apps — and answered by
 * `session.approve`. The twin of asks.ts.
 *
 * The request carries the choices to offer (approvalChoices), so a client
 * shows exactly the terminal's answers, and the decision comes back as one of
 * them. What "always"/"never" remember is saved by whoever asked (the bash
 * gate), not here.
 */
import { currentSessionId } from "../../host/session-scope";
import {
    approvalChoices,
    type BashApprovalBridge,
    type BashApprovalDecision,
    type BashApprovalRequest,
} from "../../tools/approval-bridge";
import { broadcast } from "./event-stream";
import type { SessionContexts } from "./session-contexts";

const DECISIONS: ReadonlySet<string> = new Set<BashApprovalDecision>(["once", "always", "never", "deny"]);

export class ApprovalRelay implements BashApprovalBridge {
    /** approvalId -> the tool call waiting on `session.approve`. */
    private pending = new Map<string, (decision: BashApprovalDecision) => void>();
    private nextId = 1;

    constructor(private readonly contexts: SessionContexts) {}

    /**
     * Ask whichever client is watching this session. Refusing is the safe
     * default: no session, nobody watching, or the turn aborted all resolve
     * as "deny" instead of hanging the turn on an answer that can't come.
     */
    confirm(req: BashApprovalRequest, opts?: { signal?: AbortSignal }): Promise<BashApprovalDecision> {
        const sessionId = currentSessionId();
        const ctx = sessionId ? this.contexts.get(sessionId) : undefined;
        if (!sessionId || !ctx || ctx.subscribers.size === 0 || opts?.signal?.aborted) return Promise.resolve("deny");

        const approvalId = `approval-${this.nextId++}`;
        return new Promise<BashApprovalDecision>((resolve) => {
            const finish = (decision: BashApprovalDecision) => {
                if (!this.pending.delete(approvalId)) return;
                opts?.signal?.removeEventListener("abort", onAbort);
                // Every other window showing the prompt takes it down.
                broadcast(sessionId, ctx, { type: "approval-settled", data: { approvalId, decision } });
                resolve(decision);
            };
            const onAbort = () => finish("deny");
            opts?.signal?.addEventListener("abort", onAbort, { once: true });
            this.pending.set(approvalId, finish);
            broadcast(sessionId, ctx, { type: "approval", data: approvalEvent(approvalId, req) });
        });
    }

    /**
     * `session.approve`: `{ approvalId, decision }`. An unknown id means the
     * turn moved on (aborted, or another client answered); an unknown
     * decision is refused rather than guessed.
     */
    approve(params: Record<string, unknown>): { ok: boolean; approvalId: string } {
        const approvalId = String(params.approvalId ?? "");
        const resolve = this.pending.get(approvalId);
        const decision = String(params.decision ?? "");
        if (!resolve || !DECISIONS.has(decision)) return { ok: false, approvalId };
        resolve(decision as BashApprovalDecision);
        return { ok: true, approvalId };
    }
}

/** The `approval` event's payload: the request, and the answers to offer. */
export function approvalEvent(approvalId: string, req: BashApprovalRequest) {
    return {
        approvalId,
        kind: req.kind ?? "bash",
        command: req.command,
        cwd: req.cwd,
        patterns: req.patterns,
        ...(req.title ? { title: req.title } : {}),
        ...(req.toolCallId ? { toolCallId: req.toolCallId } : {}),
        choices: approvalChoices(req),
    };
}
