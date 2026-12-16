/**
 * A run of work — thoughts and tool calls between two answers — folded into
 * one header: `Worked for 18s · 2 thoughts, 3 files · 1 failed`.
 *
 * The terminal folds the same runs with the same words (see
 * `loopVerbGroup.ts`). While the turn is still on the run, the header says
 * "Working for" and its clock ticks, and whatever is running right now stays
 * on screen under the header — the step worth watching is never folded away.
 *
 * The failure count rides in the destructive colour rather than the muted one:
 * a fold that hides a failure has to say so, or folding becomes a way to lose
 * bad news.
 */
import { runElapsedMs } from "@loop/transcript";
import { ChevronRightIcon } from "lucide-react";
import { memo, useCallback, useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { SelfTickingLabel } from "../SelfTickingLabel";
import type { LoopClock } from "./loopEntry";
import { runTitle } from "./loopVerbGroup";

export const LoopToolGroupRow = memo(function LoopToolGroupRow({
  working,
  clocks,
  counts,
  failed,
  children,
  shown,
}: {
  working: boolean;
  clocks: readonly LoopClock[];
  counts: string;
  failed: number;
  /** Every member, in order — what an open group shows. */
  children: ReactNode;
  /** What a closed group still shows: the steps running right now. */
  shown?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const title = useCallback(
    (now: number) => runTitle(working, runElapsedMs(clocks, working, now)),
    [working, clocks],
  );
  const body = expanded ? children : shown;

  return (
    <div className="py-px">
      <button
        aria-expanded={expanded}
        className={cn(
          "group/run flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-left transition-colors",
          "hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        )}
        onClick={() => setExpanded((value) => !value)}
        type="button"
      >
        <span className="min-w-0 truncate text-[13px]">
          {working ? (
            <SelfTickingLabel
              className="loop-gen-shimmer font-medium tabular-nums"
              render={title}
            />
          ) : (
            <span className="font-medium text-muted-foreground/90 tabular-nums">
              {title(Date.now())}
            </span>
          )}
          {counts ? <span className="text-muted-foreground/55">{` · ${counts}`}</span> : null}
          {failed > 0 ? <span className="text-destructive">{` · ${failed} failed`}</span> : null}
        </span>
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground/45 transition-transform duration-150",
            "opacity-0 group-hover/run:opacity-100 group-focus-visible/run:opacity-100",
            expanded && "rotate-90 opacity-100",
          )}
        />
      </button>
      {/* Indented under the header, so the rows read as its contents rather
          than as the rows around it having multiplied. */}
      {body ? <div className="ml-[10px] border-border/50 border-l pl-2">{body}</div> : null}
    </div>
  );
});
