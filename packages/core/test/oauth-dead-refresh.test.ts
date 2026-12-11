/**
 * A refresh token the server turned down is not tried again: an expired
 * ChatGPT sign-in used to cost a token-endpoint round trip on every launch.
 * The auth store lives in a temp dir, and fetch is faked, so nothing reaches
 * the real ~/.loop or the network.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, mock, test } from "bun:test";

/**
 * An in-memory auth store whose file sits in a temp dir — the dead-token list
 * is kept beside it. Mocked rather than relocated: other files mock this module
 * too, and bun module mocks leak across files.
 */
class MemStore {
    path = "";
    all: Record<string, unknown> = { providers: {}, active: null };
    get(key: string): unknown {
        return this.all[key];
    }
    set(key: string, value: unknown): void {
        this.all = { ...this.all, [key]: value };
    }
    refresh(): void {}
}
const authStore = new MemStore();
const realStorage = await import("../src/auth/storage");
mock.module("../src/auth/storage", () => ({ ...realStorage, authStore }));
// The cross-process lock lives in the real config dir; one process needs none.
const realLock = await import("../src/auth/refresh-lock");
mock.module("../src/auth/refresh-lock", () => ({
    ...realLock,
    withAuthLock: <T>(fn: () => Promise<T>) => fn(),
}));
const { resolveOAuthCreds } = await import("../src/auth");

const realFetch = globalThis.fetch;
let dir: string;
let tokenRequests = 0;

function signedIn(refresh: string): void {
    authStore.all = {
        active: null,
        providers: {
            "openai-chatgpt": {
                mode: "oauth",
                provider: "openai-chatgpt",
                creds: { access: "a", refresh, expires: Date.now() - 1000, clientId: "c" },
            },
        },
    };
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "loop-auth-"));
    authStore.path = join(dir, "auth.json");
    tokenRequests = 0;
    globalThis.fetch = (async () => {
        tokenRequests++;
        return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    }) as unknown as typeof fetch;
});

afterEach(() => {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
});

test("a rejected refresh token is asked about once, then never again", async () => {
    signedIn("dead-token");
    expect(await resolveOAuthCreds("openai-chatgpt")).toBeNull();
    expect(await resolveOAuthCreds("openai-chatgpt")).toBeNull();
    expect(tokenRequests).toBe(1);
});

test("signing in again (a new token) is tried as normal", async () => {
    signedIn("dead-token");
    await resolveOAuthCreds("openai-chatgpt");
    signedIn("fresh-token");
    await resolveOAuthCreds("openai-chatgpt");
    expect(tokenRequests).toBe(2);
});

test("a network failure is not remembered", async () => {
    globalThis.fetch = (async () => {
        tokenRequests++;
        throw new Error("offline");
    }) as unknown as typeof fetch;
    signedIn("token");
    await resolveOAuthCreds("openai-chatgpt");
    await resolveOAuthCreds("openai-chatgpt");
    expect(tokenRequests).toBe(2);
});
