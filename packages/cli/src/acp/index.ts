/**
 * `loop acp`: loop as an Agent Client Protocol agent on stdin/stdout, the way
 * fx, Zed and any ACP-registry client launch an agent.
 *
 * stdout is the protocol channel: one stray line from anything (a library's
 * console.log, a startup notice, a raw process.stdout.write) is a parse error
 * on the client's side. So the real stdout writer is kept for JSON-RPC alone,
 * and everything else that reaches for stdout lands on stderr — set up BEFORE
 * core loads, since module evaluation is the first thing that could print.
 */
import { Readable } from "node:stream";

export async function runAcp(version: string): Promise<void> {
    const protocolWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
    const toStderr = (...args: unknown[]) => console.error(...args);
    console.log = toStderr;
    console.info = toStderr;
    console.debug = toStderr;

    const [{ ndJsonStream }, { closeAllSessionMcpServers, closeDb, getExtensionHost }, { inProcessHost }, { loopAgent }] =
        await Promise.all([
            import("@agentclientprotocol/sdk/unstable"),
            import("@notshekhar/loop-core"),
            import("./host"),
            import("./agent"),
        ]);
    const output = new WritableStream<Uint8Array>({
        write: (chunk) =>
            new Promise((resolve, reject) => protocolWrite(chunk, (err) => (err ? reject(err) : resolve()))),
    });
    const input = Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>;

    const host = inProcessHost(version);
    const { app, sessions } = loopAgent(host, version);
    const connection = app.connect(ndJsonStream(output, input));

    let leaving = false;
    const leave = async () => {
        if (leaving) return;
        leaving = true;
        await sessions.closeAll();
        host.dispose();
        await closeAllSessionMcpServers();
        await getExtensionHost().close();
        closeDb();
        process.exit(0);
    };
    void connection.closed.then(leave);
    process.on("SIGTERM", () => void leave());
    process.on("SIGINT", () => void leave());
}
