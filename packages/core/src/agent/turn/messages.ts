import type { ModelMessage } from "ai";
import type { Session } from "../../sessions";
import { toModelMessages } from "../model-messages";
import type { TurnAttachments } from "./opening";

type UserPart = { type: "text"; text: string } | { type: "file"; data: Buffer; mediaType: string };

/** A user message as sent: what the transcript keeps, and the decorations it never does. */
export interface SentPrompt {
    /** Verbatim, as saved. */
    input: string;
    attachments: TurnAttachments;
    /** Hook + extension context. */
    injected: string;
}

/** The model-bound copy of a prompt. */
export function promptMessage({ input, attachments, injected }: SentPrompt): ModelMessage {
    const message: ModelMessage =
        attachments.images.length > 0 ? withImages(attachments) : { role: "user", content: input };
    return injected ? withHookContext(message, injected) : message;
}

/**
 * The model-bound message array: the session's transcript, with this turn's
 * prompts — the one that opened it, then any steered in — decorated.
 *
 * A function rather than a value because a resumed stream has to rebuild it —
 * the completed steps of the failed attempt are in the session by then, and
 * the decorations must land on the same messages they did the first time, or
 * the prompt-cache prefix moves. So each prompt is found by its text, newest
 * first: a message steered in, or team mail, may be the last one by now.
 */
export function createMessageBuilder(session: Session, sent: readonly SentPrompt[]): () => ModelMessage[] {
    return () => {
        const messages = toModelMessages(session);
        let end = messages.length;
        for (const prompt of sent.toReversed()) {
            const at = lastIndexOfPrompt(messages, prompt.input, end);
            if (at < 0) continue;
            messages[at] = promptMessage(prompt);
            end = at;
        }
        return messages;
    };
}

function lastIndexOfPrompt(messages: readonly ModelMessage[], input: string, end: number): number {
    for (let i = end - 1; i >= 0; i--) {
        if (messages[i].role === "user" && messages[i].content === input) return i;
    }
    return -1;
}

/**
 * A user message as a multipart array so vision models see the image.
 * AI SDK v6+ attachment shape: a `file` part with the bytes as `data` and an
 * IANA `mediaType` (the older `image` part is deprecated).
 */
function withImages({ images, textWithoutPaths }: TurnAttachments): ModelMessage {
    const parts: UserPart[] = [];
    if (textWithoutPaths) parts.push({ type: "text", text: textWithoutPaths });
    for (const img of images) parts.push({ type: "file", data: img.data, mediaType: img.mediaType });
    return { role: "user", content: parts as never };
}

/**
 * Hook-injected context rides only the model-bound copy, never the
 * transcript, and only a message of the running turn — an earlier one would
 * rewrite history and bust the prompt-cache prefix.
 */
function withHookContext(message: ModelMessage, injected: string): ModelMessage {
    const block = `<hook-context>\n${injected}\n</hook-context>`;
    if (typeof message.content === "string") return { role: "user", content: `${message.content}\n\n${block}` };
    if (Array.isArray(message.content)) {
        return { role: "user", content: [...message.content, { type: "text", text: block }] as never };
    }
    return message;
}
