import { describe, expect, test } from "bun:test";
import { buildBranchMap, type Session, SessionManager } from "../src/sessions";
import type { Entry } from "../src/types";
import { useTempSessionDb } from "./helpers/temp-db";

useTempSessionDb();

const say = async (session: Session, role: "user" | "assistant", content: string): Promise<string> => {
    const entry = { type: "message", role, content, ts: Date.now() } as Entry;
    await session.append(entry);
    return entry.id!;
};

async function conversation() {
    const manager = new SessionManager();
    const session = await manager.create({ cwd: "/w", provider: "anthropic", model: "anthropic/x" });
    const one = await say(session, "user", "one");
    const oneReply = await say(session, "assistant", "reply one");
    const two = await say(session, "user", "two");
    const twoReply = await say(session, "assistant", "reply two");
    return { manager, session, one, oneReply, two, twoReply };
}

describe("buildBranchMap", () => {
    test("a straight conversation has one version of each prompt, and each turn ends at its reply", async () => {
        const { session, one, oneReply, two, twoReply } = await conversation();
        const map = buildBranchMap(session);
        expect(map.prompts.map((p) => [p.id, p.endId, p.versions.length])).toEqual([
            [one, oneReply, 1],
            [two, twoReply, 1],
        ]);
        expect(map).toMatchObject({ forks: [], forkedFrom: null });
    });

    test("a prompt asked differently has two versions, each leading to where it got to", async () => {
        const { session, oneReply, two } = await conversation();
        // A rename lands on the first branch; the versions must still be siblings.
        await session.setName("a title");
        const twoLeaf = session.getLeafId();
        session.branch(oneReply);
        await session.setName("another title");
        const other = await say(session, "user", "two, differently");
        const otherReply = await say(session, "assistant", "reply");

        const prompt = buildBranchMap(session).prompts.at(-1)!;
        expect(prompt.id).toBe(other);
        expect(prompt.versions).toEqual([
            { entryId: two, leafId: twoLeaf!, text: "two" },
            { entryId: other, leafId: otherReply, text: "two, differently" },
        ]);
        session.branch(twoLeaf!);
        expect(buildBranchMap(session).prompts.at(-1)!.id).toBe(two);
    });

    test("a fork and its original find each other, at the turn they parted after", async () => {
        const { manager, session, one, oneReply } = await conversation();
        await session.setName("original");
        const fork = manager.forkAtEntry(session, oneReply);
        await say(fork, "user", "another way");

        expect(buildBranchMap(session).forks).toMatchObject([
            { sessionId: fork.id, promptId: one, label: "another way" },
        ]);
        expect(buildBranchMap(fork).forkedFrom).toEqual({ sessionId: session.id, title: "original" });
        manager.delete(session.id);
        expect(buildBranchMap(fork).forkedFrom).toBeNull();
    });
});
