/**
 * Where a conversation went more than one way, seen from the branch it is on:
 * each prompt's other versions inside the session, and the sessions forked
 * off it. What a client needs to let someone flip between versions in place
 * and follow a fork in either direction.
 *
 * A fork keeps the ids of the entries it copied, so the last entry two
 * sessions share is where they parted; nothing extra is stored for it.
 */
import { basename } from "node:path";
import type { Entry } from "../types";
import { btwParentOf } from "./btw";
import { stripSessionHookContext } from "./hook-context";
import { extractMessageText, type Session } from "./session";
import { getSessionStore, type SessionRecord } from "./sqlite-store";

const LABEL_CHARS = 80;

export interface PromptVersion {
    entryId: string;
    /** Where to put the leaf to be on this version, at the newest point it reached. */
    leafId: string;
    text: string;
}

export interface BranchPrompt {
    /** The user entry. */
    id: string;
    /** The last entry of its reply: what a fork "at" this turn copies up to. */
    endId: string;
    /** Every version of this prompt, oldest first, itself included; one when it was never asked differently. */
    versions: PromptVersion[];
}

export interface ForkedSession {
    sessionId: string;
    /** The first prompt it asked of its own, or its title when it has asked none. */
    label: string;
    /** The prompt on this branch whose turn it parted after; null when it is none of them. */
    promptId: string | null;
    updatedAt: number;
}

export interface BranchMap {
    prompts: BranchPrompt[];
    /** Oldest first. */
    forks: ForkedSession[];
    forkedFrom: { sessionId: string; title: string } | null;
}

export function buildBranchMap(session: Session): BranchMap {
    const entries = session.entries();
    const path = session.getBranch();
    const versionsOf = promptVersions(session, entries);
    const prompts: BranchPrompt[] = [];
    const turnOf = new Map<string, string>();
    for (const entry of path) {
        if (!entry.id) continue;
        if (isPrompt(entry)) prompts.push({ id: entry.id, endId: entry.id, versions: versionsOf(entry) });
        const turn = prompts.at(-1);
        if (!turn) continue;
        turnOf.set(entry.id, turn.id);
        if (isConversation(entry)) turn.endId = entry.id;
    }
    return { prompts, forks: forksOf(session, entries, turnOf), forkedFrom: sourceOf(session) };
}

/** Mail a teammate sent mid-turn is stored as a user message, but is part of the reply it landed in. */
function isPrompt(entry: Entry): boolean {
    return entry.type === "message" && entry.role === "user" && entry.team?.midTurn !== true;
}

/** Titles, labels and settings also sit in the tree; only these decide what the model sees. */
function isConversation(entry: Entry): boolean {
    return entry.type === "message" || entry.type === "compact" || entry.type === "branch-summary";
}

/**
 * Prompts are versions of one another when the same conversation came before
 * them. Compared by the nearest conversation entry, not the parent: a title or
 * a model change written in between must not hide that they are siblings.
 */
function promptVersions(session: Session, entries: readonly Entry[]): (prompt: Entry) => PromptVersion[] {
    const before = (entry: Entry): string => {
        let parent = entry.parentId ? session.getEntry(entry.parentId) : undefined;
        while (parent && !isConversation(parent)) {
            parent = parent.parentId ? session.getEntry(parent.parentId) : undefined;
        }
        return parent?.id ?? "";
    };
    const siblings = Map.groupBy(entries.filter(isPrompt), before);
    const newest = newestDescendants(session, entries);
    return (prompt) =>
        (siblings.get(before(prompt)) ?? [prompt]).map((entry) => ({
            entryId: entry.id!,
            leafId: newest.get(entry.id!) ?? entry.id!,
            text: labelOf(entry),
        }));
}

/** Each entry's most recent descendant. Newest first, so the first visit to an ancestor is the answer. */
function newestDescendants(session: Session, entries: readonly Entry[]): Map<string, string> {
    const newest = new Map<string, string>();
    for (const leaf of entries.toReversed()) {
        let entry: Entry | undefined = leaf;
        while (entry?.id && !newest.has(entry.id)) {
            newest.set(entry.id, leaf.id!);
            entry = entry.parentId ? session.getEntry(entry.parentId) : undefined;
        }
    }
    return newest;
}

function forksOf(session: Session, entries: readonly Entry[], turnOf: ReadonlyMap<string, string>): ForkedSession[] {
    const store = getSessionStore();
    const mine = new Set(entries.map((entry) => entry.id));
    return store
        .sessionsFrom(session.id)
        .filter((record) => !btwParentOf({ name: record.name, parentSession: record.info.parentSession }))
        .map((record) => {
            const theirs = store.loadEntries(record.rowId) as Entry[];
            const shared = theirs.findLastIndex((entry) => mine.has(entry.id));
            const ownPrompt = theirs.slice(shared + 1).find(isPrompt);
            return {
                sessionId: record.info.id,
                label: ownPrompt ? labelOf(ownPrompt) : titleOf(record),
                promptId: turnOf.get(theirs[shared]?.id ?? "") ?? null,
                updatedAt: record.updatedAt,
            };
        });
}

function sourceOf(session: Session): BranchMap["forkedFrom"] {
    const { parentSession } = session.info;
    if (!parentSession || btwParentOf({ name: session.getName(), parentSession })) return null;
    const source = getSessionStore().getSession(basename(parentSession).replace(/\.jsonl$/, ""));
    return source ? { sessionId: source.info.id, title: titleOf(source) } : null;
}

function labelOf(entry: Entry): string {
    if (entry.type !== "message") return "";
    const text = stripSessionHookContext(extractMessageText(entry.content)).replace(/\s+/g, " ").trim();
    return text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS - 1)}…` : text;
}

function titleOf(record: SessionRecord): string {
    if (record.name) return record.name;
    const first = (getSessionStore().loadEntries(record.rowId) as Entry[]).find(isPrompt);
    return (first && labelOf(first)) || "Untitled";
}
