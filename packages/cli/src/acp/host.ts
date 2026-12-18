/**
 * What the ACP layer runs sessions on: loop's own RPC host, in this process —
 * the engine the desktop app drives over `loop rpc`. Turns, approvals,
 * questions, compaction and thread teams all happen there; ACP only
 * translates. Kept to a small interface so the layer can be driven by a fake.
 */
import { RpcServer } from "@notshekhar/loop-core";
import type { StreamPart } from "./updates";

export interface LoopHost {
    /** Run one of loop's RPC methods (`session.send`, `session.compact`, …). */
    call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
    /** Follow an open session's event stream; returns the unsubscribe. */
    watch(sessionId: string, listener: (part: StreamPart) => void): () => void;
    /** Abort every turn and kill everything bash started. */
    dispose(): void;
}

export function inProcessHost(version: string): LoopHost {
    // Questions and approvals are put to whoever watches the session — the
    // ACP layer. `ui` stays off: an ACP client has no surface for it.
    const server = new RpcServer({ version, askBridge: true, approvalBridge: true });
    return {
        call: <T>(method: string, params: Record<string, unknown> = {}) => server.call(method, params) as Promise<T>,
        watch: (sessionId, listener) => server.watch(sessionId, listener),
        dispose: () => void server.dispose(),
    };
}
