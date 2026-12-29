/**
 * ACP's steering extension: a message for the turn that is running
 * (`_session/steering`, advertised in `initialize._meta.steering`). fx/oren
 * and other clients send it for anything typed mid-turn.
 *
 * loop never starts a turn from one. An idle session answers
 * `promptRequired`, so every turn is one the client prompted and follows.
 */
import { RequestError, type ContentBlock } from "@agentclientprotocol/sdk/unstable";

export const STEER_METHOD = "_session/steering";

/** What became of a steered message. */
export type SteerOutcome = "injected" | "promptRequired";

export interface SteerRequest {
    sessionId: string;
    prompt: ContentBlock[];
}

/** The SDK validates only the methods it knows; an extension's params are checked here. */
export function parseSteerRequest(params: unknown): SteerRequest {
    const { sessionId, prompt } = (params ?? {}) as Partial<SteerRequest>;
    if (typeof sessionId !== "string" || !Array.isArray(prompt)) {
        throw RequestError.invalidParams(undefined, `${STEER_METHOD} needs a sessionId and a prompt`);
    }
    return { sessionId, prompt };
}
