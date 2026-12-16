/**
 * The user's chats in other coding agents (Claude Code, Codex, Cursor), and
 * making one a loop thread: packages/core/src/chat-library.ts over RPC.
 */
import { notifyThreadChanged } from "./handlers/liveTurn.ts";
import { loopCall } from "./transport.ts";

export interface LibraryChat {
  readonly source: string;
  readonly sourceLabel: string;
  readonly id: string;
  readonly title: string;
  readonly updatedAt: number;
  /** Which variant of the agent wrote it, when it has several (Cursor CLI, Cursor IDE). */
  readonly origin?: string;
  readonly cwd?: string;
  readonly folderExists: boolean;
  /** The loop session it already is. */
  readonly sessionId?: string;
  /** It went on in the agent's own app after it was imported. */
  readonly hasNewer: boolean;
}

export async function readLibraryChats(): Promise<readonly LibraryChat[]> {
  const chats = await loopCall<readonly LibraryChat[]>("chats.list");
  return Array.isArray(chats) ? chats : [];
}

/**
 * Import a chat, or find the thread it already is. `fallbackCwd` is where it
 * opens when its own folder is gone or was never recorded.
 */
export async function importLibraryChat(
  chat: LibraryChat,
  options: { readonly again: boolean; readonly fallbackCwd?: string },
): Promise<{ readonly sessionId: string }> {
  const result = await loopCall<{ sessionId: string }>("chats.import", {
    source: chat.source,
    id: chat.id,
    again: options.again,
    ...(options.fallbackCwd ? { cwd: options.fallbackCwd } : {}),
  });
  // The route renders a thread the shell has not heard of as missing.
  notifyThreadChanged(result.sessionId);
  return result;
}

export function matchesChatQuery(chat: LibraryChat, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = `${chat.title} ${chat.cwd ?? ""} ${chat.id}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** The last two folders of a path: enough to tell projects apart in a list. */
export function shortFolder(cwd: string): string {
  return cwd.split(/[\\/]/).filter(Boolean).slice(-2).join("/");
}
