/**
 * Messages the user sends while a turn runs, taken into that turn.
 *
 * A turn is given an inbox. Whatever is in it when the next step is prepared
 * goes to the model with that step, saved as an ordinary user message behind
 * the step before it. What arrives after the last step was prepared stays in
 * the inbox: whoever started the turn runs it as the next one (rpc/server/turns.ts).
 */
import type { ModelMessage } from "ai";
import type { ModelInfo } from "../../types";
import { generateEntryId } from "../../sessions";
import type { Entry } from "../../types";
import type { TurnEmitter } from "../events";
import { promptMessage, type SentPrompt } from "./messages";
import { attachmentsOf, checkPrompt, type TurnAttachments } from "./opening";
import type { StepPersister } from "./step-persistence";
import type { RunTurnOptions } from "./types";

export class SteeringInbox {
    private waiting: string[] = [];

    add(input: string): void {
        this.waiting.push(input);
    }

    takeAll(): string[] {
        return this.waiting.splice(0);
    }
}

interface Announcement {
    id: string;
    input: string;
    ts: number;
    images: TurnAttachments["images"];
}

/** One turn's side of its inbox: messages to the model now, news of them to clients at the step's start. */
export class SteeringIntake {
    private unannounced: Announcement[] = [];

    constructor(
        private readonly opts: RunTurnOptions,
        private readonly inbox: SteeringInbox,
        private readonly modelInfo: ModelInfo | undefined,
        private readonly persister: StepPersister,
        /** The turn's prompts; a rebuilt stream needs a steered one's images too. */
        private readonly sent: SentPrompt[],
    ) {}

    /** What the next step should read, each message past the same gates as a prompt. */
    async take(): Promise<ModelMessage[]> {
        const messages: ModelMessage[] = [];
        for (const input of this.inbox.takeAll()) {
            const gate = await checkPrompt({ ...this.opts, userInput: input });
            if (gate.refusal) {
                this.opts.emitter.emit("hook-message", gate.refusal);
                continue;
            }
            messages.push(this.accept(input, gate.additionalContext ?? ""));
        }
        return messages;
    }

    /**
     * Tell clients what the step now starting was given. Not when it was
     * taken: the stream is read behind the model, so the step before may
     * still be on its way to them.
     */
    announce(): void {
        const emitter: TurnEmitter = this.opts.emitter;
        for (const { id, input, ts, images } of this.unannounced.splice(0)) {
            emitter.emit("user-message", { id, text: input, ts });
            if (images.length > 0) {
                emitter.emit(
                    "attached-images",
                    images.map((image) => image.path),
                );
            }
        }
    }

    private accept(input: string, injected: string): ModelMessage {
        const { session, cwd, modelId } = this.opts;
        const attachments = attachmentsOf(input, cwd, modelId, this.modelInfo);
        const prompt: SentPrompt = { input, attachments, injected };
        this.sent.push(prompt);
        const id = generateEntryId((candidate) => session.getEntry(candidate) !== undefined);
        const entry: Entry = { type: "message", id, ts: Date.now(), role: "user", content: input };
        void this.persister.enqueue(() => session.append(entry), "steered message persistence");
        this.unannounced.push({ id, input, ts: entry.ts, images: attachments.images });
        return promptMessage(prompt);
    }
}
