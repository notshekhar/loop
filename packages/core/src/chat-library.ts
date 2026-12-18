/**
 * Every chat the user has had in another coding agent (Claude Code, Codex,
 * Cursor), from every folder, and turning one into a loop session.
 *
 * An imported chat becomes a loop session on loop's default model: its text
 * and tool calls, translated into loop's own tools, are the history the next
 * message continues from. The original is never written to.
 */
import { existsSync } from "node:fs";
import { allChatSources, FALLBACK_MODEL } from "./extensions/builtin/chat-import";
import { estimateChatCost } from "./extensions/builtin/chat-import/cost";
import type { ChatSource } from "./extensions/builtin/chat-import/source";
import { parseModelId } from "./providers";
import { chatImports, type ImportedCallCost, recordChatImport } from "./sessions/chat-imports";
import type { SessionManager } from "./sessions/manager";
import type { Session } from "./sessions/session";
import { getSetting } from "./settings";
import type { Entry } from "./types";

/** One chat in the library. */
export interface LibraryChat {
    source: string;
    sourceLabel: string;
    id: string;
    title: string;
    updatedAt: number;
    origin?: string;
    cwd?: string;
    /** The folder is still on disk, so the chat can go on in it. */
    folderExists: boolean;
    /** The loop session it already is. */
    sessionId?: string;
    /** It went on in the agent's own app after it was imported. */
    hasNewer: boolean;
}

/** Newest first. A source that cannot be read is left out rather than hiding the others. */
export function listLibraryChats(knownFolders: readonly string[]): LibraryChat[] {
    const folders = new Set(knownFolders);
    const exists = new Map<string, boolean>();
    const onDisk = (cwd: string) => {
        if (!exists.has(cwd)) exists.set(cwd, existsSync(cwd));
        return exists.get(cwd)!;
    };
    const chats = allChatSources().flatMap((source) => {
        const imports = chatImports(source.id);
        const found = chatsOf(source, [...folders]);
        for (const chat of found) if (chat.cwd) folders.add(chat.cwd);
        return found.map((chat): LibraryChat => {
            const imported = imports.get(chat.id);
            return {
                ...chat,
                source: source.id,
                sourceLabel: source.label,
                folderExists: chat.cwd !== undefined && onDisk(chat.cwd),
                ...(imported ? { sessionId: imported.sessionId } : {}),
                hasNewer: imported !== undefined && chat.updatedAt > imported.importedAt,
            };
        });
    });
    return chats.sort((a, b) => b.updatedAt - a.updatedAt);
}

function chatsOf(source: ChatSource, folders: readonly string[]) {
    try {
        return source.listAll(folders);
    } catch {
        return [];
    }
}

export interface LibraryImport {
    sessionId: string;
    cwd: string;
    /** False when the chat was already a loop session, and that one was returned. */
    created: boolean;
}

/**
 * Make a chat a loop session, in the folder it ran in, or in `cwd` when that folder is gone or was never recorded. One already
 * imported comes back as the session it became, unless `again` asks for its
 * newer messages as a session of their own.
 */
export async function importLibraryChat(
    manager: SessionManager,
    request: { source: string; id: string; again?: boolean; cwd?: string },
): Promise<LibraryImport> {
    const source = allChatSources().find((s) => s.id === request.source);
    if (!source) throw new Error(`loop cannot import chats from "${request.source}"`);
    const chat = source.load(request.id, "");
    if (!chat) throw new Error(`that ${source.label} chat is no longer there`);

    const imported = chatImports(source.id).get(chat.id);
    if (imported && !request.again) {
        const session = await manager.open(imported.sessionId);
        return { sessionId: session.id, cwd: session.info.cwd, created: false };
    }
    if (chat.entries.length === 0) throw new Error(`that ${source.label} chat has no messages loop can import`);
    const cwd = [chat.cwd, request.cwd].find((folder) => folder && existsSync(folder));
    if (!cwd)
        throw new Error(
            chat.cwd ? `the folder that chat ran in is gone: ${chat.cwd}` : "pick a project to open that chat in",
        );

    const defaultModel = getSetting("defaultModel") ?? FALLBACK_MODEL;
    const cost = await estimateChatCost(chat, source, defaultModel);
    const session = await saveImportedChat(manager, {
        title: chat.title,
        entries: chat.entries,
        origin: { source: source.id, chatId: chat.id },
        calls: cost.calls,
        cwd,
        model: defaultModel,
    });
    return { sessionId: session.id, cwd, created: true };
}

export interface ImportedChatToSave {
    title: string;
    entries: readonly Entry[];
    origin: { source: string; chatId: string };
    calls: readonly ImportedCallCost[];
    /** Where the loop session works. */
    cwd: string;
    model: string;
}

/** Write an imported chat as a new loop session, its calls in the cost ledger. */
export async function saveImportedChat(manager: SessionManager, chat: ImportedChatToSave): Promise<Session> {
    const session = await manager.create({
        cwd: chat.cwd,
        provider: parseModelId(chat.model).provider,
        model: chat.model,
    });
    // A copy: the session stamps ids and parents onto what it appends.
    await session.appendAll(structuredClone(chat.entries) as Entry[]);
    await session.setName(chat.title);
    recordChatImport({
        source: chat.origin.source,
        chatId: chat.origin.chatId,
        sessionPub: session.id,
        cwd: chat.cwd,
        calls: chat.calls,
    });
    return session;
}
