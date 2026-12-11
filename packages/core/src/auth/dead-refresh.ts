/**
 * Refresh tokens the server has already turned down.
 *
 * A rejected refresh token never works again, but nothing used to remember
 * the rejection: every launch tried it once more. With a ChatGPT sign-in that
 * had expired two months earlier, that was a ~0.5 s round trip to the token
 * endpoint on every start, ending in the same 400. Only the token's hash is
 * kept, so signing in again (a new token) clears the block by itself.
 *
 * Kept in its own file rather than in auth.json, whose shape pi shares.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { authStore } from "./storage";

/** OAuth error codes after which the refresh token is dead and only a new sign-in helps. */
export const DEAD_REFRESH_ERRORS: ReadonlySet<string> = new Set([
    "invalid_grant",
    "invalid_refresh_token",
    "token_expired",
    "refresh_token_expired",
    "refresh_token_invalidated",
    "refresh_token_reused",
]);

/** Whether a refresh failed because the token is dead — not a network blip, which may pass. */
export function isDeadRefreshError(err: unknown): boolean {
    const code = (err as { code?: unknown } | null)?.code;
    if (typeof code === "string" && DEAD_REFRESH_ERRORS.has(code)) return true;
    const message = err instanceof Error ? err.message : "";
    return [...DEAD_REFRESH_ERRORS].some((c) => message.includes(`"${c}"`));
}

/** Beside auth.json, wherever that lives. */
const file = () => join(dirname(authStore.path), "oauth-dead-refresh.json");

function hashOf(refreshToken: string): string {
    return createHash("sha256").update(refreshToken).digest("hex");
}

function read(): Record<string, string> {
    const path = file();
    if (!existsSync(path)) return {};
    try {
        return JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
    } catch {
        return {};
    }
}

/** True when this provider's refresh token was already rejected. */
export function isRefreshKnownDead(provider: string, refreshToken: unknown): boolean {
    return typeof refreshToken === "string" && read()[provider] === hashOf(refreshToken);
}

/** Remember that this provider's refresh token was rejected. */
export function markRefreshDead(provider: string, refreshToken: unknown): void {
    if (typeof refreshToken !== "string") return;
    try {
        writeFileSync(file(), JSON.stringify({ ...read(), [provider]: hashOf(refreshToken) }, null, 2));
    } catch {
        // Unwritable config dir: the next launch simply tries once more.
    }
}
