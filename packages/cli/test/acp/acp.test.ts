/**
 * `loop acp` end to end: the real process, a fake model, the ACP SDK's client.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { allowOnce, fakeHome, MODEL, withLoopAcp, type FakeHome } from "./acp-process";
import { startFakeModel } from "./fake-model";

const model = startFakeModel();
afterAll(() => model.stop());

let home: FakeHome;
afterEach(() => home?.remove());

const text = (t: string) => [{ type: "text" as const, text: t }];

describe("loop acp", () => {
    test("a new session streams the reply, reports usage, and is written only once prompted", async () => {
        home = fakeHome(model.url);
        await withLoopAcp(home, async (agent, seen) => {
            const created = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
            const modelOption = created.configOptions?.find((o) => o.category === "model");
            expect(modelOption).toMatchObject({ type: "select", currentValue: MODEL });
            expect(created.configOptions?.map((o) => o.category)).toEqual(["model", "thought_level", "mode"]);

            // fx opens sessions just to read the model list: those must not be saved.
            expect((await agent.request("session/list", {})).sessions).toEqual([]);

            const done = await agent.request("session/prompt", { sessionId: created.sessionId, prompt: text("hi") });
            expect(done.stopReason).toBe("end_turn");
            expect(done.usage).toMatchObject({ inputTokens: 10, outputTokens: 3 });

            const chunks = seen.of(created.sessionId, "agent_message_chunk");
            expect(chunks.map((c) => (c.content as { text: string }).text).join("")).toBe("hello");
            const usage = seen.of(created.sessionId, "usage_update").at(-1);
            expect(usage).toMatchObject({ size: 100000, cost: { currency: "USD" } });

            const listed = await agent.request("session/list", {});
            expect(listed.sessions.map((s) => s.sessionId)).toEqual([created.sessionId]);
        });
    }, 30_000);

    test("a tool call runs after the client allows it, drawn with loop's own name, kind and output", async () => {
        home = fakeHome(model.url, { bashApprove: true });
        await withLoopAcp(
            home,
            async (agent, seen) => {
                const { sessionId } = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
                const done = await agent.request("session/prompt", { sessionId, prompt: text("RUN:echo acp-ok") });
                expect(done.stopReason).toBe("end_turn");

                const [asked] = seen.permissions;
                expect(asked?.options.map((o) => o.optionId)).toEqual(["once", "always", "never", "deny"]);
                const call = seen.of(sessionId, "tool_call").find((c) => c.toolCallId === asked?.toolCall.toolCallId);
                expect(call).toMatchObject({ kind: "execute" });
                const settled = seen.of(sessionId, "tool_call_update").filter((u) => u.toolCallId === call?.toolCallId);
                expect(settled.at(-1)).toMatchObject({ status: "completed" });
                expect(String(settled.at(-1)?.rawOutput)).toContain("acp-ok");
                expect(settled.find((u) => u.rawInput)?.rawInput).toEqual({ command: "echo acp-ok" });
                expect(settled.find((u) => u.title)?.title).toBe("echo acp-ok");
            },
            { permission: allowOnce },
        );
    }, 30_000);

    test("a session resumes in a new process without replay, and continues its conversation", async () => {
        home = fakeHome(model.url);
        const sessionId = await withLoopAcp(home, async (agent) => {
            const { sessionId } = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
            await agent.request("session/prompt", { sessionId, prompt: text("remember PINEAPPLE") });
            return sessionId;
        });
        await withLoopAcp(home, async (agent, seen) => {
            const resumed = await agent.request("session/resume", { sessionId, cwd: home.project, mcpServers: [] });
            expect(resumed.configOptions?.find((o) => o.category === "model")?.currentValue).toBe(MODEL);
            expect(seen.updates.filter((n) => n.update.sessionUpdate.endsWith("message_chunk"))).toEqual([]);

            model.requests.length = 0;
            const done = await agent.request("session/prompt", { sessionId, prompt: text("what did I say?") });
            expect(done.stopReason).toBe("end_turn");
            const turn = model.requests.find((r) => (r.tools?.length ?? 0) > 0);
            expect(JSON.stringify(turn?.messages)).toContain("PINEAPPLE");
        });
    }, 30_000);

    test("session/load replays the conversation before it answers", async () => {
        home = fakeHome(model.url);
        const sessionId = await withLoopAcp(home, async (agent) => {
            const { sessionId } = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
            await agent.request("session/prompt", { sessionId, prompt: text("hi there") });
            return sessionId;
        });
        await withLoopAcp(home, async (agent, seen) => {
            await agent.request("session/load", { sessionId, cwd: home.project, mcpServers: [] });
            const said = (kind: "user_message_chunk" | "agent_message_chunk") =>
                seen.of(sessionId, kind).map((c) => (c.content as { text: string }).text);
            expect(said("user_message_chunk")).toEqual(["hi there"]);
            expect(said("agent_message_chunk")).toEqual(["hello"]);
        });
    }, 30_000);

    test("session/cancel stops a running turn and the prompt ends cancelled", async () => {
        home = fakeHome(model.url);
        await withLoopAcp(home, async (agent, seen) => {
            const { sessionId } = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
            const running = agent.request("session/prompt", { sessionId, prompt: text("SLOW please") });
            while (seen.of(sessionId, "agent_message_chunk").length === 0) await Bun.sleep(20);
            await agent.notify("session/cancel", { sessionId });
            expect((await running).stopReason).toBe("cancelled");
        });
    }, 30_000);

    test("/compact compacts the conversation and reports it", async () => {
        home = fakeHome(model.url);
        await withLoopAcp(home, async (agent, seen) => {
            const { sessionId } = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
            await agent.request("session/prompt", { sessionId, prompt: text("hi") });
            const done = await agent.request("session/prompt", { sessionId, prompt: text("/compact") });
            expect(done.stopReason).toBe("end_turn");
            const states = seen.of(sessionId, "compaction_update").map((u) => u.status);
            expect(states).toEqual(["in_progress", "completed"]);
        });
    }, 30_000);

    test("the ask tool becomes a form, and the answer reaches the model", async () => {
        home = fakeHome(model.url, { askUser: true });
        await withLoopAcp(
            home,
            async (agent, seen) => {
                const { sessionId } = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
                model.requests.length = 0;
                const done = await agent.request("session/prompt", { sessionId, prompt: text("ASK me") });
                expect(done.stopReason).toBe("end_turn");
                const [form] = seen.forms;
                expect(form).toMatchObject({ mode: "form", sessionId, toolCallId: "toolu_1", message: "Which colour?" });
                expect(seen.of(sessionId, "tool_call").map((c) => c.toolCallId)).toContain("toolu_1");
                const followUp = model.requests.find((r) => JSON.stringify(r.messages.at(-1)).includes("tool_result"));
                expect(JSON.stringify(followUp?.messages.at(-1))).toContain("blue");
            },
            { elicit: () => ({ action: "accept", content: { question_0: "blue" } }) },
        );
    }, 30_000);

    test("skills are offered as commands, and typing one sends the skill", async () => {
        home = fakeHome(model.url);
        const skillDir = join(home.project, ".loop", "skills", "greet");
        mkdirSync(skillDir, { recursive: true });
        writeFileSync(join(skillDir, "SKILL.md"), "---\nname: greet\ndescription: Say hello nicely\n---\nAlways greet in CAPITALS.\n");
        await withLoopAcp(home, async (agent, seen) => {
            const { sessionId } = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
            while (seen.of(sessionId, "available_commands_update").length === 0) await Bun.sleep(20);
            const [offered] = seen.of(sessionId, "available_commands_update");
            expect(offered?.availableCommands.map((c) => c.name)).toEqual(["compact", "greet"]);

            model.requests.length = 0;
            await agent.request("session/prompt", { sessionId, prompt: text("/greet the team") });
            const sent = JSON.stringify(model.requests.find((r) => (r.tools?.length ?? 0) > 0)?.messages.at(-1));
            expect(sent).toContain('<skill name=\\"greet\\"');
            expect(sent).toContain("Always greet in CAPITALS.");
            expect(sent).toContain("the team");
        });
    }, 30_000);

    test("config options change the session's thinking level and refuse what does not exist", async () => {
        home = fakeHome(model.url);
        await withLoopAcp(home, async (agent) => {
            const { sessionId } = await agent.request("session/new", { cwd: home.project, mcpServers: [] });
            const set = await agent.request("session/set_config_option", { sessionId, configId: "effort", value: "high" });
            expect(set.configOptions.find((o) => o.id === "effort")?.currentValue).toBe("high");
            await expect(
                agent.request("session/set_config_option", { sessionId, configId: "model", value: "nope/model" }),
            ).rejects.toThrow("Model not available");
        });
    }, 30_000);
});
