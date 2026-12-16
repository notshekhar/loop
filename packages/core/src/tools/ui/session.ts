/**
 * One live UI's state and actions — the part of a json-render app that is not
 * drawing.
 *
 * Modelled on `@json-render/tui`'s `createSession` (src/machine.ts,
 * Apache-2.0) but much smaller: the `ui` tool receives a whole spec, so there
 * is no patch stream to consume, and the store, action resolution and
 * onSuccess/onError chains all come from `@json-render/core`. What is left is
 * the built-in actions, confirmation, watches and submitting.
 *
 * A session never closes. The UI lives in the chat for as long as the chat
 * is open, so `exit` does not end it — it SUBMITS: listeners get the result,
 * and the user can keep using the UI and submit again.
 */
import {
    createStateStore,
    DEFAULT_MAX_ACTION_STEPS,
    executeAction,
    getByPath,
    resolveAction,
    resolveActionParam,
    type ActionBinding,
    type ActionConfirm,
    type PropResolutionContext,
    type ResolvedAction,
    type Spec,
    type StateModel,
    type StateStore,
} from "@json-render/core";
import type { UiSubmission } from "./outcome";

/** The repeat scope an action fired from, so `$item` / `$index` params resolve. */
export interface UiTriggerScope {
    item?: unknown;
    index?: number;
    basePath?: string;
}

/** A confirmation an action asked for, waiting on the user's yes or no. */
export interface UiConfirmation extends ActionConfirm {
    accept(): void;
    cancel(): void;
}

export interface UiSession {
    readonly spec: Spec;
    readonly state: StateModel;
    readonly confirmation: UiConfirmation | null;
    getValue(path: string): unknown;
    setValue(path: string, value: unknown): void;
    /** Several values at once, with one notification — how an animation frame lands. */
    setValues(entries: ReadonlyArray<readonly [path: string, value: unknown]>): void;
    trigger(binding: ActionBinding | ActionBinding[], scope?: UiTriggerScope): Promise<void>;
    /** Any change: state, a confirmation opening or closing. */
    subscribe(listener: () => void): () => void;
    /** An `exit` action ran. */
    onSubmit(listener: (submission: UiSubmission) => void): () => void;
}

/** Keys a JSON Pointer must never walk through — they reach Object's prototype. */
const UNSAFE_SEGMENTS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** Deeper than any real form; a pointer past this is a mistake or an attack. */
const MAX_PATH_DEPTH = 32;

export function isSafeStatePath(path: string): boolean {
    if (!path.startsWith("/") || path === "/") return false;
    const segments = path.slice(1).split("/");
    return segments.length <= MAX_PATH_DEPTH && segments.every((s) => !UNSAFE_SEGMENTS.has(s));
}

function sameValue(a: unknown, b: unknown): boolean {
    return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** A fresh id for `"$id"` inside a pushState value. */
function newId(): string {
    return crypto.randomUUID();
}

/** `"$id"` → a fresh id, anywhere in a value about to be pushed. */
function fillIds(value: unknown): unknown {
    if (value === "$id") return newId();
    if (Array.isArray(value)) return value.map(fillIds);
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillIds(v)]));
    }
    return value;
}

class LiveUiSession implements UiSession {
    private readonly store: StateStore;
    private readonly listeners = new Set<() => void>();
    private readonly watchPaths: string[];
    private readonly submitListeners = new Set<(submission: UiSubmission) => void>();
    private pending: UiConfirmation | null = null;
    private watchSteps = 0;

    constructor(readonly spec: Spec) {
        this.store = createStateStore(structuredClone(spec.state ?? {}));
        this.watchPaths = Object.values(spec.elements).flatMap((el) => Object.keys(el.watch ?? {}));
    }

    get state(): StateModel {
        return this.store.getSnapshot();
    }

    get confirmation(): UiConfirmation | null {
        return this.pending;
    }

    getValue(path: string): unknown {
        return this.store.get(path);
    }

    setValue(path: string, value: unknown): void {
        if (!isSafeStatePath(path)) return;
        const before = this.watchPaths.map((p) => getByPath(this.state, p));
        this.store.set(path, value);
        this.notify();
        this.fireWatches(before);
    }

