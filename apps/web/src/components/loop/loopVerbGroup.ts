/**
 * Runs of work — thoughts and tool calls between two things the model said —
 * as one header: `Worked for 18s · 2 thoughts, 3 files, 1 command`.
 *
 * This is a port of `packages/cli/src/interactive/ui/verb-group.ts` and of the
 * CLI's fold rules (`transcript-folds.ts`). The web is a second surface for
 * the same transcript and has to agree with the terminal about what a run is
 * and what it is called, so the vocabulary is reproduced here rather than
 * reinvented. How LONG a run took comes from the transcript itself (each part
 * carries a `clock`, core `transcript/run-times.ts`), shared with the terminal.
 *
 * Ported rather than imported for the same reason as `loopToolSummary.ts`: the
 * CLI module lives in a tree that reaches for the extension host and the ANSI
 * theme. Only the grammar comes across.
 *
 * KEEP IN SYNC with the CLI module: if loop grows a tool, both need the case.
 * `packages/cli/test/web-port-parity.test.ts` enforces it — it imports both
 * copies and requires them to classify and count every tool identically.
 *
 * The one thing NOT ported is the CLI's `registerToolVerbGroup` seam, which
 * exists for extensions — CLI-side code that cannot run in a browser. A tool
 * registered there classifies by source here instead ("2 extension calls").
 */

import { loopThinkingOf, loopToolOf, type LoopClock } from "./loopEntry";

/** A kind's grammar: the noun a run counts it by. */
export interface VerbGroupKind {
  readonly nounOne: string;
  readonly nounMany: string;
  /** Whether a call of this kind joins a run at all. False keeps it as its own row. */
  readonly folds: boolean;
}

const KIND = {
  file: { nounOne: "file", nounMany: "files", folds: true },
  skill: { nounOne: "skill", nounMany: "skills", folds: true },
  dir: { nounOne: "dir", nounMany: "dirs", folds: true },
  search: { nounOne: "search", nounMany: "searches", folds: true },
  web: { nounOne: "fetch", nounMany: "fetches", folds: true },
  memory: { nounOne: "memory lookup", nounMany: "memory lookups", folds: true },
  subagent: { nounOne: "subagent", nounMany: "subagents", folds: true },
  data: { nounOne: "query", nounMany: "queries", folds: true },
  todo: { nounOne: "todo update", nounMany: "todo updates", folds: true },
  artifact: { nounOne: "artifact", nounMany: "artifacts", folds: true },
  command: { nounOne: "command", nounMany: "commands", folds: true },
  script: { nounOne: "script", nounMany: "scripts", folds: true },
  shell: { nounOne: "shell check", nounMany: "shell checks", folds: true },
  mcp: { nounOne: "MCP call", nounMany: "MCP calls", folds: true },
  extension: { nounOne: "extension call", nounMany: "extension calls", folds: true },
  edit: { nounOne: "edit", nounMany: "edits", folds: true },
  // A question folds once answered; while it waits it is running, and so
  // stays on screen under its run's header.
  ask: { nounOne: "question", nounMany: "questions", folds: true },
  // Things the user reads rather than skims keep their own rows.
  ui: { nounOne: "UI", nounMany: "UIs", folds: false },
  plan: { nounOne: "plan", nounMany: "plans", folds: false },
  spawn: { nounOne: "thread team", nounMany: "thread teams", folds: false },
  wait: { nounOne: "team wait", nounMany: "team waits", folds: false },
  report: { nounOne: "report", nounMany: "reports", folds: false },
  message: { nounOne: "message", nounMany: "messages", folds: true },
  board: { nounOne: "board update", nounMany: "board updates", folds: true },
  thread: { nounOne: "thread call", nounMany: "thread calls", folds: true },
} as const satisfies Record<string, VerbGroupKind>;

export type VerbGroupKindId = keyof typeof KIND;

