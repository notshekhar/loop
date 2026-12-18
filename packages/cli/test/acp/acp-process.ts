/**
 * The real `loop acp`, in a subprocess with a throwaway HOME, driven by the
 * ACP SDK's own client — the seam fx and Zed see. Nothing here touches the
 * user's ~/.loop.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    client,
    ndJsonStream,
    type ClientContext,
    type CreateElicitationRequest,
    type CreateElicitationResponse,
    type RequestPermissionRequest,
    type RequestPermissionResponse,
    type SessionNotification,
} from "@agentclientprotocol/sdk/unstable";

const CLI = join(import.meta.dir, "..", "..", "src", "cli.ts");
export const MODEL = "custom:fixture/fixture";

export interface FakeHome {
    home: string;
    /** A project folder inside it, where sessions run. */
    project: string;
    remove(): void;
}

/** A HOME whose loop talks to `modelUrl` and has `settings` on top of a default model. */
export function fakeHome(modelUrl: string, settings: Record<string, unknown> = {}): FakeHome {
    const home = mkdtempSync(join(tmpdir(), "loop-acp-"));
    const project = join(home, "project");
    mkdirSync(project, { recursive: true });
    const dir = join(home, ".loop");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ defaultModel: MODEL, ...settings }));
    writeFileSync(
        join(dir, "auth.json"),
        JSON.stringify({
            active: "custom:fixture",
            customProviders: {
                fixture: {
                    name: "fixture",
                    sdk: "anthropic",
                    baseURL: modelUrl,
                    apiKey: "fixture",
                    auth: { kind: "apikey", apiKey: "fixture" },
                    models: [{ id: "fixture", contextWindow: 100000, maxOutput: 4096 }],
                },
            },
        }),
    );
    return { home, project, remove: () => rmSync(home, { recursive: true, force: true }) };
}

export interface Recorder {
    updates: SessionNotification[];
    permissions: RequestPermissionRequest[];
    forms: CreateElicitationRequest[];
    /** The updates of one kind for one session, in order. */
    of<K extends SessionNotification["update"]["sessionUpdate"]>(
        sessionId: string,
        kind: K,
    ): Extract<SessionNotification["update"], { sessionUpdate: K }>[];
}

export interface ClientScript {
    permission?: (req: RequestPermissionRequest) => RequestPermissionResponse | Promise<RequestPermissionResponse>;
    /** Set to answer forms; the client then advertises form elicitation. */
    elicit?: (req: CreateElicitationRequest) => CreateElicitationResponse;
}

function recorder(): Recorder {
    const updates: SessionNotification[] = [];
    return {
        updates,
        permissions: [],
        forms: [],
        of: (sessionId, kind) =>
            updates
                .filter((n) => n.sessionId === sessionId && n.update.sessionUpdate === kind)
                .map((n) => n.update) as never,
    };
}

/**
 * Start `loop acp` in `home`, connect, initialize, run `op`, then close stdin
 * and wait for the process to leave. Returns what `op` returned.
 */
export async function withLoopAcp<T>(
    home: FakeHome,
    op: (agent: ClientContext, seen: Recorder) => Promise<T>,
    script: ClientScript = {},
): Promise<T> {
    const proc = Bun.spawn(["bun", CLI, "acp"], {
        cwd: home.project,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
        env: { ...process.env, HOME: home.home, LOOP_SKIP_VERSION_CHECK: "1", LOOP_SOUND: "0" },
    });
    const seen = recorder();
    const output = new WritableStream<Uint8Array>({
        write(chunk) {
            proc.stdin.write(chunk);
            proc.stdin.flush();
        },
    });
    const app = client({ name: "test" })
        .onNotification("session/update", ({ params }) => {
            seen.updates.push(params);
        })
        .onRequest("session/request_permission", async ({ params }) => {
            seen.permissions.push(params);
            return script.permission ? script.permission(params) : { outcome: { outcome: "cancelled" } };
        })
        .onRequest("elicitation/create", ({ params }) => {
            seen.forms.push(params);
            return script.elicit ? script.elicit(params) : { action: "cancel" };
        });
    try {
        return await app.connectWith(ndJsonStream(output, proc.stdout), async (agent) => {
            await agent.request("initialize", {
                protocolVersion: 1,
                clientCapabilities: script.elicit ? { elicitation: { form: {} } } : {},
            });
            return op(agent, seen);
        });
    } finally {
        proc.stdin.end();
        const exited = await Promise.race([proc.exited.then(() => true), Bun.sleep(5_000).then(() => false)]);
        if (!exited) proc.kill();
    }
}

/** Allow-once, for a permission prompt. */
export const allowOnce = (): RequestPermissionResponse => ({ outcome: { outcome: "selected", optionId: "once" } });
