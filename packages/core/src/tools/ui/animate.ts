/**
 * Motion for a `ui` spec. A spec has no clock of its own — json-render props
 * only read state — so a spec may carry an `animate` block that moves state
 * over time, and the elements read the moving values with `$state` /
 * `$template` / `$cond` exactly as they read anything else:
 *
 *   "animate": {
 *     "tweens": [{ "path": "/load", "from": 0, "to": 0.72, "ms": 1200, "ease": "out" }],
 *     "cycles": [{ "path": "/spin", "values": ["◐", "◓", "◑", "◒"], "ms": 120 }]
 *   }
 *
 * A tween moves a number (or each number of an array) from `from` to `to`; a
 * cycle steps through a list of any values. Both can play once, loop, or (a
 * tween) bounce. Every value is a pure function of the time since the UI was
 * first drawn, so the terminal and the desktop show the same frame at the same
 * moment and a renderer can skip frames freely.
 *
 * Runtime-import-free: the desktop app imports this file directly.
 */

export type UiEase = "linear" | "in" | "out" | "inOut";
export type UiRepeat = "once" | "loop" | "bounce";

export interface UiTween {
    readonly path: string;
    readonly from: number | readonly number[];
    readonly to: number | readonly number[];
    readonly ms: number;
    readonly delay: number;
    readonly ease: UiEase;
    readonly repeat: UiRepeat;
    /** Decimal places kept, so "72.4%" does not flicker through 72.4381…; default 3. */
    readonly round: number;
}

export interface UiCycle {
    readonly path: string;
    readonly values: readonly unknown[];
    /** How long each value shows. */
    readonly ms: number;
    readonly delay: number;
    readonly repeat: Exclude<UiRepeat, "bounce">;
}

export interface UiAnimation {
    /** Frames a second a renderer should aim for. */
    readonly fps: number;
    readonly tweens: readonly UiTween[];
    readonly cycles: readonly UiCycle[];
}

/** Bounds that keep one UI from being a CPU sink or a payload bomb. */
const LIMITS = { tracks: 32, values: 256, minMs: 16, maxMs: 600_000, fps: { min: 1, max: 30, default: 15 }, round: 6 };
const EASES: ReadonlySet<string> = new Set(["linear", "in", "out", "inOut"]);
const REPEATS: ReadonlySet<string> = new Set(["once", "loop", "bounce"]);

export type UiAnimationCheck = { ok: true; animation: UiAnimation | null } | { ok: false; error: string };

/** The spec without its `animate` block, and the block itself — json-render's own check knows nothing of it. */
export function splitAnimation(spec: unknown): { spec: unknown; animate: unknown } {
    if (!spec || typeof spec !== "object" || Array.isArray(spec) || !("animate" in spec)) {
        return { spec, animate: undefined };
    }
    const { animate, ...rest } = spec as Record<string, unknown>;
    return { spec: rest, animate };
}

/** Check an `animate` block; the error text goes straight back to the model. */
export function checkUiAnimation(raw: unknown): UiAnimationCheck {
    if (raw === undefined || raw === null) return { ok: true, animation: null };
    if (typeof raw !== "object" || Array.isArray(raw)) return fail("animate must be an object { tweens?, cycles?, fps? }.");
    const block = raw as Record<string, unknown>;
    const fps = block.fps === undefined ? LIMITS.fps.default : block.fps;
    if (typeof fps !== "number" || fps < LIMITS.fps.min || fps > LIMITS.fps.max) {
        return fail(`animate.fps must be a number from ${LIMITS.fps.min} to ${LIMITS.fps.max}.`);
    }
    const tweens = listOf(block.tweens, "tweens");
    if (typeof tweens === "string") return fail(tweens);
    const cycles = listOf(block.cycles, "cycles");
    if (typeof cycles === "string") return fail(cycles);
    if (tweens.length + cycles.length > LIMITS.tracks) return fail(`animate has more than ${LIMITS.tracks} tweens and cycles.`);
    const parsedTweens: UiTween[] = [];
    for (const [i, t] of tweens.entries()) {
        const tween = parseTween(t, `animate.tweens[${i}]`);
        if (typeof tween === "string") return fail(tween);
        parsedTweens.push(tween);
    }
    const parsedCycles: UiCycle[] = [];
    for (const [i, c] of cycles.entries()) {
        const cycle = parseCycle(c, `animate.cycles[${i}]`);
        if (typeof cycle === "string") return fail(cycle);
        parsedCycles.push(cycle);
    }
    if (parsedTweens.length + parsedCycles.length === 0) return { ok: true, animation: null };
    return { ok: true, animation: { fps, tweens: parsedTweens, cycles: parsedCycles } };
}

/** Every animated path's value `elapsedMs` after the UI was first drawn. */
export function animationValues(animation: UiAnimation, elapsedMs: number): Array<[path: string, value: unknown]> {
    return [
        ...animation.tweens.map((t): [string, unknown] => [t.path, tweenValue(t, elapsedMs)]),
        ...animation.cycles.map((c): [string, unknown] => [c.path, cycleValue(c, elapsedMs)]),
    ];
}

/** Whether nothing will move again: every track plays once and has played. */
export function animationSettled(animation: UiAnimation, elapsedMs: number): boolean {
    return (
        animation.tweens.every((t) => t.repeat === "once" && elapsedMs >= t.delay + t.ms) &&
        animation.cycles.every((c) => c.repeat === "once" && elapsedMs >= c.delay + c.ms * c.values.length)
    );
}

