/**
 * Which transcript entries fold into a run of work, and which stand the run's
 * header in for the rest.
 *
 * Pure arithmetic over a list of classified entries — grok-build's verb-run
 * scan (`scrollback/state/groups.rs`, `verb_group.rs`), kept to the parts loop
 * uses — so the rules can be stated and tested without a component in sight.
 * The transcript asks it one question per entry each render: are you drawn as
 * yourself, hidden inside a closed run, or as a run's header?
 *
 * A run is everything the model did between two things it SAID — its thoughts
 * and its tool calls, in order — and ONE row while closed
 * (`◈ Worked for 18s · 2 thoughts, 3 files`):
 *   - a collapsed thought or call is a MEMBER; it counts and joins;
 *   - a call or thought the user opened is TRANSPARENT: it neither joins nor
 *     splits the run, so opening one never dissolves the group around it;
 *   - an entry that draws nothing — a blank answer some models send before
 *     every call — is SILENT: it takes no part at all, and above all never
 *     holds a header, which it could not draw;
 *   - anything else — a prompt, a response, a system line — BREAKS the run.
 * A RUNNING member still joins (the header counts it) but stays on screen
 * under the header: it is the step being worked on right now.
 *
 * A run folds only once it holds a collapsed tool call. A thought on its own,
 * followed straight by the answer, keeps its "Thought for 2s" row — a group of
 * one thought would say less than the thought does.
 */

/** How one entry takes part in a run (grok's `RunStep`). */
export type RunStep =
    | {
          readonly kind: "member";
          readonly running: boolean;
          readonly failed: boolean;
          /** A thought rather than a tool call — counted, but cannot make a run fold on its own. */
          readonly thought?: boolean;
      }
    | { readonly kind: "transparent" }
    | { readonly kind: "silent" }
    | { readonly kind: "break" };

/** A run, as entry indices (`end` exclusive). */
export interface FoldSpan {
    readonly start: number;
    readonly end: number;
    /** Members counted — transparent entries inside the run are not. */
    readonly members: number;
    readonly running: boolean;
    readonly failed: number;
    readonly open: boolean;
}

/** How an entry is drawn this render. */
export type FoldRole =
    | { readonly kind: "self" }
    | { readonly kind: "hidden" }
    /** The entry draws the run's header, and under it its own rows when
     * `showsSelf` — the run is open, the entry is opened, or it is running. */
    | { readonly kind: "header"; readonly span: FoldSpan; readonly showsSelf: boolean };

export interface FoldLayout {
    readonly spans: readonly FoldSpan[];
    readonly roles: readonly FoldRole[];
}

/**
 * Find every run and give each entry its role. `isOpen(start, end)` says
 * whether the user opened the run covering those entries.
 */
export function computeFolds(steps: readonly RunStep[], isOpen: (start: number, end: number) => boolean): FoldLayout {
    const spans = scanRuns(steps, isOpen);
    return { spans, roles: project(steps, spans) };
}

/**
 * Maximal runs (grok's `scan_run_forward`). A run starts at its first member
 * OR opened entry — opening the first thought of a run must not move the
 * header below it — and ends one past its last member, so a trailing opened
 * entry stays outside it. A run without a collapsed tool call is not kept.
 */
function scanRuns(steps: readonly RunStep[], isOpen: (start: number, end: number) => boolean): FoldSpan[] {
    const spans: FoldSpan[] = [];
    let i = 0;
    while (i < steps.length) {
        // A run starts on something that draws: its header is drawn there.
        if (steps[i].kind === "break" || steps[i].kind === "silent") {
            i++;
            continue;
        }
        let members = 0;
        let calls = 0;
        let failed = 0;
        let running = false;
        let end = i;
        let j = i;
        for (; j < steps.length; j++) {
            const step = steps[j];
            if (step.kind === "break") break;
            if (step.kind === "member") {
                members++;
                if (!step.thought) calls++;
                if (step.failed) failed++;
                if (step.running) running = true;
                end = j + 1;
            }
        }
        if (calls > 0) spans.push({ start: i, end, members, running, failed, open: isOpen(i, end) });
        i = j;
    }
    return spans;
}

const isRunning = (step: RunStep): boolean => step.kind === "member" && step.running;

/** Turn runs into a role per entry (grok's `project_verb_run`). */
function project(steps: readonly RunStep[], spans: readonly FoldSpan[]): FoldRole[] {
    const roles: FoldRole[] = steps.map(() => ({ kind: "self" }));
    for (const span of spans) {
        const head = steps[span.start];
        const showsSelf = span.open || head.kind === "transparent" || isRunning(head);
        roles[span.start] = { kind: "header", span, showsSelf };
        if (span.open) continue;
        // Settled members hide behind the header; running ones and opened
        // entries keep their rows.
        for (let k = span.start + 1; k < span.end; k++) {
            if (steps[k].kind === "member" && !isRunning(steps[k])) roles[k] = { kind: "hidden" };
        }
    }
    return roles;
}
