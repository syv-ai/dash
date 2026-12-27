import { create } from 'zustand';
import { HELP_COMMAND, USAGE_COMMANDS } from '@shared/conversation/commandNames';
import { useUi } from '@renderer/state/ui';

/** The tasks whose message box shows its shortcuts in its place. */
export const useHelp = create<{ shownIn: ReadonlySet<string> }>(() => ({ shownIn: new Set() }));

export function showHelp(taskId: string, isShown: boolean): void {
  const shownIn = new Set(useHelp.getState().shownIn);
  if (isShown) shownIn.add(taskId);
  else shownIn.delete(taskId);
  useHelp.setState({ shownIn });
}

const openUsage = () => useUi.getState().openSettings('usage');

/** Claude Code's commands that Dash has a page of its own for, by every name they go by. */
const PAGES: ReadonlyMap<string, (taskId: string) => void> = new Map([
  ...USAGE_COMMANDS.map((name) => [name, openUsage] as const),
  [HELP_COMMAND, (taskId: string) => showHelp(taskId, true)] as const,
]);

/** Opens Dash's page for a message that is such a command and no more; false for any other. */
export function openOwnPage(taskId: string, text: string): boolean {
  const open = PAGES.get(text.trim());
  open?.(taskId);
  return open !== undefined;
}