/** Milliseconds between frames for this animation. */
export function frameIntervalMs(animation: UiAnimation): number {
    return Math.round(1000 / animation.fps);
}

function fail(error: string): { ok: false; error: string } {
    return { ok: false, error };
}

function listOf(value: unknown, name: string): unknown[] | string {
    if (value === undefined) return [];
    return Array.isArray(value) ? value : `animate.${name} must be an array.`;
}

function isStatePath(path: unknown): path is string {
    return typeof path === "string" && path.startsWith("/") && path.length > 1;
}

function msOf(value: unknown, fallback: number | undefined, where: string): number | string {
    const ms = value === undefined ? fallback : value;
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms > LIMITS.maxMs || ms < (fallback === 0 ? 0 : LIMITS.minMs)) {
        return `${where} must be a number of milliseconds up to ${LIMITS.maxMs}.`;
    }
    return ms;
}

function isNumbers(value: unknown): value is number | number[] {
    if (typeof value === "number") return Number.isFinite(value);
    return Array.isArray(value) && value.length <= LIMITS.values && value.every((n) => typeof n === "number" && Number.isFinite(n));
}

function parseTween(raw: unknown, at: string): UiTween | string {
    if (!raw || typeof raw !== "object") return `${at} must be an object { path, from, to, ms }.`;
    const t = raw as Record<string, unknown>;
    if (!isStatePath(t.path)) return `${at}.path must be a state path like "/progress".`;
    if (!isNumbers(t.from) || !isNumbers(t.to)) return `${at}: from and to must be numbers, or arrays of numbers.`;
    if (Array.isArray(t.from) !== Array.isArray(t.to) || (Array.isArray(t.from) && t.from.length !== (t.to as number[]).length)) {
        return `${at}: from and to must both be numbers, or arrays of the same length.`;
    }
    const ms = msOf(t.ms, undefined, `${at}.ms`);
    if (typeof ms === "string") return ms;
    const delay = msOf(t.delay, 0, `${at}.delay`);
    if (typeof delay === "string") return delay;
    const ease = t.ease ?? "inOut";
    if (typeof ease !== "string" || !EASES.has(ease)) return `${at}.ease must be one of linear, in, out, inOut.`;
    const repeat = t.repeat ?? "once";
    if (typeof repeat !== "string" || !REPEATS.has(repeat)) return `${at}.repeat must be once, loop or bounce.`;
    const round = t.round ?? 3;
    if (typeof round !== "number" || !Number.isInteger(round) || round < 0 || round > LIMITS.round) {
        return `${at}.round must be a whole number of decimal places, 0 to ${LIMITS.round}.`;
    }
    return { path: t.path, from: t.from, to: t.to, ms, delay, ease: ease as UiEase, repeat: repeat as UiRepeat, round };
}

function parseCycle(raw: unknown, at: string): UiCycle | string {
    if (!raw || typeof raw !== "object") return `${at} must be an object { path, values, ms }.`;
    const c = raw as Record<string, unknown>;
    if (!isStatePath(c.path)) return `${at}.path must be a state path like "/frame".`;
    if (!Array.isArray(c.values) || c.values.length === 0 || c.values.length > LIMITS.values) {
        return `${at}.values must be a list of 1 to ${LIMITS.values} values.`;
    }
    const ms = msOf(c.ms, undefined, `${at}.ms`);
    if (typeof ms === "string") return ms;
    const delay = msOf(c.delay, 0, `${at}.delay`);
    if (typeof delay === "string") return delay;
    const repeat = c.repeat ?? "loop";
    if (repeat !== "once" && repeat !== "loop") return `${at}.repeat must be once or loop.`;
    return { path: c.path, values: c.values, ms, delay, repeat };
}

const EASE: Record<UiEase, (x: number) => number> = {
    linear: (x) => x,
    in: (x) => x * x * x,
    out: (x) => 1 - (1 - x) ** 3,
    inOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
};

/** How far through its run (0..1) a track is, after repeat is applied. */
function progress(elapsedMs: number, delay: number, ms: number, repeat: UiRepeat): number {
    const t = Math.max(0, elapsedMs - delay) / ms;
    if (repeat === "once") return Math.min(1, t);
    if (repeat === "loop") return t % 1;
    const phase = t % 2;
    return phase <= 1 ? phase : 2 - phase;
}

function roundTo(value: number, places: number): number {
    const scale = 10 ** places;
    return Math.round(value * scale) / scale;
}

function tweenValue(t: UiTween, elapsedMs: number): number | number[] {
    const k = EASE[t.ease](progress(elapsedMs, t.delay, t.ms, t.repeat));
    const at = (from: number, to: number) => roundTo(from + (to - from) * k, t.round);
    if (typeof t.from === "number") return at(t.from, t.to as number);
    const to = t.to as readonly number[];
    return t.from.map((from, i) => at(from, to[i]!));
}

function cycleValue(c: UiCycle, elapsedMs: number): unknown {
    const step = Math.floor(Math.max(0, elapsedMs - c.delay) / c.ms);
    const index = c.repeat === "loop" ? step % c.values.length : Math.min(step, c.values.length - 1);
    return c.values[index];
}
