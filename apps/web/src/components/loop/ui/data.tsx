/**
 * Table and Meter. The tool's design guide tells the model to mark a row's
 * status with ● ◐ ○ ✕, so a cell that starts with one gets that status's
 * colour here — the terminal colours them the same way.
 */
import type { ComponentRenderProps } from "@json-render/react";

import { cn } from "~/lib/utils";

import { useValue } from "./inputs";
import { asText, toneColor, toneText } from "./look";

type Props = ComponentRenderProps<Record<string, unknown>>;

interface Column {
  readonly label: string;
  readonly align: "left" | "right";
}

interface Row {
  readonly value: string;
  readonly cells: readonly string[];
}

function columnsOf(value: unknown): Column[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    const c = (raw ?? {}) as Record<string, unknown>;
    return { label: asText(c.label), align: c.align === "right" ? "right" : "left" };
  });
}

function rowsOf(value: unknown): Row[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw, i) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    return {
      value: asText(r.value) || String(i),
      cells: Array.isArray(r.cells) ? r.cells.map(asText) : [],
    };
  });
}

const STATUS_GLYPH: Record<string, string> = {
  "●": "text-success",
  "◐": "text-warning",
  "○": "text-muted-foreground",
  "✕": "text-destructive",
};

function Cell({ text }: { text: string }) {
  const glyph = text[0] ?? "";
  const tone = STATUS_GLYPH[glyph];
  if (!tone) return <>{text}</>;
  return (
    <>
      <span className={tone}>{glyph}</span>
      {text.slice(1)}
    </>
  );
}

export function Table({ element, bindings, emit, on }: Props) {
  const p = element.props;
  const columns = columnsOf(p.columns);
  const rows = rowsOf(p.rows);
  const [value, setValue] = useValue<string>(asText(p.value) || undefined, bindings?.value);
  const pickable = Boolean(bindings?.value) || on("select").bound || on("change").bound;
  const pick = (row: string) => {
    setValue(row);
    emit("change");
    emit("select");
  };
  return (
    <div className="min-w-0 overflow-x-auto">
      {p.label ? <div className="mb-1 text-xs font-medium text-muted-foreground">{asText(p.label)}</div> : null}
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border/70">
            {columns.map((c, i) => (
              <th
                key={i}
                className={cn(
                  "px-2 pb-1.5 text-xs font-medium whitespace-nowrap text-muted-foreground",
                  c.align === "right" ? "text-right" : "text-left",
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.value}
              onClick={pickable ? () => pick(row.value) : undefined}
              className={cn(
                "border-b border-border/40 last:border-0",
                pickable && "cursor-pointer transition-colors hover:bg-accent/50",
                pickable && row.value === value && "bg-accent/70",
              )}
            >
              {columns.map((c, i) => (
                <td
                  key={i}
                  className={cn(
                    "px-2 py-1.5 tabular-nums",
                    c.align === "right" ? "text-right" : "text-left",
                    i === 0 ? "text-foreground" : "text-foreground/80",
                  )}
                >
                  <Cell text={row.cells[i] ?? ""} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A meter's value as a fraction: 0..1 as given, anything above 1 read as a percent. */
function meterFraction(value: unknown): number {
  const v = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.max(0, Math.min(1, v > 1 ? v / 100 : v));
}

export function Meter({ element }: Props) {
  const p = element.props;
  const fraction = meterFraction(p.value);
  const label = asText(p.label);
  return (
    <div className="flex min-w-0 items-center gap-3 text-sm">
      {label ? <span className="w-20 shrink-0 truncate text-foreground/85">{label}</span> : null}
      <div
        className="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-muted"
        style={p.trackTone ? { backgroundColor: `color-mix(in srgb, ${toneColor(p.trackTone)} 22%, transparent)` } : undefined}
      >
        <div
          className="h-full rounded-full transition-[width] duration-500 ease-out"
          style={{ width: `${fraction * 100}%`, backgroundColor: toneColor(p.tone) }}
        />
      </div>
      <span className={cn("w-10 shrink-0 text-right text-xs tabular-nums", toneText("muted"))}>
        {Math.round(fraction * 100)}%
      </span>
    </div>
  );
}
