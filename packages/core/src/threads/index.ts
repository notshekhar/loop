/**
 * Threads talking to threads without a team: find one, start one, message
 * one, read its reply, and hear when it has finished.
 */
import { getSetting } from "../settings";
import { getTeamRuntime } from "../teams/runtime";

export { createThreadsTool, THREADS_TOOL_NAME, type ThreadsToolContext } from "./tool";
export { settleThreadTurn, wakeThreadWatcher } from "./deliver";
export { formatThreadNotices, hasThreadNotices, resetThreadWatches, takeThreadNotices } from "./watch";
export { findThreads, type ThreadRow } from "./find";

/**
 * Offered where another thread's turn can actually run — a host with a
 * runtime (the TUI, the desktop app, serve); `loop run` has none — unless the
 * `threadTools` setting turns it off.
 */
export function isThreadsToolAvailable(): boolean {
    return getSetting("threadTools") !== false && getTeamRuntime() !== null;
}
