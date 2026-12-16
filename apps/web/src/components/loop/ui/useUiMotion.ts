/**
 * Plays a `ui` spec's `animate` block into its state store, one frame per
 * animation frame at most the spec's fps.
 *
 * Every value is a function of the time since the UI was first drawn (core
 * `tools/ui/animate.ts`), and that start time is kept per call: the timeline
 * virtualizes its rows, so a UI scrolled out of view unmounts and stops
 * costing anything, and when it scrolls back it picks up where the clock is
 * rather than starting over. requestAnimationFrame already stops in a hidden
 * window.
 */
import type { StateStore } from "@json-render/core";
import {
  animationSettled,
  animationValues,
  frameIntervalMs,
  type UiAnimation,
} from "@loop/ui/animate";
import { useEffect } from "react";

const startedAt = new Map<string, number>();
/** Same cap as the UI state stores (LoopUiRow): plenty for one app session. */
const MAX_KEPT_CLOCKS = 200;

function clockFor(callId: string, now: number): number {
  const kept = startedAt.get(callId);
  if (kept !== undefined) return kept;
  startedAt.set(callId, now);
  if (startedAt.size > MAX_KEPT_CLOCKS) startedAt.delete(startedAt.keys().next().value!);
  return now;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function applyFrame(store: StateStore, animation: UiAnimation, elapsedMs: number): void {
  store.update(Object.fromEntries(animationValues(animation, elapsedMs)));
}

export function useUiMotion(
  callId: string,
  store: StateStore,
  animation: UiAnimation | null,
): void {
  useEffect(() => {
    if (!animation) return;
    const start = clockFor(callId, performance.now());
    // Reduced motion: no movement, just where the motion ends up.
    if (prefersReducedMotion()) {
      applyFrame(store, animation, Number.MAX_SAFE_INTEGER / 2);
      return;
    }
    const interval = frameIntervalMs(animation);
    let last = -Infinity;
    let raf = 0;
    const step = (now: number) => {
      const elapsed = now - start;
      if (now - last >= interval) {
        last = now;
        applyFrame(store, animation, elapsed);
        if (animationSettled(animation, elapsed)) return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [callId, store, animation]);
}
