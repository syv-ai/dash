import { selectTokenTotals, useProjects } from '@renderer/state/projects';
import { TokenBadge } from './TokenBadge';

interface TaskTokenBadgeProps {
  taskId: string;
  size?: 'sm' | 'md';
  precise?: boolean;
}

/** The task's token badge, read by id so a recompute re-renders only this (D203). */
export function TaskTokenBadge({ taskId, ...badge }: TaskTokenBadgeProps) {
  const totals = useProjects((s) => selectTokenTotals(s, taskId));
  if (!totals) return null;
  return <TokenBadge {...totals} {...badge} />;
}
