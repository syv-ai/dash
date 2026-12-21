import { useChordKeys } from '@renderer/state/keyboard';
import {
  VIEW_AGENT,
  VIEW_DETAILS,
  VIEW_FILES,
  VIEW_HISTORY,
  VIEW_ISSUES,
  VIEW_PRS,
} from './commands';
import type { SidebarView } from './sidebarState';

/** Each view's chord as keycaps, for the tabs, Details and the rail that show it. */
export function useViewKeys(): Partial<Record<SidebarView, readonly string[]>> {
  return {
    files: useChordKeys(VIEW_FILES),
    history: useChordKeys(VIEW_HISTORY),
    agent: useChordKeys(VIEW_AGENT),
    issues: useChordKeys(VIEW_ISSUES),
    prs: useChordKeys(VIEW_PRS),
    details: useChordKeys(VIEW_DETAILS),
  };
}
