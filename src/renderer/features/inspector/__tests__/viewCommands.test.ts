import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { commentCommands, NOTES_SEND } from '@renderer/features/comments';
import { inspectorCommands, sidebarPlaces, viewHandlers, type ViewShell } from '../commands';

/*
 * The task sidebar's view commands, through the registry as a key runs them,
 * answered by the sidebar on screen: a view shows and focus goes to its
 * list; a collapsed sidebar shows narrow and none ever expands.
 */

const teardowns: Teardown[] = [];
beforeEach(() => {
  teardowns.push(commands.register([...inspectorCommands, ...commentCommands]));
});
afterEach(() => {
  for (const teardown of teardowns.splice(0).reverse()) teardown();
});

const NORMAL = ['files', 'history', 'agent'] as const;
const REVIEW = ['overview', 'files', 'threads', 'history'] as const;

/** The sidebar on screen, offering its answers as `RightInspector` does. */
function sidebar(over: Partial<ViewShell> = {}) {
  const shell: ViewShell = {
    layout: 'narrow',
    tabs: NORMAL,
    view: 'files',
    scope: 'changed',
    select: vi.fn(),
    pickScope: vi.fn(),
    toggleDetails: vi.fn(),
    showNarrow: vi.fn(),
    unfoldList: vi.fn(),
    focusSheet: vi.fn(),
    showNotes: vi.fn(),
    ...over,
  };
  teardowns.push(commands.offer(() => viewHandlers(shell)));
  return shell;
}

describe('the view commands', () => {
  it('view.history from collapsed shows History narrow, not expanded, and focuses its list', () => {
    const shell = sidebar({ layout: 'collapsed' });
    expect(commands.run('view.history', null)).toBe(true);
    expect(shell.select).toHaveBeenCalledWith('history');
    expect(shell.showNarrow).toHaveBeenCalledOnce();
    expect(shell.unfoldList).not.toHaveBeenCalled();
    expect(shell.focusSheet).toHaveBeenCalledWith(false);
  });

  it('from expanded it stays expanded, its list column unfolded', () => {
    const shell = sidebar({ layout: 'expanded' });
    commands.run('view.history', null);
    expect(shell.showNarrow).not.toHaveBeenCalled();
    expect(shell.unfoldList).toHaveBeenCalledOnce();
  });

  it('view.prs is inert without PRs, and shows them with', () => {
    expect(commands.run('view.prs', null)).toBe(false);
    teardowns.splice(1).forEach((t) => t());
    const shell = sidebar({ tabs: [...NORMAL, 'prs'] });
    expect(commands.run('view.prs', null)).toBe(true);
    expect(shell.select).toHaveBeenCalledWith('prs');
  });

  it('view.issues is inert without its tab, and shows Issues with it', () => {
    expect(commands.run('view.issues', null)).toBe(false);
    teardowns.splice(1).forEach((t) => t());
    const shell = sidebar({ tabs: [...NORMAL, 'issues'] });
    expect(commands.run('view.issues', null)).toBe(true);
    expect(shell.select).toHaveBeenCalledWith('issues');
  });

  it('view.agent is inert in review mode, where view.files shows review mode’s Files', () => {
    const shell = sidebar({ tabs: REVIEW, view: 'overview' });
    expect(commands.run('view.agent', null)).toBe(false);
    expect(commands.run('view.files', null)).toBe(true);
    expect(shell.select).toHaveBeenCalledWith('files');
  });

  it('view.files shows Files on all files, view.changes on the changes', () => {
    const shell = sidebar({ view: 'history' });
    commands.run('view.files', null);
    expect(shell.select).toHaveBeenLastCalledWith('files');
    expect(shell.pickScope).toHaveBeenLastCalledWith('all');
    commands.run('view.changes', null);
    expect(shell.select).toHaveBeenLastCalledWith('files');
    expect(shell.pickScope).toHaveBeenLastCalledWith('changed');
  });

  it('with no switch (no git, review mode) view.files shows Files as it is, and view.changes is inert', () => {
    const shell = sidebar({ scope: null });
    expect(commands.run('view.changes', null)).toBe(false);
    commands.run('view.files', null);
    expect(shell.select).toHaveBeenCalledWith('files');
    expect(shell.pickScope).not.toHaveBeenCalled();
  });

  it('view.filesScope flips Files between all files and changes, only on Files with git', () => {
    const shell = sidebar();
    expect(commands.run('view.filesScope', null)).toBe(true);
    expect(shell.pickScope).toHaveBeenCalledWith('all');
    teardowns.splice(1).forEach((t) => t());
    sidebar({ view: 'history' });
    expect(commands.run('view.filesScope', null)).toBe(false);
    teardowns.splice(1).forEach((t) => t());
    sidebar({ scope: null });
    expect(commands.run('view.filesScope', null)).toBe(false);
  });

  it('view.details shows Details and focuses its pane, and never hides it', () => {
    const shell = sidebar();
    commands.run('view.details', null);
    expect(shell.toggleDetails).toHaveBeenCalledOnce();
    expect(shell.focusSheet).toHaveBeenCalledWith(true);
    teardowns.splice(1).forEach((t) => t());
    const shown = sidebar({ view: 'details' });
    commands.run('view.details', null);
    expect(shown.toggleDetails).not.toHaveBeenCalled();
    expect(shown.focusSheet).toHaveBeenCalledWith(true);
  });

  it('every view command is inert with no task sidebar on screen', () => {
    expect(inspectorCommands.filter((c) => commands.run(c.id, null))).toEqual([]);
  });
});

describe("the palette's view commands", () => {
  it('are listed in order', () => {
    expect(inspectorCommands.map(({ id }) => id)).toEqual([
      'view.overview',
      'view.files',
      'view.changes',
      'view.threads',
      'view.history',
      'view.agent',
      'view.issues',
      'view.prs',
      'view.filesScope',
      'view.details',
      'task.switchAccount',
    ]);
  });

  it('each show their place by its one name', () => {
    for (const { command, label } of sidebarPlaces())
      expect(inspectorCommands.find((c) => c.id === command)?.label).toBe(`Show ${label}`);
  });

  it('name Agent as the Context tab setting has it, on the same command', () => {
    const label = () => inspectorCommands.find((c) => c.id === 'view.agent')?.label;
    expect(label()).toBe('Show Agent');
    useSettings.setState({ contextTab: true });
    onTestFinished(() => {
      useSettings.setState({ contextTab: false });
    });
    expect(label()).toBe('Show Context');
  });
});

describe('Send notes', () => {
  it('in review mode shows Threads on its notes, a collapsed sidebar narrow, with no landing in the list', () => {
    const shell = sidebar({ tabs: REVIEW, view: 'overview', scope: null, layout: 'collapsed' });
    expect(commands.run(NOTES_SEND, null)).toBe(true);
    expect(shell.select).toHaveBeenCalledWith('threads');
    expect(shell.showNarrow).toHaveBeenCalledOnce();
    expect(shell.showNotes).toHaveBeenCalledOnce();
    expect(shell.focusSheet).not.toHaveBeenCalled();
  });

  it('outside review mode the sidebar leaves it to the editor’s tray', () => {
    const shell = sidebar();
    expect(commands.run(NOTES_SEND, null)).toBe(false);
    expect(shell.showNotes).not.toHaveBeenCalled();
  });
});
