import type { RichTooltip } from '@renderer/ui/primitives';

interface TaskTooltipInput {
  name: string;
  /** Why a needs-you or failed task stopped. */
  reason?: string;
  projectName?: string;
  /** The main task it is under. */
  mainTaskName?: string;
  /** None for a plain folder's task. */
  branch?: string;
  stateLabel: string;
  /** The session's context used, once it has replied. */
  contextPct?: number | null;
  /** A main task's tokens and cost, with those of the tasks under it while it is folded. */
  spent?: string;
  /** The live session's memory ("1.2 GB"), once the health icon has sampled it. */
  memory?: string;
  /** The keycaps of the command that opens it (`useChordKeys`), if one does. */
  shortcut?: readonly string[];
}

/** A task's tooltip wherever the sidebar lists it (a row, the rail): its whole
 *  name, which a row cuts short, then where it is and how it stands, and what its session holds. */
export function taskTooltip(t: TaskTooltipInput): RichTooltip {
  return {
    title: t.name,
    ...(t.shortcut ? { shortcut: t.shortcut } : {}),
    ...(t.reason ? { body: t.reason } : {}),
    lines: [
      ...(t.projectName ? [{ label: 'Project', value: t.projectName }] : []),
      ...(t.mainTaskName ? [{ label: 'Main task', value: t.mainTaskName }] : []),
      ...(t.branch ? [{ label: 'Branch', value: t.branch }] : []),
      { label: 'State', value: t.stateLabel },
      ...(typeof t.contextPct === 'number'
        ? [{ label: 'Context', value: `${t.contextPct}%` }]
        : []),
      ...(t.spent ? [{ label: 'Spent', value: t.spent }] : []),
      ...(t.memory ? [{ label: 'Memory', value: t.memory }] : []),
    ],
  };
}
