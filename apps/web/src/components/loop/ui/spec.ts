/**
 * The spec a `ui` call draws, read off its arguments.
 *
 * While the model is still writing the call the arguments are whatever has
 * arrived: every element whose `type` names a component draws, props that have
 * not arrived are missing, and a child with no element yet is left out until
 * it shows up — the same rules as the terminal's preview
 * (`packages/core/src/tools/ui/preview.ts`). Once the call lands, json-render's
 * own auto-fix runs, as loop's catalog check did before it accepted the call.
 */
import { autoFixSpec, type Spec, type UIElement } from "@json-render/core";
import { checkUiAnimation, splitAnimation, type UiAnimation } from "@loop/ui/animate";

import { UI_TOOL_NAME } from "../../../loop/uiTool";
import type { LoopToolEntry } from "../loopEntry";

/** The components loop's catalog offers — the terminal draws exactly these. */
const UI_COMPONENT_TYPES = [
  "Stack",
  "Text",
  "Markdown",
  "Listbox",
  "Table",
  "Dialog",
  "Input",
  "Textarea",
  "CheckboxGroup",
  "Tabs",
  "ScrollArea",
  "Button",
  "Meter",
  "Sparkline",
  "Chart",
  "Canvas",
] as const;

const KNOWN_TYPES: ReadonlySet<string> = new Set(UI_COMPONENT_TYPES);

/** A `ui` call that draws itself. A failed one keeps the ordinary tool row, which shows the error. */
export function isLoopUiCall(tool: LoopToolEntry): boolean {
  return tool.name === UI_TOOL_NAME && !tool.isError;
}

/** The UI's title — what a submission is labelled with. */
export function uiTitleOf(tool: LoopToolEntry): string {
  return typeof tool.args.title === "string" ? tool.args.title : "UI";
}

/** The spec to draw: a preview while the call streams, the auto-fixed spec once it has landed. */
export function uiSpecOf(tool: LoopToolEntry): Spec | null {
  const preview = previewUiSpec(tool.args.spec);
  if (!preview || tool.isPartial) return preview;
  return autoFixSpec(preview).spec;
}

/**
 * The spec's motion (`animate`, see core `tools/ui/animate.ts`), once the call
 * has landed — a half-written block would play a half-written animation.
 * Invalid motion is dropped: the UI still draws, it just stays still.
 */
export function uiAnimationOf(tool: LoopToolEntry): UiAnimation | null {
  if (tool.isPartial) return null;
  const checked = checkUiAnimation(splitAnimation(tool.args.spec).animate);
  return checked.ok ? checked.animation : null;
}

function previewElement(raw: unknown): UIElement | null {
  if (!raw || typeof raw !== "object") return null;
  const el = raw as Partial<UIElement>;
  if (typeof el.type !== "string" || !KNOWN_TYPES.has(el.type)) return null;
  return {
    ...el,
    type: el.type,
    props: el.props && typeof el.props === "object" ? el.props : {},
    children: Array.isArray(el.children)
      ? el.children.filter((c): c is string => typeof c === "string")
      : [],
  } as UIElement;
}

/** The drawable part of a half-written spec, or null until its root element exists. */
export function previewUiSpec(input: unknown): Spec | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Partial<Spec>;
  if (typeof raw.root !== "string" || !raw.elements || typeof raw.elements !== "object") {
    return null;
  }
  const elements: Record<string, UIElement> = {};
  for (const [id, el] of Object.entries(raw.elements)) {
    const preview = previewElement(el);
    if (preview) elements[id] = preview;
  }
  if (!elements[raw.root]) return null;
  const state = raw.state && typeof raw.state === "object" ? raw.state : {};
  return { root: raw.root, state, elements };
}
