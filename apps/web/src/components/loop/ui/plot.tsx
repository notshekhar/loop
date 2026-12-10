/**
 * Sparkline, Chart and Canvas as SVG. They follow the terminal's reading of
 * the same props (packages/cli/src/interactive/ui-spec/data.ts): `size` is
 * rows, a Sparkline taller than one row and a one-series Chart are filled
 * areas, several series are lines, and Canvas coordinates are the terminal's
 * dots — braille packs 2×4 into a cell, blocks 1×2.
 */
import type { ComponentRenderProps } from "@json-render/react";
import { useId, type ReactNode } from "react";

import { asNumbers, asText, cssColor, rowsPx, toneColor } from "./look";

type Props = ComponentRenderProps<Record<string, unknown>>;

/** The SVG's own coordinate width; it stretches to the column it is given. */
const VIEW_WIDTH = 400;

/** Rows a Chart takes when the spec does not say — the terminal's PLOT_ROWS. */
const CHART_ROWS = 8;

interface Range {
  readonly min: number;
  readonly max: number;
}

function rangeOf(values: readonly number[], min: unknown, max: unknown): Range {
  const lo = typeof min === "number" ? min : Math.min(...values);
  const hi = typeof max === "number" ? max : Math.max(...values);
  return hi > lo ? { min: lo, max: hi } : { min: lo - 1, max: lo + 1 };
}

/** Points across the full width, y flipped so larger values sit higher. */
function points(values: readonly number[], range: Range, height: number): [number, number][] {
  const step = values.length > 1 ? VIEW_WIDTH / (values.length - 1) : 0;
  return values.map((v, i) => {
    const t = (Math.min(range.max, Math.max(range.min, v)) - range.min) / (range.max - range.min);
    return [i * step, height - t * height];
  });
}

function linePath(pts: readonly [number, number][]): string {
  return pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
}

function areaPath(pts: readonly [number, number][], height: number): string {
  if (pts.length === 0) return "";
  return `${linePath(pts)} L${pts[pts.length - 1]![0].toFixed(1)} ${height} L0 ${height} Z`;
}

/** One series as a soft filled area with a crisp top edge. */
function Area({ values, range, height, color }: { values: number[]; range: Range; height: number; color: string }) {
  const gradient = useId();
  const pts = points(values, range, height);
  return (
    <>
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.35} />
          <stop offset="100%" stopColor={color} stopOpacity={0.02} />
        </linearGradient>
      </defs>
      <path d={areaPath(pts, height)} fill={`url(#${gradient})`} />
      <path d={linePath(pts)} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </>
  );
}

function Plot({ height, children }: { height: number; children: ReactNode }) {
  return (
    <svg
      className="block w-full overflow-visible"
      height={height}
      viewBox={`0 0 ${VIEW_WIDTH} ${height}`}
      preserveAspectRatio="none"
    >
      {children}
    </svg>
  );
}

export function Sparkline({ element }: Props) {
  const p = element.props;
  const values = asNumbers(p.values);
  const height = rowsPx(p.size, 1);
  const label = asText(p.label);
  if (values.length === 0) return null;
  const range = rangeOf(values, p.min, p.max);
  return (
    <div className="flex min-w-0 items-center gap-3">
      {label ? <span className="shrink-0 text-sm text-foreground/85">{label}</span> : null}
      <div className="min-w-0 flex-1">
        <Plot height={height}>
          <Area values={values} range={range} height={height} color={toneColor(p.tone)} />
        </Plot>
      </div>
    </div>
  );
}

interface Series {
  readonly values: number[];
  readonly color: string;
}

function seriesOf(value: unknown): Series[] {
  if (!Array.isArray(value)) return [];
  const fallbacks = ["primary", "success", "highlight", "destructive", "link"];
  return value.flatMap((raw, i) => {
    const s = (raw ?? {}) as Record<string, unknown>;
    const values = asNumbers(s.values);
    return values.length === 0 ? [] : [{ values, color: toneColor(s.tone, fallbacks[i % fallbacks.length]) }];
  });
}

