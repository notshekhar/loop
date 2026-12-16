import { describe, expect, it } from "vite-plus/test";

import {
  groupWorkRuns,
  joinsRun,
  joinsWorkRun,
  kindIdOf,
  runCountLabel,
  runTitle,
  workRunItemOf,
  type RunItem,
} from "./loopVerbGroup";

interface Item {
  id: string;
  name: string;
  isError?: boolean;
  isPartial?: boolean;
  interrupted?: boolean;
  /** A thought rather than a call. */
  thought?: boolean;
  streaming?: boolean;
  /** A row that is neither (an approval, a hook line). */
  notATool?: boolean;
}

const item = (id: string, name: string, extra: Partial<Item> = {}): Item => ({ id, name, ...extra });
const thought = (id: string, extra: Partial<Item> = {}): Item =>
  item(id, "thinking", { thought: true, ...extra });

const runItemOf = (entry: Item): RunItem | null => {
  if (entry.notATool) return null;
  if (entry.thought) return { kind: "thought", streaming: entry.streaming === true };
  return {
    kind: "tool",
    tool: {
      name: entry.name,
      isError: entry.isError === true,
      isPartial: entry.isPartial === true,
      ...(entry.interrupted ? { interrupted: true } : {}),
    },
  };
};

const runs = (items: readonly Item[]) => groupWorkRuns(items, runItemOf);

/** `["2 thoughts, 1 file", "plan", …]` — what the timeline would draw. */
const drawn = (items: readonly Item[]) =>
  runs(items).map((run) => (run.kind === "group" ? run.counts : run.item.name));

const tool = (name: string) => ({ kind: "tool" as const, toolName: name, isError: false });

describe("classifying a tool", () => {
  it("knows loop's builtins", () => {
    expect(kindIdOf("read")).toBe("file");
    expect(kindIdOf("ls")).toBe("dir");
    expect(kindIdOf("grep")).toBe("search");
    expect(kindIdOf("bash")).toBe("command");
    expect(kindIdOf("edit")).toBe("edit");
  });

  it("describes a tool it did not write by where it came from", () => {
    expect(kindIdOf("linear__create_issue")).toBe("mcp");
    expect(kindIdOf("sentry__list_errors")).toBe("mcp");
    expect(kindIdOf("search_issues")).toBe("extension");
  });
});

describe("what joins a run", () => {
  it("takes calls whose detail is noise, running or not", () => {
    for (const name of ["read", "ls", "bash", "edit", "write", "linear__x", "frobnicate", "ask"]) {
      expect(joinsRun({ name, isError: false, isPartial: false })).toBe(true);
    }
    expect(joinsRun({ name: "read", isError: false, isPartial: true })).toBe(true);
  });

  it("keeps the surfaces the user reads on their own rows", () => {
    for (const name of ["plan", "enter_plan_mode", "exit_plan_mode", "ui", "spawn_threads"]) {
      expect(joinsRun({ name, isError: false, isPartial: false })).toBe(false);
    }
  });

  it("reads a work-log entry's thought or call off its payload", () => {
    expect(workRunItemOf({ loop: { thinking: { text: "hmm", streaming: true } } })).toEqual({
      kind: "thought",
      streaming: true,
    });
    expect(workRunItemOf({ loop: { thinking: { text: "  ", streaming: false } } })).toBeNull();
    expect(
      workRunItemOf({ loop: { tool: { name: "read", clock: { start: 1, end: 2 } } } }),
    ).toMatchObject({ kind: "tool", clock: { start: 1, end: 2 } });
    expect(joinsWorkRun({ loop: { tool: { name: "plan" } } })).toBe(false);
    expect(joinsWorkRun({})).toBe(false);
  });
});

