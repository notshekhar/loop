/**
 * Finding threads and reading what they replied, straight from agent.db.
 *
 * Search is a title match plus a LIKE over user and assistant message entries.
 * On a real 45 MB database (938 sessions, 12k entries) that took 54 ms, which
 * is fine for a tool call the model makes on purpose; it never runs per step.
 */
import { getDb } from "../sessions/db";
import { sessionTitle } from "../teams/store";
import { isBusyHere } from "../teams/runtime";

export interface ThreadRow {
    readonly id: string;
    readonly title: string;
    readonly cwd: string;
    readonly updatedAt: number;
    /** A turn is running or starting in it, in this process. */
    readonly running: boolean;
}

/** Most a single read returns. The newest part is kept: the end of a reply is the answer. */
const MAX_REPLY_CHARS = 24_000;

function likePattern(query: string): string {
    return `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Recent threads, newest first; with `query`, only those whose title or messages contain it. */
export function findThreads(opts: { query?: string; limit: number; exclude?: string }): ThreadRow[] {
    const where = ["s.archived_at IS NULL"];
    const params: (string | number)[] = [];
    if (opts.exclude) {
        where.push("s.pub_id <> ?");
        params.push(opts.exclude);
    }
    const query = opts.query?.trim();
    if (query) {
        const pattern = likePattern(query);
        where.push(`(s.name LIKE ? ESCAPE '\\' OR EXISTS (
            SELECT 1 FROM entries e
            WHERE e.session_id = s.id AND e.type = 'message' AND e.role IN ('user', 'assistant')
              AND e.payload LIKE ? ESCAPE '\\'))`);
        params.push(pattern, pattern);
    }
    params.push(opts.limit);
    const rows = getDb()
        .query<{ pub_id: string; cwd: string; updated_at: number }, (string | number)[]>(
            `SELECT s.pub_id, s.cwd, s.updated_at FROM sessions s
             WHERE ${where.join(" AND ")}
             ORDER BY s.updated_at DESC, s.id DESC LIMIT ?`,
        )
        .all(...params);
    return rows.map((r) => ({
        id: r.pub_id,
        title: sessionTitle(r.pub_id),
        cwd: r.cwd,
        updatedAt: r.updated_at,
        running: isBusyHere(r.pub_id),
    }));
}

/** Whether a thread with this id exists. */
export function threadExists(id: string): boolean {
    return (
        getDb().query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM sessions WHERE pub_id = ?").get(id)?.n === 1
    );
}

/** The newest entry's row id: a cursor that makes the next read start after everything said so far. */
export function latestEntryRow(id: string): number {
    const row = getDb()
        .query<{ last: number | null }, [string]>(
            "SELECT MAX(e.id) AS last FROM entries e JOIN sessions s ON s.id = e.session_id WHERE s.pub_id = ?",
        )
        .get(id);
    return row?.last ?? 0;
}

function textOf(payload: string): string {
    try {
        const content = (JSON.parse(payload) as { content?: unknown }).content;
        if (typeof content === "string") return content;
        if (!Array.isArray(content)) return "";
        return content
            .filter((p): p is { type: "text"; text: string } => p?.type === "text" && typeof p.text === "string")
            .map((p) => p.text)
            .join("");
    } catch {
        return "";
    }
}

export interface ThreadReply {
    /** The reply text, oldest first, capped to MAX_REPLY_CHARS (newest kept). */
    readonly text: string;
    /** Characters dropped by the cap. */
    readonly skippedChars: number;
    /** Row id of the last entry read — the next cursor. */
    readonly cursor: number;
}

/** What the thread's assistant wrote after entry row `after`. */
export function repliesSince(id: string, after: number): ThreadReply {
    const rows = getDb()
        .query<{ id: number; payload: string }, [string, number]>(
            `SELECT e.id, e.payload FROM entries e JOIN sessions s ON s.id = e.session_id
             WHERE s.pub_id = ? AND e.id > ? AND e.type = 'message' AND e.role = 'assistant'
             ORDER BY e.id`,
        )
        .all(id, after);
    const whole = rows
        .map((r) => textOf(r.payload).trim())
        .filter(Boolean)
        .join("\n\n");
    const cursor = rows.length > 0 ? rows[rows.length - 1]!.id : after;
    if (whole.length <= MAX_REPLY_CHARS) return { text: whole, skippedChars: 0, cursor };
    return { text: whole.slice(-MAX_REPLY_CHARS), skippedChars: whole.length - MAX_REPLY_CHARS, cursor };
}
