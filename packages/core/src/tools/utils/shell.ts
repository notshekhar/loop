import { getConfigDir } from "../../brand";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";

export function getBinDir(): string {
    return join(getConfigDir(), "bin");
}

export interface ShellConfig {
    shell: string;
    args: string[];
}

function findBashOnPath(): string | null {
    if (process.platform === "win32") {
        try {
            const r = spawnSync("where", ["bash.exe"], { encoding: "utf-8", timeout: 5000 });
            if (r.status === 0 && r.stdout) {
                const first = r.stdout.trim().split(/\r?\n/)[0];
                if (first && existsSync(first)) return first;
            }
        } catch {}
        return null;
    }
    try {
        const r = spawnSync("which", ["bash"], { encoding: "utf-8", timeout: 5000 });
        if (r.status === 0 && r.stdout) {
            const first = r.stdout.trim().split(/\r?\n/)[0];
            if (first) return first;
        }
    } catch {}
    return null;
}

export function getShellConfig(customShellPath?: string): ShellConfig {
    if (customShellPath) {
        if (existsSync(customShellPath)) return { shell: customShellPath, args: ["-c"] };
        throw new Error(`Custom shell path not found: ${customShellPath}`);
    }
    if (process.platform === "win32") {
        const paths: string[] = [];
        if (process.env.ProgramFiles) paths.push(`${process.env.ProgramFiles}\\Git\\bin\\bash.exe`);
        if (process.env["ProgramFiles(x86)"]) paths.push(`${process.env["ProgramFiles(x86)"]}\\Git\\bin\\bash.exe`);
        for (const p of paths) if (existsSync(p)) return { shell: p, args: ["-c"] };
        const onPath = findBashOnPath();
        if (onPath) return { shell: onPath, args: ["-c"] };
        throw new Error(
            "No bash shell found. Install Git for Windows, add bash to PATH, or set shellPath in settings.json.",
        );
    }
    if (existsSync("/bin/bash")) return { shell: "/bin/bash", args: ["-c"] };
    const onPath = findBashOnPath();
    if (onPath) return { shell: onPath, args: ["-c"] };
    return { shell: "sh", args: ["-c"] };
}

export function getShellEnv(): NodeJS.ProcessEnv {
    const binDir = getBinDir();
    const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === "path") ?? "PATH";
    const cur = process.env[pathKey] ?? "";
    const entries = cur.split(delimiter).filter(Boolean);
    const updated = entries.includes(binDir) ? cur : [binDir, cur].filter(Boolean).join(delimiter);
    return { ...process.env, [pathKey]: updated };
}

/**
 * Terminal escape sequences: CSI (colours, cursor moves), OSC (titles, links),
 * charset selects and the two-byte forms. Dropping only the ESC byte would
 * leave `[32m` in the text — noise a model pays tokens to read.
 */
const ESCAPE_SEQUENCE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[@-_7-8=>]/g;
/** Control characters other than tab, newline and carriage return, plus the interlinear annotation marks. */
const CONTROL_CHARACTER = /[\x00-\x08\x0b\x0c\x0e-\x1f\ufff9-\ufffb]/g;

export function sanitizeBinaryOutput(str: string): string {
    return str.replace(ESCAPE_SEQUENCE, "").replace(CONTROL_CHARACTER, "");
}

const trackedDetachedChildPids = new Set<number>();
export function trackDetachedChildPid(pid: number): void {
    trackedDetachedChildPids.add(pid);
}
export function untrackDetachedChildPid(pid: number): void {
    trackedDetachedChildPids.delete(pid);
}
export function killTrackedDetachedChildren(): void {
    for (const pid of trackedDetachedChildPids) killProcessTree(pid);
    trackedDetachedChildPids.clear();
}

export function killProcessTree(pid: number): void {
    if (process.platform === "win32") {
        try {
            spawn("taskkill", ["/F", "/T", "/PID", String(pid)], { stdio: "ignore", detached: true });
        } catch {}
    } else {
        try {
            process.kill(-pid, "SIGKILL");
        } catch {
            try {
                process.kill(pid, "SIGKILL");
            } catch {}
        }
    }
}

/**
 * How long a stopped shell gets to clean up before it is killed outright:
 * long enough for `docker compose` to take its containers down or a watcher to
 * drop its lock file, short enough that "stop" still feels immediate.
 */
export const STOP_GRACE_MS = 2000;

/** Whether any process in the group led by `pid` is still alive. */
function groupAlive(pid: number): boolean {
    try {
        process.kill(-pid, 0);
        return true;
    } catch {
        return false;
    }
}

/**
 * Ask a detached process tree to stop (SIGTERM to its group), then SIGKILL
 * whatever is left after the grace period. The way out of loop itself must not
 * wait for this — it uses killProcessTree, which is synchronous.
 */
export function stopProcessTree(pid: number, graceMs = STOP_GRACE_MS): void {
    if (process.platform === "win32") return killProcessTree(pid);
    try {
        process.kill(-pid, "SIGTERM");
    } catch {
        return killProcessTree(pid);
    }
    const timer = setTimeout(() => {
        if (groupAlive(pid)) killProcessTree(pid);
    }, graceMs);
    timer.unref?.();
}
