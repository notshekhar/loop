/**
 * Turns in other threads: messages the agent sends, and the notice that
 * wakes it when a thread it messaged has finished.
 *
 * Both ride the team runtime (teams/runtime.ts), which every host that can
 * run a background turn already provides — the TUI's background slots, the
 * RPC server's sessions. The turn's metadata carries no team id, which is how
 * the hosts and the transcript know it is mail between threads outside any
 * team: it draws as the same "Message from …" card, never as words the user
 * typed.
 */
import { SessionManager } from "../sessions/manager";
import { deliverTeamTurn, getTeamRuntime, isBusyHere, type TeamMailView, type TeamTurnMeta } from "../teams/runtime";
import { sessionTitle } from "../teams/store";
import type { ProviderId } from "../types";
import { latestEntryRow } from "./find";
import {
    formatThreadNotices,
    readCursor,
    recordThreadNotices,
    returnThreadNotices,
    setReadCursor,
    takeThreadNotices,
} from "./watch";

/**
 * Ids for mail that never touches the team inbox. Negative, so a client
 * keying cards by mail id can never confuse one with a stored team message.
 */
let lastMailId = 0;
function mailView(from: string, kind: TeamMailView["kind"], text: string): TeamMailView {
    return { id: --lastMailId, from: { id: from, title: sessionTitle(from) }, kind, text, ts: Date.now() };
}

function escapeTags(text: string): string {
    return text.replace(/<(\/?)(thread-)/gi, "&lt;$1$2");
}

/** The message as the receiving thread's model reads it. */
function messageForModel(from: string, text: string): string {
    return (
        `<thread-message from="${sessionTitle(from).replace(/"/g, "'")}" id="${from}">\n${escapeTags(text.trim())}\n</thread-message>\n\n` +
        "This came from another loop thread, not the user. Answer it in your reply: when this turn ends, " +
        "the sender is told and reads what you wrote."
    );
}

/**
 * Message `to` from `from`. An idle thread starts a turn now; a busy one runs
 * it when its turn ends. The sender's read cursor starts at what the thread
 * has said so far, so its next read is the answer — unless it still has
 * earlier replies it never read.
 */
export async function sendThreadMessage(from: string, to: string, text: string): Promise<void> {
    if (readCursor(from, to) === undefined) setReadCursor(from, to, latestEntryRow(to));
    const team: TeamTurnMeta = { kind: "mail", mail: [mailView(from, "message", text)] };
    await deliverTeamTurn(to, messageForModel(from, text), team);
}

export interface StartThreadInput {
    readonly from: string;
    readonly title: string;
    readonly message: string;
    readonly cwd: string;
    readonly provider: ProviderId;
    /** The full "provider/model" id — what a session stores as its model. */
    readonly modelId: string;
}

/** A new thread, named and running its first message. Returns its id. */
export async function startThread(input: StartThreadInput): Promise<string> {
    const session = await new SessionManager().create({
        cwd: input.cwd,
        provider: input.provider,
        model: input.modelId,
    });
    // Named by the caller, so the thread never spends a model call titling itself.
    await session.setName(input.title);
    setReadCursor(input.from, session.id, 0);
    await sendThreadMessage(input.from, session.id, input.message);
    return session.id;
}

/** Stop the turn running in a thread, if this process runs one. */
export function stopThread(id: string): boolean {
    const runtime = getTeamRuntime();
    if (!runtime || !isBusyHere(id)) return false;
    runtime.cancel(id);
    return true;
}

/**
 * Hand an idle watcher its notices as a turn of their own. A busy one is left
 * alone: its next step takes them (agent/turn/step-notices.ts), or the host
 * calls this again when its turn ends.
 */
export function wakeThreadWatcher(watcher: string): boolean {
    if (!getTeamRuntime() || isBusyHere(watcher)) return false;
    const notices = takeThreadNotices(watcher);
    const text = formatThreadNotices(notices);
    if (!text) return false;
    const team: TeamTurnMeta = {
        kind: "mail",
        mail: notices.map((n) => mailView(n.threadId, "update", `${n.title} ${n.how}.`)),
    };
    void deliverTeamTurn(watcher, text, team).catch(() => returnThreadNotices(watcher, notices));
    return true;
}

/**
 * A turn ended in `threadId`. Whoever sent the messages it carried is owed a
 * notice, and woken for it when idle. Team mail is the team's business
 * (teams/turn-end.ts), so only mail from outside a team counts here.
 */
export function settleThreadTurn(
    threadId: string,
    end: { team?: TeamTurnMeta; aborted: boolean; failure: string | null },
): void {
    if (!end.team || end.team.teamId !== undefined) return;
    const senders = (end.team.mail ?? []).filter((m) => m.kind === "message").map((m) => m.from.id);
    if (senders.length === 0) return;
    recordThreadNotices(threadId, sessionTitle(threadId), senders, end);
    for (const watcher of new Set(senders)) wakeThreadWatcher(watcher);
}
