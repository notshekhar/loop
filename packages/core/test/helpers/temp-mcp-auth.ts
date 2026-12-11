import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "bun:test";
import { setMcpAuthPathForTests } from "../../src/mcp/oauth";

/**
 * Give every test in the file its own MCP login store, so an OAuth test never
 * writes to the real ~/.loop/mcp-auth.json. Setting HOME would not do it:
 * Bun's homedir() ignores runtime changes to it.
 */
export function useTempMcpAuth(): void {
    let dir: string | null = null;
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "loop-mcp-auth-"));
        setMcpAuthPathForTests(join(dir, "mcp-auth.json"));
    });
    afterEach(() => {
        if (!dir) return;
        setMcpAuthPathForTests(null);
        rmSync(dir, { recursive: true, force: true });
        dir = null;
    });
}
