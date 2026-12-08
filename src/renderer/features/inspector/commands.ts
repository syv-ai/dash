import type { Command, Handlers } from '@renderer/state/keyboard';
import type { SidebarView, TabView } from './sidebarState';

export const VIEW_FILES = 'view.files';
export const VIEW_HISTORY = 'view.history';
export const VIEW_AGENT = 'view.agent';
export const VIEW_PRS = 'view.prs';
export const VIEW_FILES_SCOPE = 'view.filesScope';
export const VIEW_DETAILS = 'view.details';

/** A view's chord: ⌘⇧ with its letter, Ctrl+Shift off macOS, so it works from the terminal. */
const view = (id: string, label: string, key: string): Command => ({
  id,
  label,
  category: 'Task sidebar',
  keys: { darwin: [`Meta+Shift+${key}`], other: [`Ctrl+Shift+${key}`] },
});

/** The task sidebar's views by key: the mounted sidebar answers each (`viewHandlers`). */
export const inspectorCommands: readonly Command[] = [
  view(VIEW_FILES, 'Show Files', 'e'),
  view(VIEW_HISTORY, 'Show History', 'h'),
  view(VIEW_AGENT, 'Show Agent', 'i'),
  view(VIEW_PRS, 'Show PRs', 'r'),
  // Shift turns . into >, so it matches the physical key.
  {
    id: VIEW_FILES_SCOPE,
    label: 'Files: all files or changes',
    category: 'Task sidebar',
    keys: { darwin: ['Meta+Shift+code:Period'], other: ['Ctrl+Shift+code:Period'] },
  },
  { id: VIEW_DETAILS, label: 'Show or hide details', category: 'Task sidebar' },
];

/** The task sidebar's state: on its rail, one column, or the editor beside the list. */
export type SidebarLayout = 'collapsed' | 'narrow' | 'expanded';

/** What the view commands read and do of the task sidebar on screen. */
export interface ViewShell {
  layout: SidebarLayout;
  /** The views its tabs offer now: normal mode's or review mode's. */
  tabs: readonly SidebarView[];
  view: SidebarView;
  /** Files lists all files or the changes (normal mode, with git). */
  scoped: boolean;
  select(view: TabView): void;
  flipScope(): void;
  toggleDetails(): void;
  /** Show the collapsed sidebar narrow, as a click on its rail does. */
  showNarrow(): void;
  /** Unfold the expanded sidebar's list column. */
  unfoldList(): void;
  /** Focus the sheet once the view picked shows: Details' pane, or the list's. */
  focusSheet(details: boolean): void;
}

/**
 * The view commands' answers. A view's chord shows it and puts focus in its
 * list; a collapsed sidebar shows narrow, as its rail's click does, and none
 * ever expands the sidebar on its own. A view with no tab now (PRs with no PR,
 * Agent in review mode) leaves the key alone.
 */
export function viewHandlers(shell: ViewShell): Handlers {
  const reveal = (details: boolean) => {
    if (shell.layout === 'collapsed') shell.showNarrow();
    else if (shell.layout === 'expanded') shell.unfoldList();
    shell.focusSheet(details);
  };
  const show = (to: TabView) =>
    shell.tabs.includes(to)
      ? () => {
          shell.select(to);
          reveal(false);
        }
      : undefined;
  return {
    [VIEW_FILES]: show('files'),
    [VIEW_HISTORY]: show('history'),
    [VIEW_AGENT]: show('agent'),
    [VIEW_PRS]: show('prs'),
    [VIEW_FILES_SCOPE]:
      shell.scoped && shell.view === 'files'
        ? () => {
            shell.flipScope();
            reveal(false);
          }
        : undefined,
    [VIEW_DETAILS]: () => {
      const toDetails = shell.view !== 'details';
      shell.toggleDetails();
      reveal(toDetails);
    },
  };
}
