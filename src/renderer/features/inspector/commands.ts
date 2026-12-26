import type { FilesScope } from '@renderer/features/git';
import { commands, type Command, type Handlers } from '@renderer/state/keyboard';
import { useAccounts } from '@renderer/state/accounts';
import { useUi } from '@renderer/state/ui';
import { useSettings } from '@renderer/state/settings';
import { NOTES_SEND } from '@renderer/features/comments';
import { lookOf, SIDEBAR_VIEWS, type SidebarView, type TabView } from './sidebarViews';

export const VIEW_CHANGES = 'view.changes';
export const VIEW_FILES_SCOPE = 'view.filesScope';
export const VIEW_DETAILS = 'view.details';

/** A place of the task sidebar's that a command shows: in the palette, Go to… and the app menu. */
export interface SidebarPlace {
  command: string;
  /** Its name in Go to… and the app menu's Go group. */
  label: string;
  /** The letter that picks it in Go to…. */
  letter: string;
}

// Files on the changes side of its switch: a place of its own, not a view.
const CHANGES_PLACE: SidebarPlace = {
  command: VIEW_CHANGES,
  label: 'Changes',
  letter: 'c',
};

/** The views' places, in order, Changes right after Files, as `contextTab` names them. */
const viewPlaces = (contextTab: boolean): SidebarPlace[] =>
  SIDEBAR_VIEWS.flatMap(({ id, place: { command } }) => {
    const { label, letter } = lookOf(id, contextTab);
    const own: SidebarPlace = { command, label, letter };
    return id === 'files' ? [own, CHANGES_PLACE] : [own];
  });

/** The task's details, the view row's end button rather than a tab. */
export const DETAILS_PLACE: SidebarPlace = {
  command: VIEW_DETAILS,
  label: 'Details',
  letter: 'd',
};

/** Every place, in order, as the person's settings name them now: in Go to…, the app menu and the palette. */
export const sidebarPlaces = (): SidebarPlace[] => [
  ...viewPlaces(useSettings.getState().contextTab),
  DETAILS_PLACE,
];

const command = ({ command: id }: SidebarPlace): Command => ({
  id,
  // Read as it is listed: the Context tab setting renames one.
  get label() {
    return `Show ${sidebarPlaces().find((p) => p.command === id)!.label}`;
  },
  category: 'Task sidebar',
});

/** The task sidebar's views, palette-only: the mounted sidebar answers each (`viewHandlers`). */
export const inspectorCommands: readonly Command[] = [
  ...viewPlaces(false).map(command),
  { id: VIEW_FILES_SCOPE, label: 'Files: all files or changes', category: 'Task sidebar' },
  command(DETAILS_PLACE),
  {
    id: 'task.switchAccount',
    label: 'Switch account',
    category: 'Tasks',
    enabled: () =>
      useAccounts.getState().accounts.length > 1 && commands.handler(VIEW_DETAILS, null) !== null,
    // Details holds the choice: shown, its Account section open.
    run: () => {
      useUi.getState().setSectionOpen('details.account', true);
      commands.run(VIEW_DETAILS, null);
    },
  },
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
 * no PR, Issues off a forge, Agent in review mode, Overview and Threads out of
 * it) leaves the command inert. Files and changes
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
  const views = SIDEBAR_VIEWS.map(
    ({ id, place }) => [place.command, show(id, id === 'files' ? 'all' : undefined)] as const,
  );
  return {
    ...Object.fromEntries(views),
    [VIEW_CHANGES]: scope === null ? undefined : show('files', 'changed'),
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
