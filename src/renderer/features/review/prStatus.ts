import {
  CircleCheck,
  CircleEllipsis,
  CircleMinus,
  CircleX,
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestClosed,
  GitPullRequestDraft,
  type LucideIcon,
} from 'lucide-react';
import type { CiState, PrCheck, PrState } from '@shared/types';

/*
 * The one colour outside agent state the design system grants a domain (logged in
 * docs/styling.md): a PR's state as GitHub shows it, with GitHub's icons, on every PR surface.
 */

/** The state's icon: GitHub's open-PR icon has the arrowhead (ca7987b). */
export function prStateIcon(state: PrState): LucideIcon {
  switch (state) {
    case 'merged':
      return GitMerge;
    case 'closed':
      return GitPullRequestClosed;
    case 'draft':
      return GitPullRequestDraft;
    case 'open':
    default:
      return GitPullRequestArrow;
  }
}

/** Just the text/icon colour for a PR state (no background). */
export function prStatusText(state: PrState): string {
  switch (state) {
    case 'merged':
      return 'text-pr-merged';
    case 'closed':
      return 'text-state-fail';
    case 'draft':
      return 'text-ink-2';
    case 'open':
    default:
      return 'text-state-done';
  }
}

/** The tone that says a PR's state on a tinted surface, its colour logged in
 *  docs/styling.md: `Badge`'s and `Banner`'s `tone` (both have these). */
export type PrTone = 'done' | 'merged' | 'fail' | 'quiet';
export function prTone(state: PrState): PrTone {
  switch (state) {
    case 'merged':
      return 'merged';
    case 'closed':
      return 'fail';
    case 'draft':
      return 'quiet';
    case 'open':
    default:
      return 'done';
  }
}

/** A PR icon's breaths while its checks run, else nothing: a few, then it
 *  holds in the running colour. */
export function ciPulse(ci: CiState): string {
  return ci === 'pending' ? 'motion-safe:animate-breathe-few' : '';
}

/** Checks' colour by their rolled-up state, as an open PR's icon shows them:
 *  red failing, amber running (the working colour), green passing. */
export function ciText(ci: CiState): string {
  return ci === 'failing'
    ? 'text-state-fail'
    : ci === 'pending'
      ? 'text-state-work'
      : 'text-state-done';
}

/** How one check state (or the rollup) looks: a circle icon coloured as `ciText` colours
 *  the rollup (skipped stays neutral), pulsing while it runs. `CheckStateIcon` draws it. */
export function checkLook(state: PrCheck['state']): {
  icon: LucideIcon;
  tone: string;
  pulse: string;
} {
  if (state === 'skipped') return { icon: CircleMinus, tone: 'text-icon', pulse: '' };
  const icon = state === 'failing' ? CircleX : state === 'pending' ? CircleEllipsis : CircleCheck;
  return { icon, tone: ciText(state), pulse: ciPulse(state) };
}
