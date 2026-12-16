/**
 * What is left of a coding agent's plan: a glance beside the context meter,
 * and the bars behind it, which the Usage page shows for every agent.
 *
 * The glance is quiet on purpose. It is a ring per plan window, drawn in the
 * same family as the context ring beside it, and it only grows words when a
 * window is running out — a composer that always reads "5h 34% Week 61%" is
 * noise the user has to read past on every message.
 */
import { cn } from "../../lib/utils";
import {
  limitTone,
  type LimitTone,
  type PlanLimits,
  type PlanLimitWindow,
  resetsIn,
  usePlanLimits,
} from "../../loop/planLimits";
import { providerPresentation } from "../../loop/providers";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

const BAR_CLASS: Record<LimitTone, string> = {
  normal: "bg-muted-foreground/60",
  warning: "bg-warning",
  critical: "bg-destructive",
};

const RING_COLOR: Record<LimitTone, string> = {
  normal: "color-mix(in oklab, var(--color-muted-foreground) 72%, transparent)",
  warning: "var(--warning)",
  critical: "var(--color-red-500)",
};

const TEXT_CLASS: Record<LimitTone, string> = {
  normal: "text-muted-foreground",
  warning: "text-warning",
  critical: "text-destructive",
};

function LimitBar({ window }: { readonly window: PlanLimitWindow }) {
  const used = Math.round(window.usedPercent);
  const tone = limitTone(window.usedPercent);
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span>{window.label}</span>
        <span className="text-muted-foreground tabular-nums">
          <span className={TEXT_CLASS[tone]}>{used}% used</span>
          {window.resetsAt !== null ? (
            <span title={new Date(window.resetsAt).toLocaleString()}>
              {` · resets ${resetsIn(window.resetsAt)}`}
            </span>
          ) : null}
        </span>
      </div>
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={`${window.label} limit`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={used}
      >
        <div
          className={cn("h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", BAR_CLASS[tone])}
          style={{ width: `${Math.min(100, Math.max(0, window.usedPercent))}%` }}
        />
      </div>
    </div>
  );
}

export function AgentPlanLimits({ limits }: { readonly limits: PlanLimits }) {
  const { label, icon: Icon } = providerPresentation(limits.agent);
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2 text-sm font-medium">
        {Icon ? <Icon className="size-4" /> : null}
        {label}
        {limits.plan ? (
          <span className="text-xs font-normal text-muted-foreground">{limits.plan}</span>
        ) : null}
      </div>
      {limits.error ? (
        <p className="text-xs text-muted-foreground">Couldn't read the limits: {limits.error}</p>
      ) : limits.windows.length === 0 ? (
        <p className="text-xs text-muted-foreground">This sign-in has no plan limits.</p>
      ) : (
        limits.windows.map((window) => <LimitBar key={window.id} window={window} />)
      )}
    </div>
  );
}

/** At most this many rings fit inside the 20px glance and stay readable. */
const MAX_RINGS = 2;
/** Outer radius matches the context ring's, so the two glances sit as a pair. */
const OUTER_RADIUS = 9.75;
const RING_STEP = 4.75;
const RING_WIDTH = 2.75;

/** One ring per window, outermost first: shortest window outside, the week inside. */
function PlanRings({ windows }: { readonly windows: readonly PlanLimitWindow[] }) {
  return (
    <svg viewBox="0 0 24 24" className="-rotate-90 size-5 transform-gpu" aria-hidden="true">
      {windows.map((window, index) => {
        const radius = OUTER_RADIUS - index * RING_STEP;
        const circumference = 2 * Math.PI * radius;
        const used = Math.min(100, Math.max(0, window.usedPercent));
        return (
          <g key={window.id}>
            <circle
              cx="12"
              cy="12"
              r={radius}
              fill="none"
              stroke="color-mix(in oklab, var(--color-muted-foreground) 22%, transparent)"
              strokeWidth={RING_WIDTH}
            />
            <circle
              cx="12"
              cy="12"
              r={radius}
              fill="none"
              stroke={RING_COLOR[limitTone(window.usedPercent)]}
              strokeWidth={RING_WIDTH}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - used / 100)}
              className="transition-[stroke-dashoffset,stroke] duration-500 ease-out motion-reduce:transition-none"
            />
          </g>
        );
      })}
    </svg>
  );
}

/** The windows worth a ring: every general one, the two fullest if there are more, in their own order. */
function ringWindows(general: readonly PlanLimitWindow[]): readonly PlanLimitWindow[] {
  if (general.length <= MAX_RINGS) return general;
  const fullest = [...general].sort((a, b) => b.usedPercent - a.usedPercent).slice(0, MAX_RINGS);
  return general.filter((window) => fullest.includes(window));
}

/** The one window to name beside the rings: the fullest, once it is running out. */
function warningWindow(general: readonly PlanLimitWindow[]): PlanLimitWindow | null {
  const fullest = general.reduce((most, window) => (window.usedPercent > most.usedPercent ? window : most));
  return limitTone(fullest.usedPercent) === "normal" ? null : fullest;
}

/** Beside the context meter, for a thread whose agent has a plan. */
export function PlanLimitsMeter(props: {
  readonly agent: string;
  readonly compact: boolean;
  readonly turnRunning: boolean;
}) {
  const { limits } = usePlanLimits({ enabled: true, turnRunning: props.turnRunning });
  const mine = limits?.find((entry) => entry.agent === props.agent);
  return mine ? <PlanLimitsGlance limits={mine} compact={props.compact} /> : null;
}

/** The glance itself, for one agent's limits: rings, a word when running out, the bars on hover. */
export function PlanLimitsGlance(props: { readonly limits: PlanLimits; readonly compact: boolean }) {
  const mine = props.limits;
  const general = mine.windows.filter((window) => window.general);
  if (general.length === 0) return null;
  const warning = warningWindow(general);
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={150}
        closeDelay={0}
        render={
          <button
            type="button"
            aria-label={`Plan limits: ${general.map((w) => `${w.label} ${Math.round(w.usedPercent)}% used`).join(", ")}`}
            className={cn(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full text-[11px] tabular-nums outline-none transition-colors",
              "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[pressed]:bg-accent",
              warning && !props.compact ? "pr-2.5 pl-1" : "w-7 justify-center",
            )}
          >
            <PlanRings windows={ringWindows(general)} />
            {warning && !props.compact ? (
              <span className={cn("font-medium", TEXT_CLASS[limitTone(warning.usedPercent)])}>
                {warning.shortLabel} {Math.round(warning.usedPercent)}%
              </span>
            ) : null}
          </button>
        }
      />
      <PopoverPopup
        tooltipStyle
        side="top"
        align="end"
        viewportClassName="p-0"
        className="w-72 max-w-none text-left whitespace-normal"
      >
        <div className="p-[var(--floating-content-inset)]">
          <AgentPlanLimits limits={mine} />
        </div>
      </PopoverPopup>
    </Popover>
  );
}
