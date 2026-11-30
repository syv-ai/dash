/*
 * Dash's motion tokens for script: the same values `index.css` sets
 * (`--motion-quick`, `--motion-tooltip`, `--motion-calm`, `--motion-slow`, `--ease-settle`,
 * `--ease-calm`), for Web Animations and timers, which can't take a `var()`.
 * `motion.test.ts` keeps the two in step. Which to use where: docs/styling.md (Motion, U6).
 */

/** Durations (ms). */
export const MOTION_MS: Readonly<Record<'quick' | 'tooltip' | 'calm' | 'slow', number>> = {
  quick: 150,
  tooltip: 240,
  calm: 320,
  slow: 480,
};

/** Curves. `settle`: a gentle ease-out (cubic), for anything arriving or
 *  resizing; `calm`: an ease-in-out, for a move that travels (rows sliding,
 *  the task sidebar's planned motion) or leaves. */
export const EASE = {
  settle: 'cubic-bezier(0.33, 1, 0.68, 1)',
  calm: 'cubic-bezier(0.4, 0, 0.2, 1)',
} as const;

/** Whether the user asked for reduced motion: every motion skips then. */
export const reducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