    setValues(entries: ReadonlyArray<readonly [path: string, value: unknown]>): void {
        const updates = Object.fromEntries(entries.filter(([path]) => isSafeStatePath(path)));
        if (Object.keys(updates).length === 0) return;
        const before = this.watchPaths.map((p) => getByPath(this.state, p));
        const snapshot = this.state;
        this.store.update(updates);
        if (this.state === snapshot) return;
        this.notify();
        this.fireWatches(before);
    }

    async trigger(binding: ActionBinding | ActionBinding[], scope: UiTriggerScope = {}): Promise<void> {
        for (const one of Array.isArray(binding) ? binding : [binding]) {
            if (!(await this.triggerOne(one, scope))) return;
        }
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    onSubmit(listener: (submission: UiSubmission) => void): () => void {
        this.submitListeners.add(listener);
        return () => this.submitListeners.delete(listener);
    }

    private notify(): void {
        for (const listener of this.listeners) listener();
    }

    /** Watches run on a CHANGE of their path, and share one step budget so two watches can't ping-pong forever. */
    private fireWatches(before: unknown[]): void {
        this.watchPaths.forEach((path, i) => {
            if (sameValue(before[i], getByPath(this.state, path))) return;
            for (const el of Object.values(this.spec.elements)) {
                const binding = el.watch?.[path];
                if (!binding || this.watchSteps >= DEFAULT_MAX_ACTION_STEPS) continue;
                this.watchSteps += 1;
                void this.trigger(binding as ActionBinding | ActionBinding[]).catch(() => {});
            }
        });
    }

    private resolveBinding(binding: ActionBinding, scope: UiTriggerScope): ResolvedAction {
        const resolved = resolveAction(binding, this.state);
        const ctx: PropResolutionContext = {
            stateModel: this.state,
            repeatItem: scope.item,
            repeatIndex: scope.index,
            repeatBasePath: scope.basePath,
        };
        const params: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(binding.params ?? {})) {
            const param = resolveActionParam(value, ctx);
            params[key] = binding.action === "pushState" && key === "value" ? fillIds(param) : param;
        }
        resolved.params = structuredClone(params);
        return resolved;
    }

    /** The four built-in actions — the only ones a spec can name (the catalog registers none). */
    private async runBuiltIn(action: string, params: Record<string, unknown>): Promise<void> {
        const path = typeof params.statePath === "string" ? params.statePath : "";
        switch (action) {
            case "setState":
                return this.setValue(path, params.value);
            case "pushState": {
                const list = this.store.get(path);
                this.setValue(path, [...(Array.isArray(list) ? list : []), params.value]);
                if (typeof params.clearStatePath === "string") this.setValue(params.clearStatePath, "");
                return;
            }
            case "removeState": {
                const list = this.store.get(path);
                if (Array.isArray(list)) this.setValue(path, list.filter((_, i) => i !== params.index));
                return;
            }
            case "exit":
                return this.submit({ result: params.result, state: this.state });
            default:
                throw new Error(`Unknown action "${action}".`);
        }
    }

    private run(resolved: ResolvedAction, scope: UiTriggerScope): Promise<void> {
        return executeAction({
            action: resolved,
            handler: (params) => this.runBuiltIn(resolved.action, params),
            setState: (path, value) => this.setValue(path, value),
            executeAction: (next) => this.trigger(next, scope),
        });
    }

    /** Hold an action behind its `confirm` dialog; resolves false when the user says no. */
    private askFirst(resolved: ResolvedAction, scope: UiTriggerScope): Promise<boolean> {
        return new Promise((settle) => {
            const decide = (yes: boolean) => {
                this.pending = null;
                this.notify();
                if (!yes) return settle(false);
                void this.run(resolved, scope).then(
                    () => settle(true),
                    () => settle(false),
                );
            };
            this.pending = { ...resolved.confirm!, accept: () => decide(true), cancel: () => decide(false) };
            this.notify();
        });
    }

    private async triggerOne(binding: ActionBinding, scope: UiTriggerScope): Promise<boolean> {
        const resolved = this.resolveBinding(binding, scope);
        if (resolved.confirm) return this.askFirst(resolved, scope);
        await this.run(resolved, scope);
        return true;
    }

    private submit(submission: UiSubmission): void {
        for (const listener of this.submitListeners) listener(submission);
    }
}

export function createUiSession(spec: Spec): UiSession {
    return new LiveUiSession(spec);
}
