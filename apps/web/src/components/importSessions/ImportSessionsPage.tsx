/**
 * Every chat the user has had in another coding agent on this machine, grouped
 * by the folder it ran in. Clicking one makes it a loop thread and opens it.
 */
import { scopeThreadRef } from "@loop/runtime/environment";
import type { ThreadId } from "@loop/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, FolderIcon, HistoryIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { cn } from "../../lib/utils";
import {
  importLibraryChat,
  type LibraryChat,
  matchesChatQuery,
  readLibraryChats,
  shortFolder,
} from "../../loop/chatLibrary";
import { clientThreadIdFor } from "../../loop/handlers/dispatch";
import { providerPresentation } from "../../loop/providers";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { waitForThreadInShell } from "../ChatView.logic";
import { CursorIcon } from "../Icons";
import { shortAge } from "../pullRequests/pullRequestPresentation";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { Segmented } from "../ui/segmented";
import { Spinner } from "../ui/spinner";
import { groupChatsByFolder } from "./importSessions.logic";

/** Rows a folder shows before "Show all". */
const PREVIEW_ROWS = 6;

const AGENT_OF_SOURCE: Record<string, string> = { codex: "codex-cli" };

function SourceIcon({ source }: { readonly source: string }) {
  const Icon =
    source === "cursor" ? CursorIcon : providerPresentation(AGENT_OF_SOURCE[source] ?? source).icon;
  return Icon ? <Icon className="size-4 shrink-0" /> : <HistoryIcon className="size-4 shrink-0" />;
}

