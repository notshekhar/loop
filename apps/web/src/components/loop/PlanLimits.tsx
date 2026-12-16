/**
 * What is left of a coding agent's plan: a glance beside the context meter,
 * and the bars behind it, which the Usage page shows for every agent.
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

/** Beside the context meter, for a thread whose agent has a plan. */
export function PlanLimitsMeter(props: {
  readonly agent: string;
  readonly compact: boolean;
  readonly turnRunning: boolean;
}) {
  const { limits } = usePlanLimits({ enabled: true, turnRunning: props.turnRunning });
  const mine = limits?.find((entry) => entry.agent === props.agent);
  const general = mine?.windows.filter((window) => window.general) ?? [];
  if (!mine || general.length === 0) return null;
  const fullest = general.reduce((most, window) => (window.usedPercent > most.usedPercent ? window : most));
  const shown = props.compact ? [fullest] : general;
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
            className="inline-flex h-7 cursor-pointer items-center gap-2 rounded-full px-2 text-[11px] tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[pressed]:bg-accent"
          >
            {shown.map((window) => (
              <span key={window.id} className={TEXT_CLASS[limitTone(window.usedPercent)]}>
                {window.shortLabel} {Math.round(window.usedPercent)}%
              </span>
            ))}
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