/** loop's builtin tools. Anything absent is somebody else's tool. */
const BUILTIN: Record<string, VerbGroupKindId> = {
  read: "file",
  skill: "skill",
  ls: "dir",
  tree: "dir",
  glob: "search",
  grep: "search",
  find: "search",
  websearch: "search",
  webfetch: "web",
  memory: "memory",
  task: "subagent",
  todo: "todo",
  bash: "command",
  code: "script",
  shells: "shell",
  edit: "edit",
  write: "edit",
  sql: "data",
  artifact: "artifact",
  ask: "ask",
  ui: "ui",
  plan: "plan",
  enter_plan_mode: "plan",
  exit_plan_mode: "plan",
  spawn_threads: "spawn",
  wait_for_team: "wait",
  report: "report",
  send_message: "message",
  team_board: "board",
  threads: "thread",
};

/**
 * The two tools whose INPUT is the deliverable — a plan document the user has
 * to read before deciding. Neither ever folds into a count.
 */
export function isPlanSurface(toolName: string): boolean {
  return toolName === "plan" || toolName === "exit_plan_mode";
}

/** MCP tools arrive namespaced as `server__tool`. */
function isMcpToolName(toolName: string): boolean {
  return toolName.includes("__");
}

/** The kind id for a tool name — see the layering note in the CLI module. */
export function kindIdOf(toolName: string): VerbGroupKindId {
  const builtin = BUILTIN[toolName];
  if (builtin) return builtin;
  // Not ours: say where it came from and nothing more.
  return isMcpToolName(toolName) ? "mcp" : "extension";
}

export function kindOf(toolName: string): VerbGroupKind {
  return KIND[kindIdOf(toolName)];
}

/** Whether a call of this tool joins a run at all. */
export function foldsEagerly(toolName: string): boolean {
  return kindOf(toolName).folds;
}

/** One entry a run counts: a thought, or a tool call. */
export type GroupMember =
  | { readonly kind: "thought" }
  | { readonly kind: "tool"; readonly toolName: string; readonly isError: boolean };

const THOUGHT = { nounOne: "thought", nounMany: "thoughts" } as const;

/**
 * The counts in a run's header: one segment per kind in first-seen order,
 * joined with ", " — `2 thoughts, 3 files, 1 command` — plus how many calls
 * failed.
 */
export function runCountLabel(members: readonly GroupMember[]): { text: string; failed: number } {
  const order: string[] = [];
  const counts = new Map<string, { n: number; nounOne: string; nounMany: string }>();
  let failed = 0;
  for (const member of members) {
    const id = member.kind === "thought" ? "thought" : kindIdOf(member.toolName);
    const bucket = counts.get(id);
    if (bucket) bucket.n++;
    else {
      order.push(id);
      counts.set(id, {
        n: 1,
        ...(member.kind === "thought" ? THOUGHT : KIND[id as VerbGroupKindId]),
      });
    }
    if (member.kind === "tool" && member.isError) failed++;
  }
  const text = order
    .map((id) => {
      const bucket = counts.get(id);
      return bucket ? `${bucket.n} ${bucket.n === 1 ? bucket.nounOne : bucket.nounMany}` : "";
    })
    .join(", ");
  return { text, failed };
}

/** The shape of a tool call this module needs to place it in a run. */
export interface GroupableTool {
  readonly name: string;
  readonly isError: boolean;
  readonly isPartial: boolean;
  readonly interrupted?: boolean;
}

/** Whether a call joins a run: everything but the surfaces the user reads (plan, ui, team rows). */
export function joinsRun(tool: GroupableTool): boolean {
  return !isPlanSurface(tool.name) && foldsEagerly(tool.name);
}

/** How a work-log item takes part in a run. */
export type RunItem =
  | { readonly kind: "tool"; readonly tool: GroupableTool; readonly clock?: LoopClock }
  | { readonly kind: "thought"; readonly streaming: boolean; readonly clock?: LoopClock };

type LoopCarrier = Parameters<typeof loopToolOf>[0];

