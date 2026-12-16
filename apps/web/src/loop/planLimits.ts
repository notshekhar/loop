/**
 * How much of each coding agent's plan is used: `usage.limits`, answered by
 * the agents' own CLIs (packages/core/src/providers/native-agents/plan-limits.ts).
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { supportsMethod } from "./capabilities.ts";
import { loopCall } from "./transport.ts";

export interface PlanLimitWindow {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly usedPercent: number;
  readonly resetsAt: number | null;
  /** Covers every model, so it belongs in the at-a-glance view. */
  readonly general: boolean;
}

export interface PlanLimits {
  readonly agent: string;
  readonly plan?: string;
  readonly windows: readonly PlanLimitWindow[];
  readonly error?: string;
  readonly checkedAt: number;
}

const POLL_MS = 5 * 60_000;

async function readPlanLimits(refresh: boolean): Promise<readonly PlanLimits[]> {
  if (!(await supportsMethod("usage.limits"))) return [];
  const limits = await loopCall<readonly PlanLimits[]>("usage.limits", { refresh }).catch(() => []);
  return Array.isArray(limits) ? limits : [];
}

/**
 * The limits, polled while on screen, and read again each time `turnRunning`
 * falls: a finished turn is what moves them. Null until the first answer.
 */
export function usePlanLimits(options: { readonly enabled: boolean; readonly turnRunning?: boolean }) {
  const { enabled, turnRunning = false } = options;
  const [limits, setLimits] = useState<readonly PlanLimits[] | null>(null);
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    const next = await readPlanLimits(refresh);
    if (!mounted.current) return;
    setLimits(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void load(false);
    const timer = setInterval(() => void load(false), POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, load]);

  const wasRunning = useRef(turnRunning);
  useEffect(() => {
    if (enabled && wasRunning.current && !turnRunning) void load(true);
    wasRunning.current = turnRunning;
  }, [enabled, load, turnRunning]);

  return { limits, loading, refresh: useCallback(() => void load(true), [load]) };
}

export type LimitTone = "normal" | "warning" | "critical";

export function limitTone(usedPercent: number): LimitTone {
  if (usedPercent >= 90) return "critical";
  return usedPercent >= 75 ? "warning" : "normal";
}

/** "in 4h 21m", "in 6d 2h", "now". */
export function resetsIn(resetsAt: number, now = Date.now()): string {
  const minutes = Math.round((resetsAt - now) / 60_000);
  if (minutes <= 0) return "now";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `in ${days}d${hours > 0 ? ` ${hours}h` : ""}`;
  return hours > 0 ? `in ${hours}h ${minutes % 60}m` : `in ${minutes}m`;
}
