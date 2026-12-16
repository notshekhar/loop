/**
 * The verb-group vocabulary — how a run of thoughts and tool calls becomes the
 * tail of one header line: `2 thoughts, 3 files, 1 search · 1 failed`.
 *
 * Ported from grok-build (`blocks/tool/mod.rs`), including the distinction
 * that makes the whole thing work: a tool is classified into a KIND, and the
 * kind decides both the noun it is counted by and whether a run of them folds
 * into a header. The header says what TIME it is ("Working for 12s", "Worked
 * for 18s"), so the counts carry no tense of their own.
 *
 * Everything folds — reads, listings, searches, fetches, subagents, commands,
 * edits, and third-party calls — because a run's individual detail is noise you
 * can open the header to get back. The exceptions are the things a user reads
 * rather than skims: a `plan`, a custom `ui`, and the team rows (`spawn`,
 * `wait`, `report`) a thread team is followed by.
 *
 * ## Tools we did not write
 *
 * Extensions and MCP servers introduce tools this file has never heard of, and
 * the classification must handle them by RULE rather than by guesswork. Three
 * layers, most specific first:
 *
 * 1. An explicit registration ({@link registerToolVerbGroup}) — a tool that
 *    knows what it does says so, and gets first-class grammar. This is the
 *    supported way for an extension to read as well as a builtin.
 * 2. {@link BUILTIN} — loop's own tools, named exactly.
 * 3. Otherwise it is somebody else's tool, and we say only what we actually
 *    know: whether it came over MCP (namespaced `server__tool`) or from an
 *    extension. Both fold.
 *
 * There used to be a fourth layer between 2 and 3: a heuristic that read a
 * leading verb off the name (`list_*` → dir, `search_*` → search). It was
 * removed because it produced both of the failures grouping is supposed to
 * avoid. Folding became a lottery on how a server had spelled things —
 * `sentry__list_errors` folded, `sentry__get_error` did not, from one server in
 * one run — and when it did fire it borrowed the BUILTIN's NOUN along with it,
 * so a run of Sentry lookups rendered as "2 dirs". Saying "2 MCP calls" knows
 * less and claims exactly that much.
 */

/** A kind's grammar: the noun a run counts it by. */
export interface VerbGroupKind {
    nounOne: string;
    nounMany: string;
    /**
     * Whether a call of this kind joins a run at all. False keeps it as its
     * own row and ends the run around it.
     */
    folds: boolean;
}

const KIND = {
    file: { nounOne: "file", nounMany: "files", folds: true },
    skill: { nounOne: "skill", nounMany: "skills", folds: true },
    dir: { nounOne: "dir", nounMany: "dirs", folds: true },
    search: { nounOne: "search", nounMany: "searches", folds: true },
    web: { nounOne: "fetch", nounMany: "fetches", folds: true },
    memory: { nounOne: "memory lookup", nounMany: "memory lookups", folds: true },
    subagent: { nounOne: "subagent", nounMany: "subagents", folds: true },
    data: { nounOne: "query", nounMany: "queries", folds: true },
    todo: { nounOne: "todo update", nounMany: "todo updates", folds: true },
    artifact: { nounOne: "artifact", nounMany: "artifacts", folds: true },
    command: { nounOne: "command", nounMany: "commands", folds: true },
    // Code Mode's `code` tool: a script whose own calls draw as their own rows.
    script: { nounOne: "script", nounMany: "scripts", folds: true },
    // Reading or killing a background shell — the noun is the shell, not the
    // command it is running (that row was already printed when it started).
    shell: { nounOne: "shell check", nounMany: "shell checks", folds: true },

    // Tools we did not write, named by the only thing we reliably know about
    // them — where they came from; see the layering note above.
    mcp: { nounOne: "MCP call", nounMany: "MCP calls", folds: true },
    extension: { nounOne: "extension call", nounMany: "extension calls", folds: true },

    edit: { nounOne: "edit", nounMany: "edits", folds: true },

    // A question folds once ANSWERED, carrying the answer in its receipt;
    // while it waits on the user it is running, and so stays on screen.
    ask: { nounOne: "question", nounMany: "questions", folds: true },

    // A custom UI is something to LOOK at — a table, a chart, the form the
    // user just filled in. Folded into a count it would be a UI nobody sees.
    ui: { nounOne: "UI", nounMany: "UIs", folds: false },

    // A plan is a document the user goes back and re-reads while the work
    // proceeds against it, and it renders as full markdown rather than a row
    // (isPlanSurface). Folding it into a count would hide the one thing on
    // screen that the rest of the turn is judged against.
    plan: { nounOne: "plan", nounMany: "plans", folds: false },

    // Thread teams (core teams/). Starting threads, waiting on them and a
    // thread's report are what the user follows a team by — each keeps its
    // own row. Messages and board notes are chatter between threads and fold
    // like any other run.
    spawn: { nounOne: "thread team", nounMany: "thread teams", folds: false },
    wait: { nounOne: "team wait", nounMany: "team waits", folds: false },
    report: { nounOne: "report", nounMany: "reports", folds: false },
    message: { nounOne: "message", nounMany: "messages", folds: true },
    board: { nounOne: "board update", nounMany: "board updates", folds: true },

    // The threads tool (core threads/): finding, starting, messaging and
    // reading other threads. Chatter like team mail, so it folds.
    thread: { nounOne: "thread call", nounMany: "thread calls", folds: true },
} as const satisfies Record<string, VerbGroupKind>;

