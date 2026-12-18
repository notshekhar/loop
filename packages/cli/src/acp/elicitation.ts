/**
 * loop's `ask` tool, put to the ACP client as a form (`elicitation/create`).
 *
 * Each question is one field: a single choice (`oneOf`) or several
 * (`array` of `anyOf`), plus a `<field>_custom` text field for an answer that
 * is none of the options — the convention fx's form renderer reads, and the
 * one Claude's and opencode's adapters use. A client that cannot show forms
 * gets nothing: every question is declined, and the tool tells the model to
 * carry on without an answer.
 */
import type {
    CreateElicitationRequest,
    CreateElicitationResponse,
    ElicitationPropertySchema,
} from "@agentclientprotocol/sdk/unstable";
import type { AskAnswer, AskQuestion } from "@notshekhar/loop-core";

/** An `ask` part, as the RPC host broadcasts it. */
export interface AskPart {
    askId: string;
    questions: AskQuestion[];
    /** The ask call itself, so the client shows the form on it. */
    toolCallId?: string;
}

const field = (index: number) => `question_${index}`;
const customField = (index: number) => `${field(index)}_custom`;

function choiceSchema(question: AskQuestion): ElicitationPropertySchema {
    const options = question.options.map((o) => ({ const: o.label, title: o.label, description: o.description }));
    return question.multiSelect
        ? { type: "array", title: question.header, description: question.question, items: { anyOf: options } }
        : { type: "string", title: question.header, description: question.question, oneOf: options };
}

/** The form for `questions`; nothing is required, so any question can be skipped. */
export function askForm(sessionId: string, part: AskPart): CreateElicitationRequest {
    const properties: Record<string, ElicitationPropertySchema> = {};
    part.questions.forEach((question, index) => {
        properties[field(index)] = choiceSchema(question);
        properties[customField(index)] = { type: "string", title: "Other", description: "Type your own answer" };
    });
    return {
        mode: "form",
        sessionId,
        ...(part.toolCallId ? { toolCallId: part.toolCallId } : {}),
        message: part.questions.length === 1 ? part.questions[0]!.question : "The agent has a few questions",
        requestedSchema: { type: "object", properties, required: [] },
    };
}

function picked(value: unknown): string[] {
    if (typeof value === "string" && value) return [value];
    if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string" && v !== "");
    return [];
}

/** The client's reply as the ask tool's answers, index-aligned with the questions. */
export function askAnswers(questions: readonly AskQuestion[], response: CreateElicitationResponse): AskAnswer[] {
    const content = response.action === "accept" ? ((response.content ?? {}) as Record<string, unknown>) : {};
    return questions.map((_, index): AskAnswer => {
        const custom = content[customField(index)];
        if (typeof custom === "string" && custom.trim()) return { answers: [custom.trim()], custom: true };
        const answers = picked(content[field(index)]);
        return answers.length ? { answers } : { answers: [], declined: true };
    });
}

export function declinedAll(questions: readonly AskQuestion[]): AskAnswer[] {
    return questions.map(() => ({ answers: [], declined: true }));
}
