import { describe, expect, it } from "vite-plus/test";

import { type LibraryChat, matchesChatQuery } from "../../loop/chatLibrary";
import { groupChatsByFolder } from "./importSessions.logic";

const chat = (id: string, cwd?: string, folderExists = cwd !== undefined): LibraryChat => ({
  source: "claude-code",
  sourceLabel: "Claude Code",
  id,
  title: `Chat ${id}`,
  updatedAt: 0,
  folderExists,
  hasNewer: false,
  ...(cwd ? { cwd } : {}),
});

describe("groupChatsByFolder", () => {
  it("keeps the order chats came in and puts the ones with no folder last", () => {
    const groups = groupChatsByFolder([
      chat("lost"),
      chat("a1", "/w/a"),
      chat("b1", "/w/b"),
      chat("gone", "/w/gone", false),
      chat("a2", "/w/a"),
    ]);
    expect(groups.map((group) => [group.cwd, group.chats.map((entry) => entry.id)])).toEqual([
      ["/w/a", ["a1", "a2"]],
      ["/w/b", ["b1"]],
      [null, ["lost", "gone"]],
    ]);
  });
});

describe("matchesChatQuery", () => {
  it("matches every word, in the title or the folder", () => {
    const target = chat("7", "/work/Loop");
    expect(matchesChatQuery(target, "loop chat")).toBe(true);
    expect(matchesChatQuery(target, "loop paseo")).toBe(false);
    expect(matchesChatQuery(target, " ")).toBe(true);
  });
});