export type VerbGroupKindId = keyof typeof KIND;

/** loop's builtin tools. Anything absent is somebody else's tool. */
const BUILTIN: Record<string, VerbGroupKindId> = {
    read: "file",
    skill: "skill",
    ls: "dir",
    tree: "dir",
    glob: "search",
    grep: "search",
    find: "search",
    websearch: "search",
    webfetch: "web",
    memory: "memory",
    task: "subagent",
    todo: "todo",
    bash: "command",
    code: "script",
    shells: "shell",
    edit: "edit",
    write: "edit",
    sql: "data",
    artifact: "artifact",
    ask: "ask",
    ui: "ui",
    plan: "plan",
    enter_plan_mode: "plan",
    exit_plan_mode: "plan",
    spawn_threads: "spawn",
    wait_for_team: "wait",
    report: "report",
    send_message: "message",
    team_board: "board",
    threads: "thread",
};

/**
 * The two tools whose INPUT is the deliverable — a plan document the user has
 * to read before deciding. Both render as full markdown in their box and
 * never fold into a group; a plan folded into a count is one nobody reads.
 * (`plan` ends the turn and hands off; `exit_plan_mode` lifts the gate and
 * keeps going — same surface, different exit.)
 */
export function isPlanSurface(toolName: string): boolean {
    return toolName === "plan" || toolName === "exit_plan_mode";
}

/** Explicit registrations — extensions naming their own tools' grammar. */
const registered = new Map<string, VerbGroupKindId>();

/**
 * Declare how a tool should be grouped and named:
 * `registerToolVerbGroup("fetch_issues", "web")`.
 *
 * This is the ONLY way a third-party tool gets a builtin's grammar, and it
 * beats every rule below it — deliberately, because a name is not evidence.
 * Without a registration a tool is described by where it came from, which is
 * the most we actually know about it.
 */
export function registerToolVerbGroup(toolName: string, kind: VerbGroupKindId): void {
    registered.set(toolName, kind);
}

/** Drop all registrations (extension reload, tests). */
export function clearToolVerbGroups(): void {
    registered.clear();
}

/** MCP tools arrive namespaced as `server__tool`. */
function isMcpToolName(toolName: string): boolean {
    return toolName.includes("__");
}

/** The kind id for a tool name — see the layering note at the top of the file. */
export function kindIdOf(toolName: string): VerbGroupKindId {
    const explicit = registered.get(toolName);
    if (explicit) return explicit;
    const builtin = BUILTIN[toolName];
    if (builtin) return builtin;
    // Not ours and not registered: say where it came from and nothing more.
    return isMcpToolName(toolName) ? "mcp" : "extension";
}

export function kindOf(toolName: string): VerbGroupKind {
    return KIND[kindIdOf(toolName)];
}

/** Whether a call of this tool joins a run at all. */
export function foldsEagerly(toolName: string): boolean {
    return kindOf(toolName).folds;
}

/** One entry a run counts: a thought, or a tool call. */
export type GroupMember = { kind: "thought" } | { kind: "tool"; toolName: string; isError: boolean };

const THOUGHT = { nounOne: "thought", nounMany: "thoughts" } as const;

/**
 * The counts in a run's header: one segment per kind in first-seen order,
 * joined with ", " — `2 thoughts, 3 files, 1 command` — plus how many calls
 * failed.
 *
 * Kinds are bucketed rather than tools, so `grep` + `glob` merge into one
 * "2 searches" while `read` + `skill` stay two honest segments.
 */
export function runCountLabel(members: readonly GroupMember[]): { text: string; failed: number } {
    const order: string[] = [];
    const counts = new Map<string, { n: number; nounOne: string; nounMany: string }>();
    let failed = 0;
    for (const m of members) {
        const id = m.kind === "thought" ? "thought" : kindIdOf(m.toolName);
        const bucket = counts.get(id);
        if (bucket) bucket.n++;
        else {
            order.push(id);
            counts.set(id, { n: 1, ...(m.kind === "thought" ? THOUGHT : KIND[id as VerbGroupKindId]) });
        }
        if (m.kind === "tool" && m.isError) failed++;
    }
    const text = order
        .map((id) => {
            const { n, nounOne, nounMany } = counts.get(id)!;
            return `${n} ${n === 1 ? nounOne : nounMany}`;
        })
        .join(", ");
    return { text, failed };
}
