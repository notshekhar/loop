/**
 * The `ui` tool's description: loop's own guidance on when and how to use it,
 * followed by json-render's reference sections for the catalog.
 *
 * The reference is cut out of `catalog.prompt()` rather than written by hand,
 * so component props and expression syntax can never drift from what the
 * validator accepts. Only the sections that describe the SPEC are kept: the
 * rest of that prompt teaches a JSONL patch stream, which a tool call does not
 * use — the model passes the whole spec as one argument.
 */
import { uiCatalog } from "./catalog";

/** The catalog prompt's sections that apply to a whole-spec tool call, in order. */
export const UI_REFERENCE_SECTIONS = [
    "AVAILABLE COMPONENTS",
    "AVAILABLE ACTIONS",
    "EVENTS (the `on` field)",
    "DYNAMIC PROPS",
    "DYNAMIC LISTS (repeat field)",
    "ARRAY STATE ACTIONS",
    "VISIBILITY CONDITIONS",
    "STATE WATCHERS",
] as const;

/** A heading line in the catalog prompt: `AVAILABLE COMPONENTS (16):`, `DYNAMIC PROPS:`. */
const HEADING = /^([A-Z][A-Z ]+[A-Z])(?: \([^)]*\))?:$/;

/** Split the catalog prompt into its titled sections, keyed by the heading's words. */
export function promptSections(prompt: string): Map<string, string> {
    const sections = new Map<string, string>();
    let name = "";
    let body: string[] = [];
    const flush = () => {
        if (name) sections.set(name, body.join("\n").trim());
    };
    for (const line of prompt.split("\n")) {
        const heading = HEADING.exec(line);
        if (heading) {
            flush();
            name = line.replace(/:$/, "").replace(/ \(\d+\)$/, "");
            body = [line];
        } else if (name) {
            body.push(line);
        }
    }
    flush();
    return sections;
}

