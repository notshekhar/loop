import { importLibraryChat, listLibraryChats } from "../../chat-library";
import type { HandlerTable, RpcHost } from "./rpc-host";

type LibraryHost = Pick<RpcHost, "contexts" | "announce">;

/** The user's chats in other coding agents, and making one a loop session. */
export function chatLibraryHandlers(host: LibraryHost): HandlerTable {
    return {
        "chats.list": () => listLibraryChats(host.contexts.manager.folders("all").map((folder) => folder.cwd)),
        "chats.import": async (params) => {
            const result = await importLibraryChat(host.contexts.manager, {
                source: String(params.source ?? ""),
                id: String(params.id ?? ""),
                again: params.again === true,
                ...(params.cwd ? { cwd: String(params.cwd) } : {}),
            });
            if (result.created) host.announce({ sessionId: result.sessionId, change: "created" });
            return result;
        },
    };
}
