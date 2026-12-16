import { findClaudeBinary, probeClaudeCode, withClaudeControl } from "./claude-code";
import { CLIENT_INFO, findCodexBinary, probeCodex } from "./codex";
import { CodexRpc } from "./codex-rpc";

/**
 * How much of a plan is left: what Claude Code's `/usage` and Codex's
 * `/status` show, for the account each CLI is signed in with. The CLIs are
 * asked and answer with their own login, so loop never handles a token, and
 * no prompt is sent, so asking uses none of the plan.
 */
export interface PlanLimitWindow {
    id: string;
    /** "5-hour", "Weekly", "Weekly · Fable". */
    label: string;
    /** "5h", "wk": for a glance. */
    shortLabel: string;
    usedPercent: number;
    /** Epoch ms. */
    resetsAt: number | null;
    /** Covers every model, so it belongs in the at-a-glance view. */
    general: boolean;
}

export interface PlanLimits {
    agent: "claude-code" | "codex-cli";
    plan?: string;
    /** Empty when the account has no plan limits (an API key pays per token). */
    windows: PlanLimitWindow[];
    /** Why there is no answer, in the CLI's words. */
    error?: string;
    checkedAt: number;
}

const FRESH_MS = 2 * 60_000;
/** Even an explicit refresh does not ask again within this: the numbers will not have moved. */
const MIN_INTERVAL_MS = 10_000;
const CODEX_TIMEOUT_MS = 15_000;

let cached: { at: number; limits: Promise<PlanLimits[]> } | undefined;

/** The limits of every signed-in agent that has them. */
export function readPlanLimits(opts: { refresh?: boolean } = {}): Promise<PlanLimits[]> {
    const maxAge = opts.refresh ? MIN_INTERVAL_MS : FRESH_MS;
    if (!cached || Date.now() - cached.at > maxAge) {
        cached = { at: Date.now(), limits: Promise.all([claudeLimits(), codexLimits()]).then((all) => all.flat()) };
    }
    return cached.limits;
}

async function claudeLimits(): Promise<PlanLimits[]> {
    const binary = findClaudeBinary();
    if (!binary || !(await probeClaudeCode())?.loggedIn) return [];
    return [
        await answered("claude-code", () =>
            withClaudeControl(binary, async (q) =>
                parseClaudeUsage(
                    await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
                ),
            ),
        ),
    ];
}

async function codexLimits(): Promise<PlanLimits[]> {
    const binary = findCodexBinary();
    if (!binary || !(await probeCodex())?.loggedIn) return [];
    return [await answered("codex-cli", async () => parseCodexRateLimits(await askCodex(binary)))];
}

async function answered(
    agent: PlanLimits["agent"],
    ask: () => Promise<Pick<PlanLimits, "plan" | "windows">>,
): Promise<PlanLimits> {
    try {
        return { agent, ...(await ask()), checkedAt: Date.now() };
    } catch (err) {
        return { agent, windows: [], error: err instanceof Error ? err.message : String(err), checkedAt: Date.now() };
    }
}

async function askCodex(binary: string): Promise<unknown> {
    const rpc = new CodexRpc(
        binary,
        [],
        {},
        {
            onNotification: () => {},
            onRequest: async (method) => {
                throw new Error(`loop does not answer ${method}`);
            },
        },
    );
    // Closing fails whatever is still pending, which is what ends a server that never answers.
    const timeout = setTimeout(() => void rpc.close(), CODEX_TIMEOUT_MS);
    try {
        await rpc.request("initialize", { clientInfo: CLIENT_INFO, capabilities: null });
        rpc.notify("initialized");
        return await rpc.request("account/rateLimits/read", {});
    } finally {
        clearTimeout(timeout);
        void rpc.close();
    }
}

// ---- reading the answers ------------------------------------------------------

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === "object" ? (value as Fields) : {});
const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** Claude Code's structured `/usage`. Read leniently: the SDK marks its shape as unstable. */
export function parseClaudeUsage(usage: unknown): Pick<PlanLimits, "plan" | "windows"> {
    const answer = fields(usage);
    const limits = fields(answer.rate_limits);
    const scoped = Array.isArray(limits.model_scoped) ? limits.model_scoped.map(fields) : [];
    const windows = [
        claudeWindow(limits.five_hour, { id: "five_hour", label: "5-hour", shortLabel: "5h", general: true }),
        claudeWindow(limits.seven_day, { id: "weekly", label: "Weekly", shortLabel: "wk", general: true }),
        ...scoped.map((model) => {
            const name = text(model.display_name) ?? "model";
            return claudeWindow(model, {
                id: `weekly:${name}`,
                label: `Weekly · ${name}`,
                shortLabel: `wk ${name}`,
                general: false,
            });
        }),
    ];
    return { ...planOf(answer.subscription_type), windows: windows.flat() };
}

function claudeWindow(
    raw: unknown,
    name: Pick<PlanLimitWindow, "id" | "label" | "shortLabel" | "general">,
): PlanLimitWindow[] {
    const { utilization, resets_at } = fields(raw);
    if (typeof utilization !== "number") return [];
    const resetsAt = Date.parse(text(resets_at) ?? "");
    return [{ ...name, usedPercent: utilization, resetsAt: Number.isNaN(resetsAt) ? null : resetsAt }];
}

/** Codex's `account/rateLimits/read`: one bucket for the plan, sometimes more for single models. */
export function parseCodexRateLimits(answer: unknown): Pick<PlanLimits, "plan" | "windows"> {
    const { rateLimits, rateLimitsByLimitId } = fields(answer);
    const main = fields(rateLimits);
    const others = Object.values(fields(rateLimitsByLimitId))
        .map(fields)
        .filter((bucket) => bucket.limitId !== main.limitId);
    return {
        ...planOf(main.planType),
        windows: [...codexBucket(main, true), ...others.flatMap((bucket) => codexBucket(bucket, false))],
    };
}

function codexBucket(bucket: Fields, general: boolean): PlanLimitWindow[] {
    const scope = general ? undefined : (text(bucket.limitName) ?? text(bucket.limitId));
    return ["primary", "secondary"].flatMap((slot) => {
        const { usedPercent, windowDurationMins, resetsAt } = fields(bucket[slot]);
        if (typeof usedPercent !== "number") return [];
        const name = windowName(typeof windowDurationMins === "number" ? windowDurationMins : undefined);
        return [
            {
                id: `${scope ?? "plan"}:${slot}`,
                label: scope ? `${name.label} · ${scope}` : name.label,
                shortLabel: scope ? `${name.shortLabel} ${scope}` : name.shortLabel,
                usedPercent,
                resetsAt: typeof resetsAt === "number" ? resetsAt * 1000 : null,
                general,
            },
        ];
    });
}

const HOUR = 60;
const DAY = 24 * HOUR;

function windowName(minutes: number | undefined): { label: string; shortLabel: string } {
    if (minutes === undefined) return { label: "Plan", shortLabel: "plan" };
    if (minutes === 7 * DAY) return { label: "Weekly", shortLabel: "wk" };
    if (minutes >= 28 * DAY && minutes <= 31 * DAY) return { label: "Monthly", shortLabel: "mo" };
    if (minutes >= DAY)
        return { label: `${Math.round(minutes / DAY)}-day`, shortLabel: `${Math.round(minutes / DAY)}d` };
    const hours = Math.max(1, Math.round(minutes / HOUR));
    return { label: `${hours}-hour`, shortLabel: `${hours}h` };
}

function planOf(value: unknown): { plan?: string } {
    const plan = text(value);
    return plan ? { plan: plan.charAt(0).toUpperCase() + plan.slice(1) } : {};
}