const GUIDE = `Show the user a UI, drawn inline in the chat from a json-render spec: charts, tables, meters, tabs, lists, forms.

WHEN to use it: ANY time you want to show the user a visualization, use this tool — never draw one yourself with ASCII art, box characters or a markdown table. That means numbers over time or side by side (Chart, Sparkline), progress or proportions (Meter), data with columns (Table), a status board, a comparison of options, or a picture of shapes (Canvas). Also use it when the answer is clearer as UI than as prose: a form collecting several values at once, a list to pick from or tick through, results split across Tabs. NOT for plain answers (just write text), and not for one multiple-choice question when the ask tool is available.

HOW IT BEHAVES: the call returns at once and the UI STAYS in the chat. Nothing waits on it, so do not wait for the user or ask them to reply — finish your turn normally. The user uses it with the MOUSE whenever they like: clicking a Tab switches it, clicking a Listbox/Table row picks it, clicking a CheckboxGroup row ticks it, clicking a Button presses it, clicking an Input/Textarea lets them type into it. setState / pushState / removeState and $bindState all run locally, with no call back to you, so a UI can be a little app (filters, tabs, a todo list) on its own.
There is nothing to close: NEVER add Close, Cancel, Dismiss or Done-without-data buttons. Add a submit Button only when you need the user's input back — "on": { "press": { "action": "exit", "params": { "result": { "$state": "/form" } } } } — and its press reaches you as a NEW user message: "[ui: <title>] submitted" followed by {"result":...,"state":...}. The user can submit more than once.

THE SPEC: { "root": "<id>", "state": { ... }, "elements": { "<id>": { "type", "props", "children": [ids], "on"?, "visible"?, "repeat"?, "watch"? } } }. elements is a FLAT map — children reference other ids, every element has "children" (use [] for leaves). Seed every value the UI reads in "state", and bind inputs with { "$bindState": "/path" }.

HOW LOOP DRAWS IT (so you never need to look this up):
- The chat is 80-120 columns wide and the UI grows downward with its content; there is no fixed height. Keep it compact — well under 60 elements, ideally under 25 rows tall. Stack gap/padding cost whole rows; use them sparingly.
- A vertical Stack draws its children one after another. A horizontal Stack gives Text (single line) and Button their natural width and splits the rest evenly between the other children; "size" fixes a child's width in columns.
- A titled Stack always gets a border. Tones map to the user's theme: primary = accent, success = green, destructive = red, highlight = yellow, muted = grey.
- Tabs show ONE child: the one whose id equals the active item's value (or whose "tab" prop does), else the child at the same position as the active item.
- Table rows are clickable only when the Table has an "on" binding or a bound "value". Lists show up to 8 rows (or "size") and scroll.
- Meter "value" is a 0..1 fraction (a number above 1 is read as a percent). Sparkline is one row. Chart is a braille line chart, 8 rows tall unless "size", with min/max on the left axis; give each series a tone.
- Canvas coordinates are in dots: braille mode packs 2x4 dots per cell, blocks mode 1x2; it is as wide as the chat and 8 rows ("size") tall. rect and circle draw OUTLINES, not fills — fill a bar with several lines.
- A Dialog cannot float in a chat: when open it draws in place, under its parent's content.
- "size" on a Text whose content is a figure ("1,556", "98.4", "310") and size >= 3 draws it in BIG block digits, three rows tall. Units and symbols stay small beside it.
- "size" on a Sparkline is its height in rows: size 2-3 draws a small filled area (great under a big figure); without it, one row.
- A Chart with ONE series draws a filled area; with several, braille lines.
- A Meter whose label is 8 characters or fewer draws it inline, "iad1  ██████░░  72%", so a column of Meters reads as a bar chart.

DESIGN — make it look like a polished dashboard, not a form dump:
- Header first: a horizontal Stack of [Text bold title, Text status badge like "● DEGRADED" in a tone, optional Button for the one obvious action].
- Stat tiles for headline numbers: a horizontal Stack (gap 3) of 2-4 vertical Stacks, each [Text muted label, Text figure with size 3 and a tone, Sparkline size 2 in the same tone]. The tone says good (success), watch (highlight), bad (destructive), neutral (primary).
- Breakdowns and comparisons: a vertical Stack of Meters with short labels — the worst one destructive or highlight, the rest primary. Durations or timelines the same way, one Meter per step.
- Trends: a one-series Chart, size 6-8, under a bold Text section title.
- Records: a Table with a status glyph first in the status column — "● Ready", "◐ Building", "○ Queued", "✕ Failed".
- Separate sections with gap 1 and a bold Text title, not borders; use at most one bordered Stack, around the whole thing if at all.
- Put two sections side by side with a horizontal Stack when each is narrow (a chart beside a column of Meters).
- Every number must be real — get it with your tools first. Never invent data to fill a UI.

ANIMATION — a spec can move. Add "animate" beside "root"/"state"/"elements"; it writes values into state over time and elements read them with $state / $template / $cond like any other state:
"animate": {
  "fps": 15,
  "tweens": [ { "path": "/load", "from": 0, "to": 0.72, "ms": 1200, "ease": "out", "repeat": "once" } ],
  "cycles": [ { "path": "/spin", "values": ["◐", "◓", "◑", "◒"], "ms": 120 } ]
}
- A tween moves a number from "from" to "to" over "ms" (also an array of numbers, element by element — e.g. a Chart's or Sparkline's data growing in). ease: linear | in | out | inOut (default). repeat: once (default) | loop | bounce. Optional "delay" (ms) staggers tracks; "round" sets decimal places (default 3, 0 for whole numbers).
- A cycle steps through "values" (any JSON: glyphs, labels, whole arrays as keyframes), "ms" per value; repeat: loop (default) | once.
- Seed every animated path in "state" with its first value. Read it with { "$state": "/load" } (a Meter value, Canvas coordinates, Chart data) or inside text with { "$template": "Loading \${/load}" }.
- When a Chart's or Sparkline's data animates, set its "min" and "max" to the final range — otherwise the axis rescales every frame and the growth cannot be seen.
- Use motion to explain or to show something live: a meter filling to its real value, a bar chart growing in, a pulse on a status, a progress walkthrough. Values still must be real. The terminal plays at most 10 fps and stops after a minute; the desktop plays smoothly while the UI is on screen.`;

let cached: string | undefined;

/** The full tool description. Built once — the catalog does not change at runtime. */
export function uiToolDescription(): string {
    if (cached) return cached;
    const sections = promptSections(uiCatalog.prompt());
    const reference = UI_REFERENCE_SECTIONS.map((name) => sections.get(name))
        .filter((s): s is string => Boolean(s))
        .join("\n\n");
    cached = `${GUIDE}\n\n${reference}`;
    return cached;
}