/** A work-log entry as a run sees it: a thought, a call, or null for anything else. */
export function workRunItemOf(entry: LoopCarrier): RunItem | null {
  const thinking = loopThinkingOf(entry);
  if (thinking) {
    // A blank settled thought draws nothing, so it must not count either.
    if (thinking.text.trim() === "" && !thinking.streaming) return null;
    return {
      kind: "thought",
      streaming: thinking.streaming,
      ...(thinking.clock ? { clock: thinking.clock } : {}),
    };
  }
  const tool = loopToolOf(entry);
  return tool ? { kind: "tool", tool, ...(tool.clock ? { clock: tool.clock } : {}) } : null;
}

/** Whether a work-log entry joins a run rather than breaking it. */
export function joinsWorkRun(entry: LoopCarrier): boolean {
  const item = workRunItemOf(entry);
  return item !== null && (item.kind === "thought" || joinsRun(item.tool));
}

export type WorkRun<T> =
  | { readonly kind: "single"; readonly item: T }
  | {
      readonly kind: "group";
      readonly items: readonly T[];
      /** The items still running (or cut off) — what a closed group shows under its header. */
      readonly shown: readonly T[];
      /** Every member's clock, for the header's elapsed time. */
      readonly clocks: readonly LoopClock[];
      /** Whether a member is still running. */
      readonly running: boolean;
      readonly counts: string;
      readonly failed: number;
    };

/**
 * Fold a list of work-log items into runs, in order — the terminal's rule:
 * thoughts and calls between two answers are one run; a run folds once it
 * holds a call (a lone thought keeps its own row); a call or thought still
 * running is counted AND stays on screen under the header.
 *
 * Use `workRunItemOf` as `runItemOf` for the work log.
 *
 * `runItemOf` returns null for anything that is not a thought or a joining
 * call (an approval, a hook line, a plan) — those break a run, because a
 * header that swallowed them would be describing work that is not there.
 */
export function groupWorkRuns<T>(
  items: readonly T[],
  runItemOf: (item: T) => RunItem | null,
): Array<WorkRun<T>> {
  const runs: Array<WorkRun<T>> = [];
  let open: { item: T; run: RunItem }[] = [];

  const close = (): void => {
    if (open.length === 0) return;
    if (open.some(({ run }) => run.kind === "tool")) {
      const { text, failed } = runCountLabel(
        open.map(({ run }) =>
          run.kind === "thought"
            ? { kind: "thought" as const }
            : { kind: "tool" as const, toolName: run.tool.name, isError: run.tool.isError },
        ),
      );
      runs.push({
        kind: "group",
        items: open.map(({ item }) => item),
        shown: open.filter(({ run }) => showsUnderHeader(run)).map(({ item }) => item),
        clocks: open.flatMap(({ run }) => (run.clock ? [run.clock] : [])),
        running: open.some(({ run }) => isRunning(run)),
        counts: text,
        failed,
      });
    } else {
      for (const { item } of open) runs.push({ kind: "single", item });
    }
    open = [];
  };

  for (const item of items) {
    const run = runItemOf(item);
    if (run && (run.kind === "thought" || joinsRun(run.tool))) {
      open.push({ item, run });
      continue;
    }
    close();
    runs.push({ kind: "single", item });
  }
  close();
  return runs;
}

function isRunning(run: RunItem): boolean {
  return run.kind === "thought" ? run.streaming : run.tool.isPartial;
}

/** A call cut off by the turn ending stays visible too — the terminal shows it the same way. */
function showsUnderHeader(run: RunItem): boolean {
  return isRunning(run) || (run.kind === "tool" && run.tool.interrupted === true);
}

/** Whole seconds: `18s`, `1m05s` — the CLI's `formatTaskDuration`. */
function formatRunDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s`;
}

/**
 * A run's title — `Working for 12s` while the turn is on it, `Worked for 18s`
 * once it is done, and just the verb when its times were never recorded.
 * Mirrors `runTitle` in the CLI's `blocks/tool-group.ts`.
 */
export function runTitle(working: boolean, elapsedMs: number | undefined): string {
  const verb = working ? "Working" : "Worked";
  if (elapsedMs === undefined) return verb;
  return `${verb} for ${elapsedMs < 1000 ? "<1s" : formatRunDuration(elapsedMs)}`;
}
