import { Circle, CircleCheck, CircleDot, CircleSlash, type LucideIcon } from 'lucide-react';
import type { IssuePhase } from '@shared/issues';
import type { IssueRow, IssueWords } from './issueRows';

const PHASE_ICONS: Record<IssuePhase, LucideIcon> = {
  proposed: Circle,
  active: CircleDot,
  resolved: CircleDot,
  completed: CircleCheck,
  dropped: CircleSlash,
};

/** How an item's state shows: its icon, the icon's colour and its words. */
export interface StateLook {
  icon: LucideIcon;
  /** The class that colours the icon; `text-(--swatch)` reads `color`. */
  tone: string;
  color: string | null;
  label: string;
}

/**
 * An item's state as its forge colours it: GitHub's in the PR state's tokens,
 * a work item's in its process's own colour. A dropped item is neutral on
 * both: Azure DevOps' default for it is white, which a light card would hide.
 * Null while the state isn't known.
 */
export function stateLook(
  issue: Pick<IssueRow, 'provider' | 'kind' | 'state' | 'phase' | 'stateColor'>,
  words: IssueWords,
): StateLook | null {
  const { phase, state } = issue;
  if (phase === null || state === null) return null;
  const color = phase === 'dropped' ? null : issue.stateColor;
  const github = issue.provider === 'github';
  return {
    icon: PHASE_ICONS[phase],
    tone: toneOf(phase, github, color),
    color,
    label:
      github && phase === 'dropped'
        ? `${state} ${words.one}, not completed`
        : `${state} ${issue.kind ?? words.one}`,
  };
}

function toneOf(phase: IssuePhase, github: boolean, color: string | null): string {
  if (phase === 'dropped') return 'text-ink-3';
  if (github) return phase === 'completed' ? 'text-pr-merged' : 'text-state-idle';
  return color ? 'text-(--swatch)' : 'text-icon';
}
