/**
 * What saving an imported chat (from Claude Code, Codex, Cursor) records:
 * which loop session it became, and what its calls cost — one ledger row per
 * call, dated when the call happened, so /cost's days and totals include it.
 *
 * A chat is recorded once: a second import of it finds the first session
 * instead, so its spend can never land in the ledger twice.
 */
import type { UsageBlock } from "../types";
import { addLedgerRow, type PriceSnapshot } from "./cost-ledger";
import { getDb } from "./db";

/** One priced API call of an imported chat. */
export interface ImportedCallCost {
    ts: number;
    /** `claude-code/claude-opus-5-5` — the agent, then the model as the agent named it. */
    model: string;
    usage: UsageBlock;
    usd: number;
    prices: PriceSnapshot;
    /** The tokens were estimated from text: the source never recorded them. */
    estimated: boolean;
}

export interface ChatImportRecord {
    /** The importer's id: "claude-code", "codex", "cursor". */
    source: string;
    chatId: string;
    sessionPub: string;
    cwd: string;
    calls: readonly ImportedCallCost[];
}

/**
 * A chat imported again, because it went on in the agent's own app, only adds
 * the calls made since: the earlier ones are already in the ledger.
 */
export function recordChatImport(record: ChatImportRecord): void {
    const db = getDb();
    const lastImport = importedAt(record.source, record.chatId) ?? 0;
    db.transaction(() => {
        db.run(
            "INSERT OR REPLACE INTO imported_chats (source, chat_id, session_pub, imported_at) VALUES (?, ?, ?, ?)",
            [record.source, record.chatId, record.sessionPub, Date.now()],
        );
        for (const call of record.calls) {
            if (call.ts <= lastImport) continue;
            addLedgerRow({
                provider: call.model.slice(0, call.model.indexOf("/")),
                model: call.model,
                usage: call.usage,
                usd: call.usd,
                prices: call.prices,
                estimated: call.estimated,
                ts: call.ts,
                ctx: { source: "import", cwd: record.cwd, sessionPub: record.sessionPub },
            });
        }
    })();
}

/** The loop session a chat was imported as — undefined when it never was, or that session is gone. */
export function findChatImport(source: string, chatId: string): string | undefined {
    const row = getDb()
        .query<{ session_pub: string }, [string, string]>(
            `SELECT i.session_pub FROM imported_chats i
             JOIN sessions s ON s.pub_id = i.session_pub
             WHERE i.source = ? AND i.chat_id = ?`,
        )
        .get(source, chatId);
    return row?.session_pub;
}

function importedAt(source: string, chatId: string): number | undefined {
    return getDb()
        .query<{ imported_at: number }, [string, string]>(
            "SELECT imported_at FROM imported_chats WHERE source = ? AND chat_id = ?",
        )
        .get(source, chatId)?.imported_at;
}

/** Chat id → the loop session it is and when it became one, for every imported chat of `source`. */
export function chatImports(source: string): Map<string, { sessionId: string; importedAt: number }> {
    const rows = getDb()
        .query<{ chat_id: string; session_pub: string; imported_at: number }, [string]>(
            `SELECT i.chat_id, i.session_pub, i.imported_at FROM imported_chats i
             JOIN sessions s ON s.pub_id = i.session_pub
             WHERE i.source = ?`,
        )
        .all(source);
    return new Map(rows.map((r) => [r.chat_id, { sessionId: r.session_pub, importedAt: r.imported_at }]));
}

/** Every chat id of `source` that is already a loop session — the picker marks these. */
export function importedChatIds(source: string): Set<string> {
    return new Set(chatImports(source).keys());
}
