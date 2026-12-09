import type { RichTooltip } from '@renderer/ui/primitives';

interface TaskTooltipInput {
  name: string;
  /** Why a needs-you or failed task stopped. */
  reason?: string;
  projectName?: string;
  /** None for a plain folder's task. */
  branch?: string;
  stateLabel: string;
  /** The session's context used, once it has replied. */
  contextPct?: number | null;
}

/** A task's tooltip wherever the sidebar lists it (a row, the rail): its whole
 *  name, which a row cuts short, then where it is and how it stands. */
export function taskTooltip(t: TaskTooltipInput): RichTooltip {
  return {
    title: t.name,
    ...(t.reason ? { body: t.reason } : {}),
    lines: [
      ...(t.projectName ? [{ label: 'Project', value: t.projectName }] : []),
      ...(t.branch ? [{ label: 'Branch', value: t.branch }] : []),
      { label: 'State', value: t.stateLabel },
      ...(typeof t.contextPct === 'number'
        ? [{ label: 'Context', value: `${t.contextPct}%` }]
        : []),
    ],
  };
}
