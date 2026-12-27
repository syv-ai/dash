import { useUi } from '@renderer/state/ui';

/** Claude Code's commands that Dash has a page of its own for, by every name they go by. */
const PAGES: ReadonlyMap<string, string> = new Map([
  ['/usage', 'usage'],
  ['/cost', 'usage'],
  ['/stats', 'usage'],
]);

/** Opens Dash's page for a message that is such a command and no more; false for any other. */
export function openOwnPage(text: string): boolean {
  const page = PAGES.get(text.trim());
  if (page) useUi.getState().openSettings(page);
  return page !== undefined;
}
