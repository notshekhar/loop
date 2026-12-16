import { describe, expect, it } from "vite-plus/test";

import { renderTranscript } from "./renderTranscript";

/**
 * Which thoughts and tool calls the transcript folds into one row.
 *
 * A turn that thinks, reads six files and runs a command puts a dozen rows
 * between the question and the answer, and none of them is what anyone came to
 * read. A run — everything between two things the model said — is gathered
 * into a single row that draws as "Worked for 18s · 2 thoughts, 6 files" and
 * opens on a click — the same fold the terminal makes, with the same
 * vocabulary (`loopVerbGroup.ts`).
 *
 * These assert the ROWS, since that is where the fold is decided; the blocks a
 * row expands into stay one per call either way.
 */
const call = (name: string, input: unknown, id: string) => [
  { type: "tool-input-start", data: { toolName: name, toolCallId: id } },
  { type: "tool-call", data: { toolCallId: id, toolName: name, input } },
  { type: "tool-result", data: { toolCallId: id, output: { type: "text", value: "body" } } },
];

const running = (name: string, input: unknown, id: string) => [
  { type: "tool-input-start", data: { toolName: name, toolCallId: id } },
  { type: "tool-call", data: { toolCallId: id, toolName: name, input } },
];

const thought = (text: string) => [
  { type: "reasoning-start" },
  { type: "reasoning-delta", data: text },
  { type: "reasoning-end" },
];

const read = (path: string, id: string) => call("read", { path: `/w/project/${path}` }, id);

/** How many calls each work row stands for, in order. */
const rowSizes = async (events: ReadonlyArray<{ type: string; data?: unknown }>, live = false) => {
  const view = await renderTranscript({ events, running: live });
  return view.rows
    .filter((row) => row.kind === "work")
    .map((row) => (row.kind === "work" ? row.groupedEntries.length : 0));
};

describe("folding a run of tool calls", () => {
  it("gathers a run of finished reads into one row", async () => {
    expect(
      await rowSizes([...read("a.ts", "1"), ...read("b.ts", "2"), ...read("c.ts", "3")]),
    ).toEqual([3]);
  });

  it("keeps every call inside the row it folded them into", async () => {
    const view = await renderTranscript({
      events: [...read("a.ts", "1"), ...read("b.ts", "2")],
    });
    // The fold hides rows; it must not drop calls.
    expect(view.blocks.filter((block) => block.kind === "tool")).toHaveLength(2);
  });

  it("breaks the run around a plan, the one surface a count would hide", async () => {
    // A plan is not answered and finished — it is a document the rest of the
    // turn is judged against — so it never folds into a count.
    const events = [...read("a.ts", "1"), ...call("enter_plan_mode", {}, "2"), ...read("c.ts", "3")];
    expect(await rowSizes(events)).toEqual([1, 1, 1]);
  });

  it("folds an answered question into the run — it is history like any call", async () => {
    // A question still waiting on the user is a RUNNING call, and running calls
    // never group; the old rule only ever applied to ones already answered.
    const events = [...read("a.ts", "1"), ...call("ask", {}, "2"), ...read("c.ts", "3")];
    expect(await rowSizes(events)).toEqual([3]);
  });

  it("folds commands and MCP calls into the run rather than breaking it", async () => {
    const events = [
      ...read("a.ts", "1"),
      ...call("bash", { command: "npm test" }, "2"),
      ...call("sentry__list_errors", {}, "3"),
      ...read("c.ts", "4"),
    ];
    expect(await rowSizes(events)).toEqual([4]);
  });

  it("mixes kinds in one run and names each — reads and listings together", async () => {
    const events = [
      ...call("ls", { path: "/w/project" }, "1"),
      ...call("ls", { path: "/w/project/src" }, "2"),
      ...read("a.ts", "3"),
    ];
    expect(await rowSizes(events)).toEqual([3]);
  });

  it("counts a running call in the run it belongs to", async () => {
    const events = [
      ...read("a.ts", "1"),
      ...read("b.ts", "2"),
      ...running("read", { path: "/w/project/c.ts" }, "3"),
    ];
    // One run; the header keeps the live call on screen under it.
    expect(await rowSizes(events, true)).toEqual([3]);
  });

  it("keeps thoughts in the run, in the order they happened", async () => {
    const events = [
      ...thought("Where is it read?"),
      ...read("a.ts", "1"),
      ...thought("Now the tests."),
      ...call("bash", { command: "npm test" }, "2"),
    ];
    expect(await rowSizes(events)).toEqual([4]);
  });

  it("breaks the run where the model says something", async () => {
    const events = [
      ...read("a.ts", "1"),
      { type: "text-delta", data: "Found it. Now fixing." },
      ...read("b.ts", "2"),
    ];
    expect(await rowSizes(events)).toEqual([1, 1]);
  });

  it("does not break the run on a blank answer between calls", async () => {
    // Models often send a bare newline before a call; it says nothing.
    const events = [...read("a.ts", "1"), { type: "text-delta", data: "\n" }, ...read("b.ts", "2")];
    expect(await rowSizes(events)).toEqual([2]);
  });

  it("marks only the newest run of a working turn as live", async () => {
    const events = [
      ...read("a.ts", "1"),
      { type: "text-delta", data: "Next." },
      ...read("b.ts", "2"),
    ];
    const live = async (running: boolean) =>
      (await renderTranscript({ events, running })).rows
        .filter((row) => row.kind === "work")
        .map((row) => (row.kind === "work" ? row.live === true : false));
    expect(await live(true)).toEqual([false, true]);
    expect(await live(false)).toEqual([false, false]);
  });

  it("folds the live call in once it lands", async () => {
    const events = [...read("a.ts", "1"), ...read("b.ts", "2"), ...read("c.ts", "3")];
    expect(await rowSizes(events, true)).toEqual([3]);
  });

  it("folds a run of edits", async () => {
    const events = [
      ...call("edit", { path: "/w/project/a.ts" }, "1"),
      ...call("edit", { path: "/w/project/b.ts" }, "2"),
    ];
    expect(await rowSizes(events)).toEqual([2]);
  });
});
