/**
 * Drawing a `ui` call while the model is still writing it.
 *
 * The input arrives as JSON text a few tokens at a time. It is repaired into
 * an object on each flush, and turned into the best spec it can already be:
 * every element whose `type` names a component draws, props that have not
 * arrived yet are simply missing, and a child id with no element yet is left
 * out until it shows up. The strict catalog check still runs on the finished
 * input (checkUiSpec) — a preview only ever decides what to draw.
 */
import { parsePartialJson } from "ai";
import type { Spec, UIElement } from "@json-render/core";
import { uiCatalog } from "./catalog";

/** Repair partial tool-input JSON into whatever object it already describes. */
export async function parseStreamingUiArgs(json: string): Promise<Record<string, unknown> | null> {
    const { value } = await parsePartialJson(json);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const KNOWN_TYPES: ReadonlySet<string> = new Set(uiCatalog.componentNames);

function previewElement(raw: unknown): UIElement | null {
    if (!raw || typeof raw !== "object") return null;
    const el = raw as Partial<UIElement>;
    if (typeof el.type !== "string" || !KNOWN_TYPES.has(el.type)) return null;
    return {
        ...el,
        type: el.type,
        props: el.props && typeof el.props === "object" ? el.props : {},
        children: Array.isArray(el.children) ? el.children.filter((c): c is string => typeof c === "string") : [],
    } as UIElement;
}

/** The drawable part of a half-written spec, or null until its root element exists. */
export function previewUiSpec(input: unknown): Spec | null {
    if (!input || typeof input !== "object") return null;
    const raw = input as Partial<Spec>;
    if (typeof raw.root !== "string" || !raw.elements || typeof raw.elements !== "object") return null;
    const elements: Record<string, UIElement> = {};
    for (const [id, el] of Object.entries(raw.elements)) {
        const preview = previewElement(el);
        if (preview) elements[id] = preview;
    }
    if (!elements[raw.root]) return null;
    const state = raw.state && typeof raw.state === "object" ? raw.state : {};
    return { root: raw.root, state, elements };
}
