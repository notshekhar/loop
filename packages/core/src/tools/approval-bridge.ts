/**
 * UI bridge for tool approval prompts. Core cannot depend on the CLI's TUI,
 * so the interactive confirm flow is injected here at startup, exactly like
 * the ask tool's bridge. The registry doubles as the availability signal:
 * print mode never registers a bridge, so prompting features are inert there
 * (ask permission rules fail closed with a refusal instead). `loop rpc` /
 * `loop serve` register one that puts the prompt to the desktop and web
 * clients (rpc/server/approvals.ts).
 *
 * One bridge serves every prompt kind — bash commands (the original
 * bashApprove flow), path-rule prompts on file tools, the plan-mode
 * entry/exit confirmations, and a native agent's own tools (Claude Code's
 * Edit, WebFetch, MCP calls…) — distinguished by `kind` so the UI can word
 * each one.
 */

/**
 * "tool": a native agent's tool call. Its `patterns` are the agent's own
 * permission rules (`Edit(src/**)`), which the AGENT remembers on
 * always/never — loop persists nothing for this kind.
 */
export type ApprovalKind = "bash" | "path" | "plan" | "exit-plan" | "tool";

export interface BashApprovalRequest {
    /** What kind of approval this is; absent = "bash" (pre-kind callers). */
    kind?: ApprovalKind;
    /** The raw command the model asked to run (pre commandPrefix), the file
     * path being touched, or a plan-mode entry/exit summary — per `kind`. */
    command: string;
    /** Working directory the command would run in. */
    cwd: string;
    /** Patterns "always allow" / "never allow" would persist (shown so the
     * choice is informed). Empty = only once/deny offered. */
    patterns: string[];
    /** Optional prompt headline override (e.g. the rule that forced the ask). */
    title?: string;
}

/**
 * once = run this time only · always = run + persist `patterns` as allows ·
 * never = refuse + persist `patterns` as denies · deny = refuse this time.
 */
export type BashApprovalDecision = "once" | "always" | "never" | "deny";

export interface BashApprovalBridge {
    /**
     * Show the prompt and resolve with the user's decision. Must resolve
     * promptly ("deny") when `signal` aborts, and must always restore the
     * editor UI on exit. Concurrent calls (parallel tool calls) must serialize.
     */
    confirm(req: BashApprovalRequest, opts?: { signal?: AbortSignal }): Promise<BashApprovalDecision>;
}

let bridge: BashApprovalBridge | null = null;

/** CLI (interactive mode only) registers its implementation at startup. */
export function setBashApprovalBridge(b: BashApprovalBridge | null): void {
    bridge = b;
}

export function getBashApprovalBridge(): BashApprovalBridge | null {
    return bridge;
}

/** One answer a prompt offers — the same list in the terminal and the desktop app. */
export interface ApprovalChoice {
    decision: BashApprovalDecision;
    label: string;
    description: string;
}

/**
 * What a prompt offers. Bash and agent-tool prompts add the remembered
 * always (and, for bash, never) when there are patterns to remember; an
 * agent keeps only allow rules, so an agent tool has no "never". Path and
 * plan prompts are once-or-deny.
 */
export function approvalChoices(req: BashApprovalRequest): ApprovalChoice[] {
    const kind = req.kind ?? "bash";
    const persistable = (kind === "bash" || kind === "tool") && req.patterns.length > 0;
    return [onceChoice(kind), ...(persistable ? rememberedChoices(kind, req.patterns) : []), denyChoice(kind)];
}

function onceChoice(kind: ApprovalKind): ApprovalChoice {
    if (kind === "exit-plan") {
        return {
            decision: "once",
            label: "implement it",
            description: "approve the plan — plan mode off, the agent builds it now",
        };
    }
    return {
        decision: "once",
        label: kind === "bash" ? "allow once" : "allow",
        description: "approve this time; ask again next time",
    };
}

function rememberedChoices(kind: ApprovalKind, patterns: readonly string[]): ApprovalChoice[] {
    const list = patterns.join(", ");
    if (kind === "tool") {
        return [{ decision: "always", label: "always allow", description: `the agent stops asking for: ${list}` }];
    }
    return [
        { decision: "always", label: "always allow (this project)", description: `stop asking here for: ${list}` },
        { decision: "never", label: "never allow", description: `refuse and add to the denylist: ${list}` },
    ];
}

function denyChoice(kind: ApprovalKind): ApprovalChoice {
    if (kind === "exit-plan") {
        return {
            decision: "deny",
            label: "keep planning",
            description: "stay in plan mode — tell the agent what to change",
        };
    }
    return { decision: "deny", label: "deny", description: "refuse — the agent is told you declined" };
}
