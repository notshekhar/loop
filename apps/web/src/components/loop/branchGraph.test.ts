import { describe, expect, it } from "vite-plus/test";

import type { SessionTreeRow } from "../../loop/tree";
import { continueFrom, layoutBranchGraph } from "./branchGraph";

const row = (id: string, parentId: string | null, role: "user" | "assistant", onPath = true): SessionTreeRow => ({
  id,
  parentId,
  role,
  onPath,
  ts: 0,
  type: "message",
  indent: 0,
  depth: 0,
  childCount: 0,
});

// u1 → a1 → u2 → a2 → u3, with "u2b → b2" asked instead of u2 and abandoned.
const TREE = [
  row("u1", null, "user"),
  row("a1", "u1", "assistant"),
  row("u2", "a1", "user"),
  row("a2", "u2", "assistant"),
  row("u3", "a2", "user"),
  row("u2b", "a1", "user", false),
  row("b2", "u2b", "assistant", false),
];
const PROMPTS = TREE.filter((entry) => entry.role === "user");

describe("layoutBranchGraph", () => {
  it("keeps the current branch in the first lane, detours drawn before it goes on", () => {
    const nodes = layoutBranchGraph(TREE, PROMPTS);
    expect(nodes.map((node) => [node.key, node.lane])).toEqual([
      ["u1", 0],
      ["u2b", 1],
      ["u2", 0],
      ["u3", 0],
    ]);
  });

  it("runs the main line past a detour without a gap", () => {
    const [first, detour, next, last] = layoutBranchGraph(TREE, PROMPTS);
    expect(first!.above).toEqual([]);
    expect(first!.below).toEqual([{ lane: 0, onPath: true }]);
    expect(detour!.above).toEqual([{ lane: 0, onPath: true }]);
    expect(detour!.below).toEqual([{ lane: 0, onPath: true }]);
    expect(detour!.from).toEqual({ lane: 0, onPath: false });
    expect(next!.from).toBeUndefined();
    expect(last!.below).toEqual([]);
  });

  it("hangs a forked thread off the prompt it left after", () => {
    const fork = { sessionId: "s2", label: "another way", promptId: "u2", updatedAt: 0 };
    const nodes = layoutBranchGraph(TREE, PROMPTS, [fork]);
    expect(nodes.map((node) => node.key)).toEqual(["u1", "u2b", "u2", "thread:s2", "u3"]);
    expect(nodes[3]).toMatchObject({ lane: 1, from: { lane: 0 } });
  });
});

describe("continueFrom", () => {
  it("takes a prompt to the end of its reply, and stops before the next prompt", () => {
    expect(continueFrom(TREE, TREE[0]!)).toBe("a1");
    expect(continueFrom(TREE, TREE[5]!)).toBe("b2");
    expect(continueFrom(TREE, TREE[4]!)).toBe("u3");
    expect(continueFrom(TREE, TREE[3]!)).toBe("a2");
  });
});
