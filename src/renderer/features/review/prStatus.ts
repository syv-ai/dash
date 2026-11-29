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
 * The one colour outside agent state the design system grants a domain (D133):
 * a PR's state as GitHub shows it, with GitHub's icons, on every PR surface.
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

/** A tint of the state's colour with its text over it: a band or pill that
 *  says the state (readable in either theme). */
export function prStatusTint(state: PrState): string {
  switch (state) {
    case 'merged':
      return 'bg-pr-merged/12 text-pr-merged';
    case 'closed':
      return 'bg-state-fail/12 text-state-fail';
    case 'draft':
      return 'bg-ink-3/15 text-ink-2';
    case 'open':
    default:
      return 'bg-state-done/12 text-state-done';
  }
}

/** The banner tone that says a PR's state (review mode's banner). */
export function prBannerTone(state: PrState): 'merged' | 'fail' | 'quiet' | 'done' {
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
 *  holds in the running colour (D59). */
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
