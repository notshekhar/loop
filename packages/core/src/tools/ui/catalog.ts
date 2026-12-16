/**
 * The `ui` tool's vocabulary: json-render's 16 terminal components, the spec
 * format around them, and the check a spec must pass before anything draws.
 *
 * Only `@json-render/tui/server` is imported, never the package root. The root
 * also exports json-render's own renderer, which pulls in Vercel's `tui`
 * package (a full-screen app that needs Node 24); loop draws the spec with its
 * own TUI, inline in the chat, so it only needs the definitions.
 */
import { autoFixSpec, defineCatalog, formatSpecIssues, validateSpec, type Spec } from "@json-render/core";
import { schema, standardComponentDefinitions } from "@json-render/tui/server";
import { checkUiAnimation, splitAnimation, type UiAnimation } from "./animate";

export const UI_TOOL_NAME = "ui";

export const uiCatalog = defineCatalog(schema, { components: standardComponentDefinitions, actions: {} });

/**
 * A ceiling on one spec's element map. The UI is drawn into a chat that is
 * ~80-120 columns wide, and a spec this big is a page, not a widget — refusing
 * it tells the model to split the UI up instead of flooding the transcript.
 */
export const MAX_UI_ELEMENTS = 200;

export type UiSpecCheck = { ok: true; spec: Spec; animation: UiAnimation | null } | { ok: false; error: string };

/**
 * The `animate` block (animate.ts) is loop's own, so it is checked on its own
 * and kept out of json-render's check, which would reject it.
 *
 * Repair what json-render knows how to repair (`on`/`visible` written inside
 * props, a leaf without `children`), then check the result against the
 * catalog and the tree's own references. The error text goes straight back to
 * the model, so it names the element and the problem.
 */
export function checkUiSpec(input: unknown): UiSpecCheck {
    if (!input || typeof input !== "object") return { ok: false, error: "spec must be an object { root, state?, elements }." };
    const { spec: drawn, animate } = splitAnimation(input);
    const motion = checkUiAnimation(animate);
    if (!motion.ok) return motion;
    const raw = drawn as Spec;
    const count = raw.elements && typeof raw.elements === "object" ? Object.keys(raw.elements).length : 0;
    if (count > MAX_UI_ELEMENTS) {
        return { ok: false, error: `spec has ${count} elements; the limit is ${MAX_UI_ELEMENTS}. Show less, or split it into several UIs.` };
    }
    const { spec } = autoFixSpec(structuredClone(raw));
    const parsed = uiCatalog.validate(spec);
    if (!parsed.success) {
        const issues = parsed.error?.issues ?? [];
        const lines = issues.slice(0, 8).map((i) => `- ${i.path.join(".")}: ${i.message}`);
        return { ok: false, error: `The UI spec does not match the catalog:\n${lines.join("\n")}` };
    }
    const tree = validateSpec(spec);
    const errors = tree.issues.filter((i) => i.severity === "error");
    if (errors.length > 0) return { ok: false, error: formatSpecIssues(errors) };
    return { ok: true, spec, animation: motion.animation };
}
