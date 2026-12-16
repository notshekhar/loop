/**
 * Other agents' chats as loop sessions: finding them in every folder, where
 * they open, and that the session made is tied to a copy of the agent's own.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(mkdtempSync(join(tmpdir(), "chat-library-")));
const actualBrand = await import("../src/brand");
mock.module("../src/brand", () => ({ ...actualBrand, getConfigDir: () => join(root, ".loop") }));

const { importLibraryChat, listLibraryChats } = await import("../src/chat-library");
const { claudeProjectFolder } = await import("../src/extensions/builtin/chat-import/claude-code");
const { getSessionLink, linkNativeSession } = await import("../src/providers/native-agents/shared");
const { SessionManager } = await import("../src/sessions");
const { useTempSessionDb } = await import("./helpers/temp-db");

useTempSessionDb();

const AT = "2026-11-01T10:00:00Z";
let home = "";
let project = "";

function claudeChat(id: string, cwd: string, prompt = "hello there") {
    const dir = join(home, ".claude", "projects", claudeProjectFolder(cwd));
    mkdirSync(dir, { recursive: true });
    const records = [
        { type: "user", uuid: "u1", parentUuid: null, cwd, timestamp: AT, message: { role: "user", content: prompt } },
        {
            type: "assistant",
            uuid: "a1",
            parentUuid: "u1",
            cwd,
            timestamp: AT,
            message: {
                id: "m1",
                role: "assistant",
                model: "claude-sonnet-4-5",
                content: [{ type: "text", text: "hi" }],
            },
        },
    ];
    writeFileSync(join(dir, `${id}.jsonl`), records.map((r) => JSON.stringify(r)).join("\n"));
}

beforeEach(() => {
    home = mkdtempSync(join(root, "home-"));
    project = mkdtempSync(join(root, "project-"));
    process.env.LOOP_IMPORT_HOME = home;
});
afterEach(() => {
    delete process.env.LOOP_IMPORT_HOME;
    rmSync(home, { recursive: true, force: true });
});

describe("the chat library", () => {
    test("lists chats from every folder and says which folders are gone", () => {
        claudeChat("here", project);
        claudeChat("gone", join(root, "deleted"));
        const chats = listLibraryChats([]);
        expect(chats.map((c) => [c.id, c.cwd, c.folderExists]).sort()).toEqual([
            ["gone", join(root, "deleted"), false],
            ["here", project, true],
        ]);
    });

    test("an import works in the chat's folder and continues a copy of the agent's session", async () => {
        claudeChat("chat-1", project);
        const manager = new SessionManager();
        const imported = await importLibraryChat(manager, { source: "claude-code", id: "chat-1" });
        expect(imported).toMatchObject({ cwd: project, created: true });

        const session = await manager.open(imported.sessionId);
        const prompt = session.getBranch().find((e) => e.type === "message" && e.role === "user")!;
        expect(getSessionLink("claude-code", session.id)).toMatchObject({
            nativeId: "chat-1",
            seen: 1,
            fork: true,
            lastPromptId: prompt.id,
        });
    });

    test("importing it again opens the same session, unless its newer messages are asked for", async () => {
        claudeChat("chat-1", project);
        const manager = new SessionManager();
        const request = { source: "claude-code", id: "chat-1" };
        const first = await importLibraryChat(manager, request);
        expect(await importLibraryChat(manager, request)).toMatchObject({ sessionId: first.sessionId, created: false });
        expect(listLibraryChats([])[0]).toMatchObject({ sessionId: first.sessionId });

        const second = await importLibraryChat(manager, { ...request, again: true });
        expect(second.created).toBe(true);
        expect(second.sessionId).not.toBe(first.sessionId);
    });

    test("a chat whose folder is gone opens in the folder given, without the agent's session", async () => {
        claudeChat("gone", join(root, "deleted"));
        const manager = new SessionManager();
        const request = { source: "claude-code", id: "gone" };
        await expect(importLibraryChat(manager, request)).rejects.toThrow("is gone");
        const imported = await importLibraryChat(manager, { ...request, cwd: project });
        expect(imported.cwd).toBe(project);
        expect(getSessionLink("claude-code", imported.sessionId)).toBeUndefined();
    });

    test("the agent sessions loop itself runs are not listed", () => {
        claudeChat("loops-own", project);
        const ctx = { loopSessionId: "s1", cwd: project, planMode: false, approvals: false };
        linkNativeSession("claude-code", ctx, "loops-own", 1);
        expect(listLibraryChats([])).toEqual([]);
    });
});