/** Compact axis label: 12400 → 12.4k. */
function axisLabel(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e6) return `${+(value / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${+(value / 1e3).toFixed(1)}k`;
  return String(+value.toFixed(2));
}

export function Chart({ element }: Props) {
  const p = element.props;
  const series = seriesOf(p.series);
  const height = rowsPx(p.size, CHART_ROWS);
  if (series.length === 0) return null;
  const range = rangeOf(series.flatMap((s) => s.values), p.min, p.max);
  return (
    <div className="flex min-w-0 gap-2">
      <div className="flex shrink-0 flex-col justify-between text-right text-[10px] text-muted-foreground tabular-nums" style={{ height }}>
        <span>{axisLabel(range.max)}</span>
        <span>{axisLabel(range.min)}</span>
      </div>
      <div className="min-w-0 flex-1 border-b border-l border-border/60">
        <Plot height={height}>
          {series.length === 1 ? (
            <Area values={series[0]!.values} range={range} height={height} color={series[0]!.color} />
          ) : (
            series.map((s, i) => (
              <path
                key={i}
                d={linePath(points(s.values, range, height))}
                fill="none"
                stroke={s.color}
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            ))
          )}
        </Plot>
      </div>
    </div>
  );
}

type Shape =
  | { kind: "point"; x: number; y: number; color: unknown }
  | { kind: "line"; x0: number; y0: number; x1: number; y1: number; color: unknown }
  | { kind: "rect"; x: number; y: number; width: number; height: number; color: unknown }
  | { kind: "circle"; x: number; y: number; radius: number; color: unknown };

function shapesOf(value: unknown): Shape[] {
  return Array.isArray(value) ? value.filter((s): s is Shape => !!s && typeof s === "object" && "kind" in s) : [];
}

/** The furthest dot any shape reaches, so the drawing fills its box. */
function extent(shapes: readonly Shape[]): { width: number; height: number } {
  let width = 1;
  let height = 1;
  for (const s of shapes) {
    const [x, y] =
      s.kind === "line"
        ? [Math.max(s.x0, s.x1), Math.max(s.y0, s.y1)]
        : s.kind === "rect"
          ? [s.x + s.width, s.y + s.height]
          : s.kind === "circle"
            ? [s.x + s.radius, s.y + s.radius]
            : [s.x, s.y];
    width = Math.max(width, x + 1);
    height = Math.max(height, y + 1);
  }
  return { width, height };
}

function ShapeMark({ shape }: { shape: Shape }) {
  const color = cssColor(shape.color) ?? "currentColor";
  const stroke = { fill: "none", stroke: color, strokeWidth: 1.5, vectorEffect: "non-scaling-stroke" as const };
  switch (shape.kind) {
    case "point":
      return <rect x={shape.x} y={shape.y} width={1} height={1} fill={color} />;
    case "line":
      return <line x1={shape.x0} y1={shape.y0} x2={shape.x1} y2={shape.y1} {...stroke} />;
    case "rect":
      return <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} {...stroke} />;
    case "circle":
      return <circle cx={shape.x} cy={shape.y} r={shape.radius} {...stroke} />;
  }
}

/** Dots per terminal row in each mode — what the coordinates are measured in. */
const DOTS_PER_ROW = { braille: 4, blocks: 2 } as const;

export function Canvas({ element }: Props) {
  const p = element.props;
  const shapes = shapesOf(p.shapes);
  const box = extent(shapes);
  const perRow = DOTS_PER_ROW[p.mode === "blocks" ? "blocks" : "braille"];
  const height = rowsPx(p.size, Math.ceil(box.height / perRow));
  return (
    <svg
      className="block max-w-full text-foreground"
      height={height}
      width={Math.round((height * box.width) / box.height)}
      viewBox={`0 0 ${box.width} ${box.height}`}
      preserveAspectRatio="xMinYMin meet"
    >
      {shapes.map((s, i) => (
        <ShapeMark key={i} shape={s} />
      ))}
    </svg>
  );
}
