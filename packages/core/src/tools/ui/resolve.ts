/**
 * Spec + state → the tree a renderer draws: `visible` applied, `repeat`
 * expanded, every prop expression resolved, `$bindState` paths kept so inputs
 * can write back. Renderer-independent, so any surface that draws a spec can
 * share it.
 *
 * Repeat follows json-render's prompt, which is what the model writes
 * against: the element renders ONCE as the container and its children render
 * once per item. (json-render's own terminal renderer repeats the element
 * itself, which contradicts the prompt it ships.)
 */
import {
    evaluateVisibility,
    getByPath,
    resolveBindings,
    resolvePropValue,
    resolveRepeatItemStatePath,
    resolveRepeatStatePath,
    splitRepeatVisibility,
    type ActionBinding,
    type PropResolutionContext,
    type Spec,
    type StateModel,
    type UIElement,
} from "@json-render/core";
import type { UiTriggerScope } from "./session";

export interface UiNode {
    /** The element's id in the spec. */
    key: string;
    /** Unique per drawn instance — the key plus the repeat index path. Focus and local widget state key on this. */
    id: string;
    type: string;
    props: Record<string, unknown>;
    /** prop name → absolute state path, for props written as `$bindState` / `$bindItem`. */
    bindings: Record<string, string>;
    on: Record<string, ActionBinding | ActionBinding[]>;
    children: UiNode[];
    /** Where `$item` / `$index` in this node's actions point. */
    scope: UiTriggerScope;
}

/** Caps on what one spec may expand to — a repeat over a huge array must not hang the renderer. */
const MAX_NODES = 2_000;
const MAX_DEPTH = 32;

interface Walk {
    spec: Spec;
    state: StateModel;
    budget: { remaining: number };
}

interface Frame {
    scope: UiTriggerScope;
    suffix: string;
    trail: string[];
}

function contextOf(state: StateModel, scope: UiTriggerScope): PropResolutionContext {
    return { stateModel: state, repeatItem: scope.item, repeatIndex: scope.index, repeatBasePath: scope.basePath };
}

function safely<T>(fallback: T, fn: () => T): T {
    try {
        return fn();
    } catch {
        return fallback;
    }
}

function isVisible(raw: UIElement["visible"], state: StateModel, scope: UiTriggerScope): boolean {
    if (raw === undefined) return true;
    return safely(false, () => evaluateVisibility(raw, contextOf(state, scope)));
}

function resolveProps(raw: Record<string, unknown>, ctx: PropResolutionContext): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) out[key] = safely(undefined, () => resolvePropValue(value, ctx));
    return out;
}

/** The items a repeat runs over, each with the scope its children resolve in. */
function repeatScopes(walk: Walk, el: UIElement, parent: UiTriggerScope): UiTriggerScope[] {
    const repeat = el.repeat!;
    const base = safely(undefined, () => resolveRepeatStatePath(repeat.statePath, parent.basePath));
    if (!base) return [];
    const items = getByPath(walk.state, base);
    if (!Array.isArray(items)) return [];
    const { itemFilter } = safely({ itemFilter: undefined } as ReturnType<typeof splitRepeatVisibility>, () =>
        splitRepeatVisibility(el.visible),
    );
    return items
        .map((item, index) => ({ item, index, basePath: resolveRepeatItemStatePath(base, index) }))
        .filter((scope) => isVisible(itemFilter, walk.state, scope));
}

function childrenOf(walk: Walk, el: UIElement, frame: Frame): UiNode[] {
    const keys = Array.isArray(el.children) ? el.children : [];
    const resolveKeys = (f: Frame) => keys.flatMap((k) => resolveElement(walk, k, f));
    if (!el.repeat) return resolveKeys(frame);
    return repeatScopes(walk, el, frame.scope).flatMap((scope) =>
        resolveKeys({ ...frame, scope, suffix: `${frame.suffix}.${scope.index}` }),
    );
}

function containerVisible(el: UIElement, walk: Walk, scope: UiTriggerScope): boolean {
    if (!el.repeat) return isVisible(el.visible, walk.state, scope);
    const { container } = safely({ container: false } as ReturnType<typeof splitRepeatVisibility>, () =>
        splitRepeatVisibility(el.visible),
    );
    return isVisible(container, walk.state, scope);
}

function resolveElement(walk: Walk, key: string, parent: Frame): UiNode[] {
    const el = walk.spec.elements[key];
    if (!el || parent.trail.includes(key) || parent.trail.length >= MAX_DEPTH) return [];
    if (walk.budget.remaining-- <= 0) return [];
    if (!containerVisible(el, walk, parent.scope)) return [];
    const ctx = contextOf(walk.state, parent.scope);
    const rawProps = el.props && typeof el.props === "object" ? (el.props as Record<string, unknown>) : {};
    const frame: Frame = { ...parent, trail: [...parent.trail, key] };
    return [
        {
            key,
            id: key + parent.suffix,
            type: el.type,
            props: resolveProps(rawProps, ctx),
            bindings: safely(undefined, () => resolveBindings(rawProps, ctx)) ?? {},
            on: (el.on ?? {}) as UiNode["on"],
            children: childrenOf(walk, el, frame),
            scope: parent.scope,
        },
    ];
}

/** The drawable tree for a spec in a given state, or null when the root is missing. */
export function resolveUiTree(spec: Spec, state: StateModel): UiNode | null {
    const walk: Walk = { spec, state, budget: { remaining: MAX_NODES } };
    return resolveElement(walk, spec.root, { scope: {}, suffix: "", trail: [] })[0] ?? null;
}
