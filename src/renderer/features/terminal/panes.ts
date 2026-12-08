import type { Tab } from '@shared/drawerTabs';
import { TAB_CLOSE, type PaneOptions } from '@renderer/state/keyboard';

type OwnsKey = (e: KeyboardEvent) => boolean;

/** The agent's terminal as a pane: it answers no tab command, so Close tab never ends a session. */
export function agentPane(ownsKey: OwnsKey): PaneOptions {
  return { id: 'agent', kind: 'agentTerminal', owns: ownsKey };
}

/**
 * The shell drawer as a pane: Close tab closes the shown tab when it is a
 * shell and not the last. A service tab runs a project's service, which a
 * stray chord should not stop; its ✕ still does.
 */
export function drawerPane({
  tabs,
  shown,
  ownsKey,
  close,
}: {
  tabs: readonly Tab[];
  /** The tab on screen: null while the drawer is collapsed. */
  shown: string | null;
  ownsKey: OwnsKey;
  close: (tabId: string) => void;
}): PaneOptions {
  const tab = tabs.find((t) => t.id === shown);
  const closeable = tab?.kind === 'shell' && tabs.length > 1;
  return {
    id: 'drawer',
    kind: 'shellDrawer',
    owns: ownsKey,
    handlers: { [TAB_CLOSE]: closeable ? () => close(tab.id) : undefined },
  };
}
