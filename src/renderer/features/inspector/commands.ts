import type { FilesScope } from '@renderer/features/git';
import type { Command, Handlers } from '@renderer/state/keyboard';
import { NOTES_SEND } from '@renderer/features/comments';
import type { SidebarView, TabView } from './sidebarState';

export const VIEW_FILES = 'view.files';
export const VIEW_HISTORY = 'view.history';
export const VIEW_AGENT = 'view.agent';
export const VIEW_ISSUES = 'view.issues';
export const VIEW_PRS = 'view.prs';
export const VIEW_CHANGES = 'view.changes';
export const VIEW_FILES_SCOPE = 'view.filesScope';
export const VIEW_DETAILS = 'view.details';

/** The task sidebar's views, palette-only: the mounted sidebar answers each (`viewHandlers`). */
export const inspectorCommands: readonly Command[] = [
  { id: VIEW_FILES, label: 'Show Files', category: 'Task sidebar' },
  { id: VIEW_CHANGES, label: 'Show changes', category: 'Task sidebar' },
  { id: VIEW_HISTORY, label: 'Show History', category: 'Task sidebar' },
  { id: VIEW_AGENT, label: 'Show Agent', category: 'Task sidebar' },
  { id: VIEW_ISSUES, label: 'Show Issues', category: 'Task sidebar' },
  { id: VIEW_PRS, label: 'Show PRs', category: 'Task sidebar' },
  { id: VIEW_FILES_SCOPE, label: 'Files: all files or changes', category: 'Task sidebar' },
  { id: VIEW_DETAILS, label: 'Show details', category: 'Task sidebar' },
];

/** The task sidebar's state: on its rail, one column, or the editor beside the list. */
export type SidebarLayout = 'collapsed' | 'narrow' | 'expanded';

/** What the view commands read and do of the task sidebar on screen. */
export interface ViewShell {
  layout: SidebarLayout;
  /** The views its tabs offer now: normal mode's or review mode's. */
  tabs: readonly SidebarView[];
  view: SidebarView;
  /** What Files lists, where it has the switch (normal mode, with git); null: no switch. */
  scope: FilesScope | null;
  select(view: TabView): void;
  pickScope(scope: FilesScope): void;
  toggleDetails(): void;
  /** Show the collapsed sidebar narrow, as a click on its rail does. */
  showNarrow(): void;
  /** Unfold the expanded sidebar's list column. */
  unfoldList(): void;
  /** Focus the sheet once the view picked shows: Details' pane, or the list's. */
  focusSheet(details: boolean): void;
  /** Threads on its notes tray, Send all to take focus as it shows (review mode). */
  showNotes(): void;
}

/**
 * The view commands' answers. A view's command shows it and puts focus in
 * its list; a collapsed sidebar shows narrow, as its rail's click does, and
 * none ever expands the sidebar on its own. A view with no tab now (PRs with
 * no PR, Issues off a forge, Agent in review mode) leaves the command inert. Files and changes
 * are the one view on either side of its switch.
 */
export function viewHandlers(shell: ViewShell): Handlers {
  const unfold = () => {
    if (shell.layout === 'collapsed') shell.showNarrow();
    else if (shell.layout === 'expanded') shell.unfoldList();
  };
  const reveal = (details: boolean) => {
    unfold();
    shell.focusSheet(details);
  };
  const show = (to: TabView, scope?: FilesScope) =>
    shell.tabs.includes(to)
      ? () => {
          shell.select(to);
          if (scope && shell.scope !== null) shell.pickScope(scope);
          reveal(false);
        }
      : undefined;
  const { scope } = shell;
  return {
    [VIEW_FILES]: show('files', 'all'),
    [VIEW_CHANGES]: scope === null ? undefined : show('files', 'changed'),
    [VIEW_HISTORY]: show('history'),
    [VIEW_AGENT]: show('agent'),
    [VIEW_ISSUES]: show('issues'),
    [VIEW_PRS]: show('prs'),
    [VIEW_FILES_SCOPE]:
      scope !== null && shell.view === 'files'
        ? () => {
            shell.pickScope(scope === 'all' ? 'changed' : 'all');
            reveal(false);
          }
        : undefined,
    [VIEW_DETAILS]: () => {
      if (shell.view !== 'details') shell.toggleDetails();
      reveal(true);
    },
    // Review mode's notes tray is Threads'; outside it the editor's "n to
    // send" holds the tray. The tray takes focus itself, on its Send all.
    [NOTES_SEND]: shell.tabs.includes('threads')
      ? () => {
          shell.select('threads');
          unfold();
          shell.showNotes();
        }
      : undefined,
  };
}
