/**
 * A fake Anthropic Messages endpoint for driving the real `loop acp` process.
 * What it streams depends on the request, so one server plays every scene:
 *
 * - a prompt containing `RUN:<command>` gets a `bash` tool call, and the
 *   request that carries its result gets "ran it";
 * - a prompt containing `MCP:ok` or `MCP:fail` gets a call of the client's own
 *   `check` tool (mock-mcp.mjs), which works or fails;
 * - a prompt containing `ASK` gets an `ask` tool call with one question;
 * - a request whose last message says `STEERED` gets "steered answer", tool
 *   results around it or not;
 * - a prompt containing `PAUSE` streams one word, waits, then ends, so a
 *   message can arrive during a turn's last step;
 * - a prompt containing `SLOW` streams one word, then holds the stream open
 *   until the request is aborted (for cancel);
 * - anything else gets "hello".
 *
 * Every request body is kept, so a test can check what the model was sent.
 */
const enc = new TextEncoder();
const sse = (event: string, data: unknown) => enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

type Frame = [string, unknown];

function messageStart(): Frame {
    return [
        "message_start",
        {
            type: "message_start",
            message: {
                id: "m",
                type: "message",
                role: "assistant",
                model: "fixture",
                content: [],
                stop_reason: null,
                stop_sequence: null,
                usage: { input_tokens: 10, output_tokens: 0 },
            },
        },
    ];
}

function textFrames(text: string): Frame[] {
    return [
        ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
        ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }],
        ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ];
}

function toolFrames(name: string, input: unknown): Frame[] {
    return [
        [
            "content_block_start",
            {
                type: "content_block_start",
                index: 0,
                content_block: { type: "tool_use", id: "toolu_1", name, input: {} },
            },
        ],
        [
            "content_block_delta",
            {
                type: "content_block_delta",
                index: 0,
                delta: { type: "input_json_delta", partial_json: JSON.stringify(input) },
            },
        ],
        ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ];
}

const COLOR_QUESTION = {
    questions: [
        {
            question: "Which colour?",
            header: "Colour",
            options: [
                { label: "red", description: "warm" },
                { label: "blue", description: "cool" },
            ],
        },
    ],
};

function messageEnd(stopReason: "end_turn" | "tool_use"): Frame[] {
    return [
        ["message_delta", { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 3 } }],
        ["message_stop", { type: "message_stop" }],
    ];
}

function stream(frames: Frame[], holdOpen?: AbortSignal): Response {
    const body = new ReadableStream({
        start(c) {
            for (const [event, data] of frames) c.enqueue(sse(event, data));
            if (!holdOpen) return c.close();
            holdOpen.addEventListener("abort", () => c.close(), { once: true });
        },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** Long enough for a client to see the first word and send a message back. */
const PAUSE_MS = 500;

function pausedReply(): Response {
    const body = new ReadableStream({
        async start(c) {
            for (const [event, data] of [messageStart(), ...textFrames("first answer")]) c.enqueue(sse(event, data));
            await Bun.sleep(PAUSE_MS);
            for (const [event, data] of messageEnd("end_turn")) c.enqueue(sse(event, data));
            c.close();
        },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

interface MessagesRequest {
    tools?: unknown[];
    messages: { role: string; content: unknown }[];
}

/** The text of the conversation's last user turn, tool results included. */
function lastUserText(req: MessagesRequest): string {
    return JSON.stringify(req.messages.at(-1)?.content ?? "");
}

function reply(req: MessagesRequest, signal: AbortSignal): Response {
    const last = lastUserText(req);
    const isTurn = Array.isArray(req.tools) && req.tools.length > 0;
    if (isTurn && last.includes("STEERED")) return stream([messageStart(), ...textFrames("steered answer"), ...messageEnd("end_turn")]);
    if (isTurn && last.includes("tool_result")) return stream([messageStart(), ...textFrames("ran it"), ...messageEnd("end_turn")]);
    const run = /RUN:([^"\\]+)/.exec(last);
    if (isTurn && run) return stream([messageStart(), ...toolFrames("bash", { command: run[1] }), ...messageEnd("tool_use")]);
    const check = /MCP:(ok|fail)/.exec(last);
    if (isTurn && check) return stream([messageStart(), ...toolFrames("mcp__mock__check", { fail: check[1] === "fail" }), ...messageEnd("tool_use")]);
    if (isTurn && last.includes("ASK")) return stream([messageStart(), ...toolFrames("ask", COLOR_QUESTION), ...messageEnd("tool_use")]);
    if (isTurn && last.includes("PAUSE")) return pausedReply();
    if (isTurn && last.includes("SLOW")) return stream([messageStart(), ...textFrames("thinking…")], signal);
    return stream([messageStart(), ...textFrames("hello"), ...messageEnd("end_turn")]);
}

export function startFakeModel() {
    const requests: MessagesRequest[] = [];
    const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        fetch: async (req) => {
            if (new URL(req.url).pathname.endsWith("/models")) {
                return Response.json({ data: [{ id: "fixture", type: "model" }] });
            }
            const body = (await req.json()) as MessagesRequest;
            requests.push(body);
            return reply(body, req.signal);
        },
    });
    return { url: `http://127.0.0.1:${server.port}/v1`, requests, stop: () => server.stop(true) };
}
