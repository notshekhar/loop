/**
 * The `ui` tool as this app speaks it: its name, and the message a submitted
 * UI sends back to the model.
 *
 * Ported from `packages/core/src/tools/ui/outcome.ts` — this app imports
 * nothing from packages/*. KEEP IN SYNC: `packages/cli/test/web-port-parity.test.ts`
 * requires both copies to write the same message.
 */

export const UI_TOOL_NAME = "ui";

export interface UiSubmission {
  /** The `exit` action's `result` param, already resolved against state. */
  readonly result?: unknown;
  /** The UI's state at that moment — every bound input's value lives here. */
  readonly state: Record<string, unknown>;
}

/** The message a submitted UI sends to the model. */
export function formatUiSubmission(title: string, submission: UiSubmission): string {
  return `[ui: ${title}] submitted\n${JSON.stringify({ result: submission.result ?? null, state: submission.state })}`;
}
