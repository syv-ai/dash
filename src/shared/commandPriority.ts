/** How a task's Bash commands rank against the person's own apps: beside them, or giving way. */
export const COMMAND_PRIORITIES = ['normal', 'low'] as const;
export type CommandPriority = (typeof COMMAND_PRIORITIES)[number];

export const DEFAULT_COMMAND_PRIORITY: CommandPriority = 'low';
