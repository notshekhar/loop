/**
 * How a widget changes the UI: write its value and fire the spec's event.
 * Values go into state when the prop is bound (`$bindState`), so a submit
 * sends them to the model, else into the widget's local slot so the widget
 * still works.
 */
import type { UiNode, UiSession } from "@notshekhar/loop-core";
import type { DrawCtx } from "./types";

export interface UiEnv {
    session: UiSession;
    ctx: Pick<DrawCtx, "widget">;
}

/** Fire the spec's binding for `event`, if it has one, in the node's repeat scope. */
export function emit(node: UiNode, event: string, env: UiEnv): void {
    const binding = node.on[event];
    if (binding) void env.session.trigger(binding, node.scope).catch(() => {});
}

/** Set a widget's value and fire `change`. */
export function writeValue(node: UiNode, value: unknown, env: UiEnv): void {
    const path = node.bindings.value;
    if (path) env.session.setValue(path, value);
    else env.ctx.widget(node.id).value = value;
    emit(node, "change", env);
}
