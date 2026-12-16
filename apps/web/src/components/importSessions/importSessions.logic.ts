import type { LibraryChat } from "../../loop/chatLibrary";

export interface ChatGroup {
  readonly key: string;
  /** Null for the chats whose folder is gone or was never recorded. */
  readonly cwd: string | null;
  readonly chats: readonly LibraryChat[];
}

/** Keeps the newest-first order of `chats`; the ones with no folder to go back to come last. */
export function groupChatsByFolder(chats: readonly LibraryChat[]): readonly ChatGroup[] {
  const groups = Map.groupBy(chats, (chat) => (chat.folderExists && chat.cwd ? chat.cwd : null));
  const homeless = groups.get(null);
  groups.delete(null);
  return [
    ...[...groups].map(([cwd, inFolder]) => ({ key: cwd!, cwd, chats: inFolder })),
    ...(homeless ? [{ key: "", cwd: null, chats: homeless }] : []),
  ];
}
