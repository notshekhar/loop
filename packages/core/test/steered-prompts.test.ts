/**
 * The model-bound messages when a turn's stream is rebuilt after a message was
 * steered into it: each prompt keeps its own images and hook context, though
 * the steered one is the last user message by then.
 */
import { describe, expect, test } from "bun:test";
import { createMessageBuilder, type SentPrompt } from "../src/agent/turn/messages";
import type { Session } from "../src/sessions";
import type { Entry } from "../src/types";

const user = (content: string): Entry => ({ type: "message", ts: 1, role: "user", content });
const sent = (input: string, image: string, injected: string): SentPrompt => ({
    input,
    injected,
    attachments: { images: [{ data: Buffer.from(image), mediaType: "image/png", path: `/${image}.png` }], textWithoutPaths: input },
});

describe("rebuilding a steered turn", () => {
    test("each prompt gets its own decorations, and earlier turns none", () => {
        const branch = [user("go"), { type: "message", ts: 2, role: "assistant", content: "done" } as Entry, user("go"), user("also this")];
        const session = { getBranch: () => branch } as unknown as Session;
        const messages = createMessageBuilder(session, [sent("go", "first", "ctx-1"), sent("also this", "second", "ctx-2")])();
        expect(messages[0]).toEqual({ role: "user", content: "go" });
        expect(JSON.stringify(messages[2])).toContain("ctx-1");
        expect(messages[2]?.content).toContainEqual({ type: "file", data: Buffer.from("first"), mediaType: "image/png" });
        expect(JSON.stringify(messages[3])).toContain("ctx-2");
        expect(messages[3]?.content).toContainEqual({ type: "file", data: Buffer.from("second"), mediaType: "image/png" });
    });
});
