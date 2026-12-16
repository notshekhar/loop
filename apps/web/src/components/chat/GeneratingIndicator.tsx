/**
 * The "still working" row at the end of a live turn.
 *
 * It used to be three 4px dots at 30% opacity — easy to miss, and identical
 * whether a turn had run for two seconds or two minutes. This is a glyph that
 * breathes instead — a dot that blooms into a star and folds back — a light
 * band sweeping the label, and a rotating verb so a long turn still reads as
 * alive.
 *
 * Everything moves in CSS (`loop-gen-*` in index.css); React only swaps the
 * verb every few seconds. Reduced motion stills all of it.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";

/** Shown in turn when the row has no label of its own (a specific one, such as "Compacting", wins). */
const VERBS = [
  "Working",
  "Looping",
  "Thinking",
  "Cooking",
  "Untangling",
  "Wiring",
  "Noodling",
  "Brewing",
  "Tinkering",
  "Spelunking",
] as const;
const VERB_INTERVAL_MS = 3200;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/** A dot blooming into a many-pointed star and folding back: one breath. */
const GLYPH_FRAMES = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"] as const;
const GLYPH_FRAME_MS = 120;

/**
 * The working glyph. Each frame is written straight into the text node — one
 * glyph changing eight times a second must not be a React render each time —
 * and reduced motion leaves the full star standing still.
 */
export function LoopGlyph({ className }: { className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let frame = 0;
    const timer = window.setInterval(() => {
      frame = (frame + 1) % GLYPH_FRAMES.length;
      if (ref.current) ref.current.textContent = GLYPH_FRAMES[frame]!;
    }, GLYPH_FRAME_MS);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span ref={ref} aria-hidden className={cn("loop-glyph", className)}>
      {prefersReducedMotion() ? "✻" : GLYPH_FRAMES[0]}
    </span>
  );
}

function RotatingVerb() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const timer = window.setInterval(
      () => setIndex((current) => (current + 1) % VERBS.length),
      VERB_INTERVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, []);
  // Keyed so each verb mounts fresh and plays the slide-in once.
  return (
    <span key={index} className="loop-gen-verb loop-gen-shimmer inline-block">
      {VERBS[index]}
    </span>
  );
}

export function GeneratingIndicator({
  label,
  elapsed,
}: {
  /** A specific activity ("Compacting"); without one the verb rotates. */
  label?: string | null | undefined;
  /** The live timer, rendered after the verb ("for 12s"). */
  elapsed?: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-live="off"
      className="flex items-center gap-2.5 pt-1.5 pb-0.5 pl-1 text-xs tabular-nums"
    >
      <LoopGlyph />
      {/* Each text run owns its shimmer: a light band clipped to glyphs only
          paints on the element that declares it, and the verb's slide-in
          transform would otherwise drop it out of a parent's. */}
      <span className="font-medium">
        {label ? <span className="loop-gen-shimmer">{label}</span> : <RotatingVerb />}
        <span className="loop-gen-shimmer">{elapsed ? <> for {elapsed}</> : "…"}</span>
      </span>
    </div>
  );
}
