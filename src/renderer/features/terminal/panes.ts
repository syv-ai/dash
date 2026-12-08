import type { Tab } from '@shared/drawerTabs';
import { TAB_CLOSE, type PaneOptions } from '@renderer/state/keyboard';

/** What a terminal pane asks of its session: the keys it keeps, and the keyboard. */
interface PaneSession {
  ownsKey(e: KeyboardEvent): boolean;
  focus(): void;
}

/** The agent's terminal as a pane: it answers no tab command, so Close tab never ends a session. */
export function agentPane(session: () => PaneSession | undefined): PaneOptions {
  return {
    id: 'agent',
    kind: 'agentTerminal',
    owns: (e) => session()?.ownsKey(e) === true,
    focus: () => session()?.focus(),
  };
}

/**
 * The shell drawer as a pane: Close tab closes the shown tab when it is a
 * shell and not the last. A service tab runs a project's service, which a
 * stray chord should not stop; its ✕ still does.
 */
export function drawerPane({
  tabs,
  shown,
  session,
  close,
}: {
  tabs: readonly Tab[];
  /** The tab on screen: null while the drawer is collapsed. */
  shown: string | null;
  session: (tabId: string) => PaneSession | undefined;
  close: (tabId: string) => void;
}): PaneOptions {
  const tab = tabs.find((t) => t.id === shown);
  const closeable = tab?.kind === 'shell' && tabs.length > 1;
  const onScreen = () => (shown === null ? undefined : session(shown));
  return {
    id: 'drawer',
    kind: 'shellDrawer',
    owns: (e) => onScreen()?.ownsKey(e) === true,
    focus: () => onScreen()?.focus(),
    handlers: { [TAB_CLOSE]: closeable ? () => close(tab.id) : undefined },
  };
}