describe("the header a run reads as", () => {
  it("counts every kind in first-seen order, thoughts included", () => {
    const { text } = runCountLabel([
      { kind: "thought" },
      tool("read"),
      tool("read"),
      { kind: "thought" },
      tool("bash"),
    ]);
    expect(text).toBe("2 thoughts, 2 files, 1 command");
  });

  it("merges tools that share a kind", () => {
    expect(runCountLabel([tool("grep"), tool("glob")]).text).toBe("2 searches");
  });

  it("counts the failures it is hiding", () => {
    expect(
      runCountLabel([tool("read"), { kind: "tool", toolName: "read", isError: true }]).failed,
    ).toBe(1);
  });

  it("separates MCP from extension calls — different sources", () => {
    expect(runCountLabel([tool("linear__x"), tool("frobnicate")]).text).toBe(
      "1 MCP call, 1 extension call",
    );
  });

  it("says Working while the turn is on it and Worked once done", () => {
    expect(runTitle(true, 12_400)).toBe("Working for 12s");
    expect(runTitle(false, 65_000)).toBe("Worked for 1m05s");
    expect(runTitle(false, 300)).toBe("Worked for <1s");
    expect(runTitle(false, undefined)).toBe("Worked");
  });
});

describe("folding a work log", () => {
  it("keeps thoughts and calls in one run, in order", () => {
    const [run] = runs([thought("t1"), item("a", "read"), thought("t2"), item("b", "bash")]);
    expect(run?.kind === "group" && run.items.map((entry) => entry.id)).toEqual([
      "t1",
      "a",
      "t2",
      "b",
    ]);
    expect(drawn([thought("t1"), item("a", "read")])).toEqual(["1 thought, 1 file"]);
  });

  it("leaves a lone thought on its own row — a run needs a call", () => {
    expect(drawn([thought("t1")])).toEqual(["thinking"]);
  });

  it("folds from one call", () => {
    expect(drawn([item("a", "read")])).toEqual(["1 file"]);
  });

  it("keeps a running step counted AND visible under the header", () => {
    const [run] = runs([item("a", "read"), item("b", "bash", { isPartial: true })]);
    expect(run?.kind).toBe("group");
    if (run?.kind !== "group") return;
    expect(run.running).toBe(true);
    expect(run.counts).toBe("1 file, 1 command");
    expect(run.shown.map((entry) => entry.id)).toEqual(["b"]);
  });

  it("shows a streaming thought under the header too", () => {
    const [run] = runs([item("a", "read"), thought("t", { streaming: true })]);
    expect(run?.kind === "group" && run.shown.map((entry) => entry.id)).toEqual(["t"]);
  });

  it("shows a call the turn cut off, the way the terminal does", () => {
    const [run] = runs([item("a", "read"), item("b", "bash", { interrupted: true })]);
    expect(run?.kind === "group" && run.shown.map((entry) => entry.id)).toEqual(["b"]);
    expect(run?.kind === "group" && run.running).toBe(false);
  });

  it("breaks the run around a call that keeps its own row", () => {
    expect(drawn([item("a", "read"), item("b", "plan"), item("c", "read")])).toEqual([
      "1 file",
      "plan",
      "1 file",
    ]);
  });

  it("breaks the run around a row that is not a thought or call", () => {
    expect(
      drawn([item("a", "read"), item("b", "approval", { notATool: true }), item("c", "read")]),
    ).toEqual(["1 file", "approval", "1 file"]);
  });

  it("collects every member's clock for the header's time", () => {
    const [run] = groupWorkRuns(
      [
        { kind: "thought", streaming: false, clock: { start: 1_000, end: 2_000 } },
        { kind: "tool", tool: { name: "read", isError: false, isPartial: false }, clock: { start: 2_000, end: 9_000 } },
      ] satisfies RunItem[],
      (entry) => entry,
    );
    expect(run?.kind === "group" && run.clocks).toEqual([
      { start: 1_000, end: 2_000 },
      { start: 2_000, end: 9_000 },
    ]);
  });

  it("keeps the head of a run stable as steps join it", () => {
    const before = runs([item("a", "read"), item("b", "read")]);
    const after = runs([item("a", "read"), item("b", "read"), thought("c")]);
    expect(before[0]?.kind === "group" && before[0].items[0]?.id).toBe("a");
    expect(after[0]?.kind === "group" && after[0].items[0]?.id).toBe("a");
  });

  it("keeps every entry — a fold hides rows, it does not drop them", () => {
    const entries = [item("a", "read"), thought("b"), item("c", "grep"), item("d", "plan")];
    const seen = runs(entries).flatMap((run) => (run.kind === "group" ? run.items : [run.item]));
    expect(seen.map((entry) => entry.id)).toEqual(["a", "b", "c", "d"]);
  });
});
