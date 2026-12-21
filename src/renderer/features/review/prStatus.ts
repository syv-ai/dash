import {
  CircleCheck,
  CircleEllipsis,
  CircleMinus,
  CircleQuestionMark,
  CircleX,
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestClosed,
  GitPullRequestDraft,
  type LucideIcon,
} from 'lucide-react';
import type { CiState, PrCheck, PrState } from '@shared/pr';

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
      return 'text-state-idle';
  }
}

/** The tone that says a PR's state on a tinted surface, its colour logged in
 *  docs/styling.md: `Badge`'s and `Banner`'s `tone` (both have these). */
export type PrTone = 'idle' | 'merged' | 'fail' | 'quiet';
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
      return 'idle';
  }
}

/** A PR icon's breaths while its checks run, else nothing: a few, then it
 *  holds in the running colour. */
export function ciPulse(ci: CiState): string {
  switch (ci) {
    case 'pending':
      return 'motion-safe:animate-breathe-few';
    case 'failing':
    case 'passing':
    case 'unknown':
      return '';
  }
}

/** Checks' colour by their rolled-up state, as an open PR's icon shows them:
 *  red failing, amber running (the working colour), green passing. Checks
 *  that couldn't be read are no outcome, so they stay neutral. */
export function ciText(ci: CiState): string {
  switch (ci) {
    case 'failing':
      return 'text-state-fail';
    case 'pending':
      return 'text-state-work';
    case 'passing':
      return 'text-state-idle';
    case 'unknown':
      return 'text-ink-2';
  }
}

/** How one check state (or the rollup) looks: a circle icon coloured as `ciText` colours
 *  the rollup (skipped and unread stay neutral), pulsing while it runs. `CheckStateIcon`
 *  draws it. */
export function checkLook(state: PrCheck['state'] | 'unknown'): {
  icon: LucideIcon;
  tone: string;
  pulse: string;
} {
  if (state === 'skipped') return { icon: CircleMinus, tone: 'text-icon', pulse: '' };
  if (state === 'unknown') return { icon: CircleQuestionMark, tone: 'text-icon', pulse: '' };
  const icon = state === 'failing' ? CircleX : state === 'pending' ? CircleEllipsis : CircleCheck;
  return { icon, tone: ciText(state), pulse: ciPulse(state) };
}
