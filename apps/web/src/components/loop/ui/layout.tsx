/**
 * The catalog's containers. Borders and titles come only from the spec — the
 * app adds no frame of its own around a UI, so what the model asked for is
 * all there is. A horizontal Stack gives text and buttons their own width and
 * shares the rest among the other children, as the terminal does
 * (`columnWidths` in packages/cli/src/interactive/ui-spec/layout.ts).
 */
import { useBoundProp, type ComponentRenderProps } from "@json-render/react";
import { Children, isValidElement, useEffect, useRef, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import ChatMarkdown from "../../ChatMarkdown";

import { useValue } from "./inputs";
import { asItems, asText, cells, cssColor, rowsPx, toneText } from "./look";

type Props = ComponentRenderProps<Record<string, unknown>>;

const BORDER: Record<string, string> = {
  rounded: "rounded-xl border",
  single: "rounded-sm border",
  double: "rounded-sm border-[3px] border-double",
  heavy: "rounded-lg border-2",
};

export function Stack({ element, children }: Props) {
  const p = element.props;
  const horizontal = p.direction === "horizontal";
  // A title implies a frame, as in the terminal, where it sits in the top border.
  const border = typeof p.border === "string" ? p.border : p.title ? "rounded" : null;
  const title = asText(p.title);
  return (
    <div
      className={cn(
        "flex min-w-0",
        horizontal
          ? "flex-row items-start [&>*]:min-w-0 [&>*]:flex-1 [&>[data-ui-fixed]]:flex-[0_1_auto]"
          : "flex-col",
        border && (BORDER[border] ?? BORDER.rounded),
        border && "border-border/80",
        p.tone && border ? toneText(p.tone) : null,
      )}
      style={{
        gap: cells(p.gap),
        padding: cells(p.padding) ?? (border ? "0.75rem 0.875rem" : undefined),
        backgroundColor: cssColor(p.bg),
      }}
    >
      {title ? (
        <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</div>
      ) : null}
      {children}
    </div>
  );
}

/**
 * Drawn in place rather than floating: a UI lives in the transcript, and an
 * overlay would cover the conversation it belongs to.
 */
export function Dialog({ element, bindings, children }: Props) {
  const p = element.props;
  const [open] = useBoundProp<boolean>(p.open as boolean | undefined, bindings?.open);
  if (open === false) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-sm">
      {p.title ? <div className="text-sm font-semibold">{asText(p.title)}</div> : null}
      {children}
    </div>
  );
}

/** The panel for the active tab: the child named after it, else the child in its position. */
function activePanel(children: ReactNode, active: string, index: number): ReactNode {
  const panels = Children.toArray(children);
  const byName = panels.find((c) => isValidElement(c) && String(c.key).endsWith(`$${active}`));
  return byName ?? panels[index] ?? null;
}

export function Tabs({ element, bindings, children, emit }: Props) {
  const p = element.props;
  const items = asItems(p.items);
  const [value, setValue] = useValue<string>(asText(p.value) || undefined, bindings?.value);
  const index = Math.max(0, items.findIndex((i) => i.value === value));
  const active = items[index]?.value ?? "";
  const choose = (next: string) => {
    setValue(next);
    emit("change");
  };
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-1 border-b border-border/70">
        {items.map((item) => (
          <button
            key={item.value}
            type="button"
            onClick={() => choose(item.value)}
            className={cn(
              "-mb-px cursor-pointer border-b-2 px-2.5 pb-1.5 text-sm transition-colors",
              item.value === active
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      {activePanel(children, active, index)}
    </div>
  );
}

/** Line colours in a diff view. */
function diffLineClass(line: string): string {
  if (line.startsWith("+")) return "bg-success/8 text-success";
  if (line.startsWith("-")) return "bg-destructive/8 text-destructive";
  if (line.startsWith("@@")) return "text-info";
  return "text-foreground/80";
}

/** Rows a ScrollArea shows when the spec does not say. */
const SCROLL_ROWS = 10;

export function ScrollArea({ element }: Props) {
  const p = element.props;
  const box = useRef<HTMLDivElement>(null);
  const lines = Array.isArray(p.lines) ? p.lines.map(asText) : asText(p.content).split("\n");
  const stick = p.stickToEnd !== false;
  useEffect(() => {
    if (stick && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [stick, lines.length]);
  return (
    <div className="min-w-0">
      {p.label ? <div className="mb-1 text-xs font-medium text-muted-foreground">{asText(p.label)}</div> : null}
      <div ref={box} className="overflow-y-auto" style={{ maxHeight: rowsPx(p.size, SCROLL_ROWS) }}>
        {p.mode === "markdown" ? (
          <ChatMarkdown text={lines.join("\n")} cwd={undefined} />
        ) : (
          <pre className="font-mono text-xs leading-relaxed">
            {lines.map((line, i) => (
              <div key={i} className={cn("px-1 whitespace-pre-wrap", p.mode === "diff" && diffLineClass(line))}>
                {line || " "}
              </div>
            ))}
          </pre>
        )}
      </div>
    </div>
  );
}
