/**
 * Who is waiting to hear from which thread, and what they have not been told.
 *
 * In memory, like background shells: a thread's turns run in this process,
 * so this process is the only one that can see them end. A restart forgets
 * the watches and keeps the conversations.
 *
 * A thread's turn reports back to whoever's message it carried, and only
 * them. A message queued behind a busy thread runs in a later turn, so "the
 * thread finished" means the turn that actually read the message finished,
 * never the one that happened to be running when it was sent.
 */
import { repliesSince } from "./find";

export interface ThreadNotice {
    readonly threadId: string;
    readonly title: string;
    /** How the turn ended: "finished", "failed: …", "was stopped". */
    readonly how: string;
    /** Reply characters this watcher has not read yet. */
    readonly unreadChars: number;
}

/** watcher → thread → read cursor (entry row id). */
const cursors = new Map<string, Map<string, number>>();
/** watcher → notices not yet handed to its model. */
const pending = new Map<string, ThreadNotice[]>();

export function readCursor(watcher: string, threadId: string): number | undefined {
    return cursors.get(watcher)?.get(threadId);
}

export function setReadCursor(watcher: string, threadId: string, cursor: number): void {
    let byThread = cursors.get(watcher);
    if (!byThread) {
        byThread = new Map();
        cursors.set(watcher, byThread);
    }
    byThread.set(threadId, cursor);
}

/** A turn in `threadId` that carried messages from `watchers` has ended: each of them is owed a notice. */
export function recordThreadNotices(
    threadId: string,
    title: string,
    watchers: readonly string[],
    end: { aborted: boolean; failure: string | null },
): void {
    const how = end.aborted
        ? "was stopped"
        : end.failure !== null
          ? `failed: ${end.failure.slice(0, 300)}`
          : "finished";
    for (const watcher of new Set(watchers)) {
        if (watcher === threadId) continue;
        const unreadChars = repliesSince(threadId, readCursor(watcher, threadId) ?? 0).text.length;
        const list = pending.get(watcher) ?? [];
        list.push({ threadId, title, how, unreadChars });
        pending.set(watcher, list);
    }
}

export function hasThreadNotices(watcher: string): boolean {
    return (pending.get(watcher)?.length ?? 0) > 0;
}

/** The watcher's notices, cleared as they are taken. */
export function takeThreadNotices(watcher: string): ThreadNotice[] {
    const list = pending.get(watcher) ?? [];
    pending.delete(watcher);
    return list;
}

/** Put notices back — a turn meant to carry them never ran. */
export function returnThreadNotices(watcher: string, notices: readonly ThreadNotice[]): void {
    if (notices.length === 0) return;
    pending.set(watcher, [...notices, ...(pending.get(watcher) ?? [])]);
}

/** One line per notice, for the model. */
export function formatThreadNotices(notices: readonly ThreadNotice[]): string | null {
    if (notices.length === 0) return null;
    const rows = notices.map((n) => {
        const unread = n.unreadChars > 0 ? `; ${n.unreadChars} characters of reply unread` : "; nothing new to read";
        return `Thread "${n.title}" (id ${n.threadId}) ${n.how}${unread}.`;
    });
    return (
        "<system-reminder>Thread update: " +
        rows.join(" ") +
        ' Read a reply with threads({ action: "read", id }). Ignore this if it no longer matters.' +
        "</system-reminder>"
    );
}

/** Test seam: forget every watch and notice. */
export function resetThreadWatches(): void {
    cursors.clear();
    pending.clear();
}
