/**
 * A session's tree laid out like a git graph: the branch you are on runs
 * straight down the first lane, and every other way it went leaves it at the
 * point they parted. Pure, so the shape can be tested without a dialog.
 */
import type { SessionTreeRow } from "../../loop/tree";
import type { ForkedSession } from "../../loop/useSessionBranches";

export interface GraphLine {
  readonly lane: number;
  readonly onPath: boolean;
}

export interface GraphNode {
  readonly key: string;
  readonly row?: SessionTreeRow;
  /** A separate thread forked off here. */
  readonly thread?: ForkedSession;
  readonly lane: number;
  readonly onPath: boolean;
  /** Vertical lines in the half above the dot's middle, and the half below it. */
  readonly above: readonly GraphLine[];
  readonly below: readonly GraphLine[];
  /** The lane this node curves out of, when it starts a branch. */
  readonly from?: GraphLine;
}

interface Item {
  readonly key: string;
  readonly row?: SessionTreeRow;
  readonly thread?: ForkedSession;
  readonly onPath: boolean;
}

/**
 * `kept` are the rows to draw out of `all`; a kept row hangs off its nearest
 * kept ancestor. Branches off a node come before the node's own continuation,
 * so each is a short detour beside an unbroken main line.
 */
export function layoutBranchGraph(
  all: readonly SessionTreeRow[],
  kept: readonly SessionTreeRow[],
  forks: readonly ForkedSession[] = [],
): readonly GraphNode[] {
  const parentIds = new Map(all.map((row) => [row.id, row.parentId]));
  const shown = new Set(kept.map((row) => row.id));
  const nearestShown = (id: string | null | undefined): string | null => {
    let at = id ?? null;
    while (at !== null && !shown.has(at)) at = parentIds.get(at) ?? null;
    return at;
  };

  const children = new Map<string | null, Item[]>();
  const hang = (parent: string | null, item: Item) => {
    const siblings = children.get(parent);
    if (siblings) siblings.push(item);
    else children.set(parent, [item]);
  };
  for (const row of kept) hang(nearestShown(row.parentId), { key: row.id, row, onPath: row.onPath });
  for (const thread of forks) {
    hang(nearestShown(thread.promptId), { key: `thread:${thread.sessionId}`, thread, onPath: false });
  }

  const placed: { item: Item; lane: number; parent: number | null }[] = [];
  const stack: { item: Item; lane: number; parent: number | null }[] = [];
  const pushChildren = (id: string | null, lane: number, parent: number | null) => {
    const items = children.get(id) ?? [];
    const main = items.find((item) => item.onPath) ?? items.find((item) => item.row);
    if (main) stack.push({ item: main, lane, parent });
    for (const item of items.toReversed()) {
      if (item !== main) stack.push({ item, lane: lane + 1, parent });
    }
  };
  pushChildren(null, 0, null);
  while (stack.length > 0) {
    const next = stack.pop()!;
    placed.push(next);
    pushChildren(next.item.key, next.lane, placed.length - 1);
  }

  const above = placed.map(() => new Map<number, boolean>());
  const below = placed.map(() => new Map<number, boolean>());
  const draw = (half: Map<number, boolean>, lane: number, onPath: boolean) =>
    half.set(lane, onPath || half.get(lane) === true);
  for (const [index, { item, parent }] of placed.entries()) {
    if (parent === null) continue;
    const lane = placed[parent]!.lane;
    draw(below[parent]!, lane, item.onPath);
    for (let between = parent + 1; between < index; between += 1) {
      draw(above[between]!, lane, item.onPath);
      draw(below[between]!, lane, item.onPath);
    }
    if (placed[index]!.lane === lane) draw(above[index]!, lane, item.onPath);
  }

  const lines = (half: ReadonlyMap<number, boolean>): GraphLine[] =>
    [...half].map(([lane, onPath]) => ({ lane, onPath }));
  return placed.map(({ item, lane, parent }, index) => {
    const parentLane = parent === null ? lane : placed[parent]!.lane;
    return {
      ...item,
      lane,
      above: lines(above[index]!),
      below: lines(below[index]!),
      ...(parentLane === lane ? {} : { from: { lane: parentLane, onPath: item.onPath } }),
    };
  });
}

/**
 * Where continuing from a row puts the leaf: a prompt means its whole turn,
 * reply included, since stopping on the prompt itself would leave it unanswered.
 */
export function continueFrom(all: readonly SessionTreeRow[], row: SessionTreeRow): string {
  if (row.role !== "user") return row.id;
  const replies = new Map<string, SessionTreeRow>();
  for (const candidate of all) {
    if (candidate.parentId === null || candidate.role === "user") continue;
    // Rows list the current branch first, so the first reply is the one to follow.
    if (!replies.has(candidate.parentId)) replies.set(candidate.parentId, candidate);
  }
  let end = row.id;
  for (let next = replies.get(end); next; next = replies.get(end)) end = next.id;
  return end;
}
