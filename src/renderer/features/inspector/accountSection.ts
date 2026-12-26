import { flushSync } from 'react-dom';
import { useUi } from '@renderer/state/ui';
import { showStackSection } from '@renderer/ui/blocks';

/** What Details' Account section holds, while Details shows with it unfolded. */
let content: Element | null = null;

/** The ref of the Account section's content. */
export const accountContentRef = (el: Element | null): void => void (content = el);

/** Open Details' Account section and, where Details shows, bring it into sight. */
export function openAccountSection(): void {
  // Folded, it has no content to go to until it has rendered.
  flushSync(() => useUi.getState().setSectionOpen('details.account', true));
  if (content) showStackSection(content);
}
