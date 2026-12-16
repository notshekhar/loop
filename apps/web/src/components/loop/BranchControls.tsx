/**
 * Branching, on the messages themselves: a fork icon on each, arrows between
 * a prompt's versions, and the threads that were forked off it.
 */
import { ChevronLeftIcon, ChevronRightIcon, GitBranchIcon, GitForkIcon } from "lucide-react";
import { createContext, type ReactNode, use, useCallback, useMemo, useState } from "react";

import { branchSession, forkSession } from "../../loop/tree";
import type { BranchPrompt, ForkedSession, SessionBranches } from "../../loop/useSessionBranches";
import { shortAge } from "../pullRequests/pullRequestPresentation";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

interface BranchActions {
  readonly promptOf: (entryId: string | null | undefined) => BranchPrompt | undefined;
  readonly forksAfter: (promptId: string) => readonly ForkedSession[];
  readonly isLastPrompt: (promptId: string) => boolean;
  /** A turn is running or a branch action is: loop will not move the leaf. */
  readonly busy: boolean;
  readonly running: boolean;
  readonly fork: (entryId: string, position: "at" | "before") => void;
  readonly switchTo: (leafId: string) => void;
  readonly openThread: (sessionId: string) => void;
}

const BranchContext = createContext<BranchActions | null>(null);

export function BranchProvider(props: {
  readonly sessionId: string | null;
  readonly cwd: string | undefined;
  readonly branches: SessionBranches | null;
  readonly running: boolean;
  readonly onOpenSession: (sessionId: string, prompt?: string) => void | Promise<void>;
  readonly children: ReactNode;
}) {
  const { sessionId, cwd, branches, running, onOpenSession } = props;
  const [acting, setActing] = useState(false);

  const act = useCallback(async (failure: string, action: () => Promise<void>) => {
    setActing(true);
    try {
      await action();
    } catch (cause) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: failure,
          description: cause instanceof Error ? cause.message : String(cause),
        }),
      );
    } finally {
      setActing(false);
    }
  }, []);

  const actions = useMemo<BranchActions | null>(() => {
    if (!sessionId || !branches) return null;
    const prompts = new Map(branches.prompts.map((prompt) => [prompt.id, prompt]));
    return {
      promptOf: (entryId) => (entryId ? prompts.get(entryId) : undefined),
      forksAfter: (promptId) => branches.forks.filter((fork) => fork.promptId === promptId),
      isLastPrompt: (promptId) => branches.prompts.at(-1)?.id === promptId,
      busy: running || acting,
      running,
      fork: (entryId, position) =>
        void act("Couldn't fork this thread", async () => {
          const forked = await forkSession(sessionId, entryId, position, cwd);
          await onOpenSession(forked.sessionId, forked.text);
        }),
      switchTo: (leafId) =>
        void act("Couldn't switch version", async () => {
          await branchSession(sessionId, leafId, cwd);
        }),
      openThread: (id) => void onOpenSession(id),
    };
  }, [act, acting, branches, cwd, onOpenSession, running, sessionId]);

  return <BranchContext value={actions}>{props.children}</BranchContext>;
}

function ForkButton(props: { readonly hint: string; readonly disabled: boolean; readonly onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground"
            disabled={props.disabled}
            onClick={props.onClick}
            aria-label={props.hint}
          />
        }
      >
        <GitForkIcon className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">{props.hint}</TooltipPopup>
    </Tooltip>
  );
}

/** On a prompt: a new thread that stops just before it, with its text ready to change. */
export function ForkPromptButton({ promptId }: { readonly promptId: string | undefined }) {
  const actions = use(BranchContext);
  const prompt = actions?.promptOf(promptId);
  if (!actions || !prompt) return null;
  return (
    <ForkButton
      hint="Fork: ask this differently in a new thread"
      disabled={false}
      onClick={() => actions.fork(prompt.id, "before")}
    />
  );
}

/** On a reply: a new thread that continues from it. */
export function ForkReplyButton({ promptId }: { readonly promptId: string | null }) {
  const actions = use(BranchContext);
  const prompt = actions?.promptOf(promptId);
  if (!actions || !prompt) return null;
  return (
    <ForkButton
      hint="Fork: continue from here in a new thread"
      disabled={actions.running && actions.isLastPrompt(prompt.id)}
      onClick={() => actions.fork(prompt.endId, "at")}
    />
  );
}

/** `‹ 2/3 ›` under a prompt that was asked more than one way. */
export function PromptVersionSwitcher({ promptId }: { readonly promptId: string | undefined }) {
  const actions = use(BranchContext);
  const prompt = actions?.promptOf(promptId);
  if (!actions || !prompt || prompt.versions.length < 2) return null;
  const current = prompt.versions.findIndex((version) => version.entryId === prompt.id);
  const step = (offset: -1 | 1) => {
    const target = prompt.versions[current + offset];
    return (
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={offset < 0 ? "Previous version" : "Next version"}
        title={target?.text}
        disabled={!target || actions.busy}
        onClick={() => target && actions.switchTo(target.leafId)}
      >
        {offset < 0 ? <ChevronLeftIcon className="size-3.5" /> : <ChevronRightIcon className="size-3.5" />}
      </Button>
    );
  };
  return (
    <div className="flex items-center text-xs text-muted-foreground tabular-nums">
      {step(-1)}
      <span aria-label={`Version ${current + 1} of ${prompt.versions.length}`}>
        {current + 1}/{prompt.versions.length}
      </span>
      {step(1)}
    </div>
  );
}

/** Under a reply that other threads were forked from. */
export function ForkedThreadsMenu({ promptId }: { readonly promptId: string | null }) {
  const actions = use(BranchContext);
  const forks = promptId ? (actions?.forksAfter(promptId) ?? []) : [];
  if (!actions || forks.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground"
          />
        }
      >
        <GitBranchIcon className="size-3" />
        {forks.length} {forks.length === 1 ? "fork" : "forks"}
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80 max-w-96 min-w-64 overflow-y-auto">
        {forks.map((fork) => (
          <MenuItem key={fork.sessionId} onClick={() => actions.openThread(fork.sessionId)}>
            <span className="min-w-0 flex-1 truncate">{fork.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {shortAge(new Date(fork.updatedAt).toISOString())}
            </span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