function ChatRow(props: {
  readonly chat: LibraryChat;
  readonly importing: boolean;
  readonly disabled: boolean;
  readonly onOpen: (chat: LibraryChat, again: boolean) => void;
}) {
  const { chat } = props;
  const missingFolder = !chat.folderExists && chat.cwd ? chat.cwd : null;
  return (
    <li className="group flex items-center gap-1 rounded-md hover:bg-accent/50">
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => props.onOpen(chat, false)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
      >
        {props.importing ? <Spinner className="size-4 shrink-0" /> : <SourceIcon source={chat.source} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{chat.title}</span>
          {missingFolder ? (
            <span className="block truncate text-xs text-muted-foreground" title={missingFolder}>
              {shortFolder(missingFolder)} no longer exists
            </span>
          ) : null}
        </span>
        {chat.sessionId ? (
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <CheckIcon className="size-3" /> In loop
          </span>
        ) : null}
        <span className="w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
          {shortAge(new Date(chat.updatedAt).toISOString())}
        </span>
      </button>
      {chat.sessionId && chat.hasNewer ? (
        <Button
          size="xs"
          variant="outline"
          className="mr-2 shrink-0"
          disabled={props.disabled}
          title={`This chat went on in ${chat.sourceLabel} after it was imported`}
          onClick={() => props.onOpen(chat, true)}
        >
          Import newer
        </Button>
      ) : null}
    </li>
  );
}

export function ImportSessionsPage() {
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const allProjects = useProjects();
  const projects = useMemo(
    () => allProjects.filter((project) => project.environmentId === environmentId),
    [allProjects, environmentId],
  );
  const [chats, setChats] = useState<readonly LibraryChat[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [importing, setImporting] = useState<string | null>(null);
  const [fallbackCwd, setFallbackCwd] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setChats(await readLibraryChats());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const sources = useMemo(() => {
    const labels = new Map((chats ?? []).map((chat) => [chat.source, chat.sourceLabel]));
    return [{ value: "all", label: "All" }, ...[...labels].map(([value, label]) => ({ value, label }))];
  }, [chats]);
  const groups = useMemo(
    () =>
      groupChatsByFolder(
        (chats ?? []).filter(
          (chat) => (source === "all" || chat.source === source) && matchesChatQuery(chat, query),
        ),
      ),
    [chats, query, source],
  );

  const fallbackProject =
    projects.find((project) => project.workspaceRoot === fallbackCwd) ?? projects[0] ?? null;

  const open = useCallback(
    async (chat: LibraryChat, again: boolean) => {
      if (!environmentId) return;
      setImporting(`${chat.source}:${chat.id}`);
      setError(null);
      try {
        const { sessionId } = await importLibraryChat(chat, {
          again,
          ...(!chat.folderExists && fallbackProject ? { fallbackCwd: fallbackProject.workspaceRoot } : {}),
        });
        const thread = scopeThreadRef(environmentId, clientThreadIdFor(sessionId) as ThreadId);
        await waitForThreadInShell(thread);
        await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(thread) });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setImporting(null);
      }
    },
    [environmentId, fallbackProject, navigate],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mx-auto w-full max-w-3xl space-y-3 px-4 pt-5 pb-3">
        <p className="text-sm text-muted-foreground">
          Click a chat to continue it in loop. The original stays as it is.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search chats"
              value={query}
              placeholder="Search by title or folder"
              className="pl-7"
              size="sm"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {sources.length > 2 ? (
            <div className="shrink-0">
              <Segmented options={sources} value={source} onChange={setSource} />
            </div>
          ) : null}
          <Button size="icon-sm" variant="ghost" aria-label="Refresh" disabled={loading} onClick={() => void load()}>
            <RefreshCwIcon className={cn(loading && "animate-spin")} />
          </Button>
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-5 px-4 pb-8">
          {chats === null ? (
            loading ? (
              <p className="flex items-center gap-2 pt-4 text-sm text-muted-foreground">
                <Spinner className="size-3.5" /> Looking for chats…
              </p>
            ) : null
          ) : groups.length === 0 ? (
            <p className="pt-4 text-sm text-muted-foreground">
              {chats.length === 0
                ? "No Claude Code, Codex or Cursor chats on this machine yet."
                : "Nothing matches that search."}
            </p>
          ) : (
            groups.map((group) => {
              const showAll = query !== "" || expanded.has(group.key);
              const rows = showAll ? group.chats : group.chats.slice(0, PREVIEW_ROWS);
              return (
                <section key={group.key}>
                  <div className="flex min-h-7 items-center gap-2 px-2.5 text-xs text-muted-foreground">
                    <FolderIcon className="size-3.5 shrink-0" />
                    <h2 className="min-w-0 truncate font-medium" title={group.cwd ?? undefined}>
                      {group.cwd ? shortFolder(group.cwd) : "No folder to return to"}
                    </h2>
                    <span className="tabular-nums">{group.chats.length}</span>
                    {group.cwd === null && fallbackProject ? (
                      <Menu>
                        <MenuTrigger render={<Button size="xs" variant="outline" className="ml-auto max-w-56" />}>
                          <span className="truncate">Open in {fallbackProject.title}</span>
                        </MenuTrigger>
                        <MenuPopup align="end" className="max-h-80 min-w-56 overflow-y-auto">
                          <MenuRadioGroup
                            value={fallbackProject.workspaceRoot}
                            onValueChange={(value) => setFallbackCwd(String(value))}
                          >
                            {projects.map((project) => (
                              <MenuRadioItem key={project.id} value={project.workspaceRoot}>
                                <span className="truncate">{project.title}</span>
                              </MenuRadioItem>
                            ))}
                          </MenuRadioGroup>
                        </MenuPopup>
                      </Menu>
                    ) : null}
                  </div>
                  <ul>
                    {rows.map((chat) => {
                      const key = `${chat.source}:${chat.id}`;
                      return (
                        <ChatRow
                          key={key}
                          chat={chat}
                          importing={importing === key}
                          disabled={importing !== null}
                          onOpen={(target, again) => void open(target, again)}
                        />
                      );
                    })}
                  </ul>
                  {rows.length < group.chats.length ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="ml-1 text-muted-foreground"
                      onClick={() => setExpanded((current) => new Set(current).add(group.key))}
                    >
                      Show all {group.chats.length}
                    </Button>
                  ) : null}
                </section>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
