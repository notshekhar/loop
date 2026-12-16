/**
 * The desktop's in-process core must offer the `ui` tool: the desktop draws
 * its calls (apps/web LoopUiRow). Without `uiSurface` the core never offered
 * it, so the setting did nothing in the app.
 *
 * Run in a subprocess: starting the core loads extensions and registers tools
 * process-wide, which would leak into every test file after this one.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "loop-desktop-core-home-"));
const project = mkdtempSync(join(tmpdir(), "loop-desktop-core-cwd-"));

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

const PROBE = `
const { isUiAvailable } = await import(${JSON.stringify(join(import.meta.dir, "../../../packages/core/src/tools/ui/surface.ts"))});
const { CoreHost } = await import(${JSON.stringify(join(import.meta.dir, "coreHost.ts"))});
const host = new CoreHost({ cwd: ${JSON.stringify(project)} });
host.start();
console.log(JSON.stringify({ ui: isUiAvailable() }));
host.stop();
process.exit(0);
`;

describe("the desktop's in-process core", () => {
  test("offers the ui tool, because the desktop draws it", async () => {
    const child = Bun.spawn(["bun", "-e", PROBE], {
      cwd: project,
      env: { ...process.env, HOME: home, LOOP_SKIP_VERSION_CHECK: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    await child.exited;
    const line = out.trim().split("\n").at(-1) ?? "";
    expect({ line, err: line ? "" : err }).toMatchObject({ line: JSON.stringify({ ui: true }) });
  }, 30_000);
});
