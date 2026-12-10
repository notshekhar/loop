/**
 * Reading a JSON value that is still arriving.
 *
 * A `ui` call's input is one nested object streamed a few characters at a
 * time, and the desktop draws it while it grows (the terminal does the same
 * with the AI SDK's `parsePartialJson`, which this app does not depend on).
 * The buffer almost always ends mid-token, so it is cut back to the last point
 * where a value had just finished — keeping an open string's text so far — and
 * the brackets still open there are closed.
 */

/** A place the buffer can be cut, and the closers the brackets open there need. */
interface Cut {
  readonly at: number;
  readonly closers: string;
}

/** How many cut points are tried, newest first, before giving up on a buffer. */
const MAX_ATTEMPTS = 24;

/** The value `json` already describes, or undefined when nothing parses yet. */
export function parsePartialJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return repair(json);
  }
}

function repair(json: string): unknown {
  const { cuts, openString } = scan(json);
  const candidates: string[] = [];
  if (openString) candidates.push(`${withoutDanglingEscape(json)}"${openString.closers}`);
  for (let i = cuts.length - 1; i >= 0; i--) {
    const cut = cuts[i]!;
    candidates.push(json.slice(0, cut.at).replace(/[\s,]*$/, "") + cut.closers);
  }
  for (const candidate of candidates.slice(0, MAX_ATTEMPTS)) {
    try {
      return JSON.parse(candidate);
    } catch {
      // An earlier cut point may still parse.
    }
  }
  return undefined;
}

/**
 * Every point where a value has just ended or a container has just opened,
 * with the brackets open at that point; and, if the buffer ends inside a
 * string, the closers that string's container needs.
 */
function scan(json: string): { cuts: Cut[]; openString: Cut | null } {
  const stack: string[] = [];
  const cuts: Cut[] = [];
  const mark = (at: number) => cuts.push({ at, closers: stack.toReversed().join("") });
  let inString = false;
  let escaped = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') {
        inString = false;
        mark(i + 1);
      }
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{" || c === "[") {
      stack.push(c === "{" ? "}" : "]");
      mark(i + 1);
    } else if (c === "}" || c === "]") {
      stack.pop();
      mark(i + 1);
    } else if (c !== undefined && /[\w.+-]/.test(c) && !/[\w.+-]/.test(json[i + 1] ?? "")) {
      // The end of a number or literal — only a complete one parses, and
      // JSON.parse is the judge of that.
      mark(i + 1);
    }
  }
  return {
    cuts,
    openString: inString ? { at: json.length, closers: stack.toReversed().join("") } : null,
  };
}

/** An open string cannot end on half an escape sequence. */
function withoutDanglingEscape(json: string): string {
  return json.replace(/\\(u[0-9a-fA-F]{0,3})?$/, "");
}
