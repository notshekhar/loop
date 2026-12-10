/**
 * Text and Markdown. A Text given `size` ≥ 3 whose content is a figure draws
 * as a big headline number — the terminal draws those in three-row block
 * digits (packages/cli/src/interactive/ui-spec/bigtext.ts), and a stat tile
 * reads the same on both surfaces.
 */
import type { ComponentRenderProps } from "@json-render/react";
import type { CSSProperties, ReactNode } from "react";

import { cn } from "~/lib/utils";
import ChatMarkdown from "../../ChatMarkdown";

import { asText, cssColor, toneText } from "./look";

type Props = ComponentRenderProps<Record<string, unknown>>;

/** Rows a Text must be given before its figure is drawn big. */
const BIG_FIGURE_ROWS = 3;

/** Whether `text` is worth drawing big: it has digits and is short enough to be a figure. */
function isBigFigure(text: string): boolean {
  return /\d/.test(text) && text.length <= 16 && !text.includes("\n");
}

/** `text` with every case-insensitive match of `query` marked. */
function highlighted(text: string, query: string): ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-warning/25 text-foreground">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return parts;
}

export function Text({ element }: Props) {
  const p = element.props;
  const content = asText(p.content);
  const big = typeof p.size === "number" && p.size >= BIG_FIGURE_ROWS && isBigFigure(content);
  const style: CSSProperties = { color: cssColor(p.fg), backgroundColor: cssColor(p.bg) };
  const className = cn(
    "min-w-0",
    toneText(p.tone),
    big ? "text-3xl leading-none font-semibold tracking-tight tabular-nums" : "text-sm leading-relaxed",
    p.wrap === false ? "truncate whitespace-pre" : "whitespace-pre-wrap break-words",
    p.bold === true && "font-semibold",
    p.dim === true && "opacity-60",
    p.italic === true && "italic",
    p.underline === true && "underline underline-offset-2",
    p.strikethrough === true && "line-through",
  );
  const body = highlighted(content, asText(p.highlightQuery));
  const link = asText(p.link);
  if (link) {
    return (
      <a data-ui-fixed="" href={link} target="_blank" rel="noreferrer" className={cn(className, "hover:underline")} style={style}>
        {body}
      </a>
    );
  }
  return (
    <div data-ui-fixed="" className={className} style={style}>
      {body}
    </div>
  );
}

export function Markdown({ element }: Props) {
  return (
    <div className="min-w-0 text-sm">
      <ChatMarkdown text={asText(element.props.content)} cwd={undefined} />
    </div>
  );
}
