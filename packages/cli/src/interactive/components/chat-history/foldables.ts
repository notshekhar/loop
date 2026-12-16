import { Container, Spacer } from "@notshekhar/loop-tui";
import { AssistantMessageComponent, type FoldableHandle } from "../../ui/messages";
import type { ToolExecutionComponent } from "../../ui/tool-execution";
import type { RunStep } from "../../transcript-folds";
import type { FoldParticipant, FoldSlot } from "../transcript-fold-view";
import type { GroupMember } from "../../ui/verb-group";
import type { EntryClock } from "@notshekhar/loop-core";

/** A selectable transcript entry: a prompt, a response, a thought, a call. */
export interface Foldable extends FoldParticipant {
    kind: "user" | "response" | "thinking" | "tool" | "compaction";
    handle: FoldableHandle;
    getText: () => string;
    /** Component that renders this entry (user/tool: the component itself;
     * thinking/response: the assistant message + content index) — lets range
     * tracking map rendered lines back to entries. */
    comp: unknown;
    contentIndex?: number;
}

/** Prompts and responses are what a transcript is scrolled back FOR, so
 * they end any run of work and are never counted into one. */
export const NEVER_FOLDS = (): RunStep => ({ kind: "break" });

/**
 * An answer ends the run before it — once it SAYS something. Some models
 * send a bare "\n" text part before every tool call; it draws nothing, so it
 * is silent: it must neither split one run of work into a stack of headers
 * nor be handed a header it cannot draw.
 */
export const answerFoldStep =
    (getText: () => string) =>
    (): RunStep =>
        getText().trim() ? { kind: "break" } : { kind: "silent" };

/** An entry that is a whole component of its own and never joins a run (a
 * prompt, a compaction summary). */
export function standaloneFoldable(
    kind: "user" | "compaction",
    comp: FoldableHandle & { getText(): string },
): Foldable {
    return { kind, handle: comp, getText: () => comp.getText(), comp, foldStep: NEVER_FOLDS };
}

/** A tool call: its fold role changes as it runs, finishes or opens. */
export function toolFoldable(comp: ToolExecutionComponent, clock: EntryClock): Foldable {
    return {
        kind: "tool",
        handle: comp,
        getText: () => comp.copyText(),
        comp,
        foldStep: () => comp.foldStep(),
        member: () => comp.groupMember(),
        clock,
    };
}

const THOUGHT_MEMBER: GroupMember = { kind: "thought" };

/**
 * A thought: part of the run of work around it. While it streams it is the
 * step being worked on, so it stays on screen under the run's header; once
 * the model moves on it folds into the count. Opened, it keeps its rows.
 */
export function thoughtFoldable(comp: AssistantMessageComponent, index: number, getText: () => string): Foldable {
    const handle = comp.thinkingHandle(index);
    return {
        kind: "thinking",
        handle,
        getText,
        comp,
        contentIndex: index,
        // A thought with no text yet draws nothing (ThinkingBlock skips it).
        foldStep: () =>
            !getText().trim()
                ? { kind: "silent" }
                : handle.isExpanded()
                  ? { kind: "transparent" }
                  : { kind: "member", running: comp.isThinkingStreaming(index), failed: false, thought: true },
        member: () => THOUGHT_MEMBER,
    };
}

/** Where each foldable lives in the component tree. */
export interface FoldableIndex {
    /** A component that IS an entry (a prompt, a call). */
    single: Map<unknown, number>;
    /** An assistant message holding several block entries, in content order. */
    blocks: Map<unknown, number[]>;
}

export function foldableIndex(foldables: readonly Foldable[]): FoldableIndex {
    const single = new Map<unknown, number>();
    const blocks = new Map<unknown, number[]>();
    foldables.forEach((f, i) => {
        if (f.contentIndex === undefined) {
            single.set(f.comp, i);
            return;
        }
        const list = blocks.get(f.comp) ?? [];
        list.push(i);
        blocks.set(f.comp, list);
    });
    for (const list of blocks.values()) {
        list.sort((a, b) => foldables[a].contentIndex! - foldables[b].contentIndex!);
    }
    return { single, blocks };
}

/**
 * The transcript in render order, as the fold pass sees it: each entry,
 * and a break for every visible row that is not one (a system line, an
 * error) — those end any run they interrupt, as they do in grok.
 */
export function foldSlots(root: Container, foldables: readonly Foldable[]): FoldSlot[] {
    const { single, blocks } = foldableIndex(foldables);
    const slots: FoldSlot[] = [];
    const visit = (children: ReadonlyArray<unknown>): void => {
        for (const child of children) {
            if (child instanceof AssistantMessageComponent) {
                for (const i of blocks.get(child) ?? []) slots.push(foldables[i]);
            } else if (single.has(child)) {
                slots.push(foldables[single.get(child)!]);
            } else if (child instanceof Spacer) {
                continue;
            } else if (child instanceof Container) {
                visit(child.children);
            } else {
                slots.push(null);
            }
        }
    };
    visit(root.children);
    return slots;
}
