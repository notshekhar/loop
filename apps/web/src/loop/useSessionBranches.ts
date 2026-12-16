/**
 * Where the open thread went more than one way: its prompts' other versions,
 * the threads forked off it, and the one it was forked from
 * (packages/core/src/sessions/branch-map.ts).
 */
import { useEffect, useState } from "react";

import { supportsMethod } from "./capabilities.ts";
import { onBranchesChange } from "./tree.ts";
import { loopCall } from "./transport.ts";

export interface PromptVersion {
  readonly entryId: string;
  readonly leafId: string;
  readonly text: string;
}

export interface BranchPrompt {
  readonly id: string;
  readonly endId: string;
  readonly versions: readonly PromptVersion[];
}

export interface ForkedSession {
  readonly sessionId: string;
  readonly label: string;
  readonly promptId: string | null;
  readonly updatedAt: number;
}

export interface SessionBranches {
  readonly prompts: readonly BranchPrompt[];
  readonly forks: readonly ForkedSession[];
  readonly forkedFrom: { readonly sessionId: string; readonly title: string } | null;
}

async function readSessionBranches(sessionId: string, cwd?: string): Promise<SessionBranches | null> {
  if (!(await supportsMethod("session.branches", cwd))) return null;
  return loopCall<SessionBranches>("session.branches", { sessionId }, cwd).catch(() => null);
}

/** Read again whenever a turn starts or ends and whenever the session branches. Null on an older loop. */
export function useSessionBranches(
  sessionId: string | null,
  cwd: string | undefined,
  turnRunning: boolean,
): SessionBranches | null {
  const [state, setState] = useState<{ sessionId: string; branches: SessionBranches | null } | null>(null);
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    const load = async () => {
      const branches = await readSessionBranches(sessionId, cwd);
      if (!cancelled) setState({ sessionId, branches });
    };
    void load();
    const off = onBranchesChange(() => void load());
    return () => {
      cancelled = true;
      off();
    };
  }, [cwd, sessionId, turnRunning]);
  // Another thread's answer must not decorate this one while its own loads.
  return state?.sessionId === sessionId ? state.branches : null;
}

/** How many places this thread has to go back to. */
export function branchCount(branches: SessionBranches | null): number {
  if (!branches) return 0;
  return branches.prompts.filter((prompt) => prompt.versions.length > 1).length + branches.forks.length;
}
