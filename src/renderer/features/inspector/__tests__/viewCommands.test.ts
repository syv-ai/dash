import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { inspectorCommands, viewHandlers, type ViewShell } from '../commands';

/*
 * The task sidebar's view chords, through the registry as a key runs them,
 * answered by the sidebar on screen: a view shows and focus goes to its
 * list; a collapsed sidebar shows narrow and none ever expands.
 */

const teardowns: Teardown[] = [];
beforeEach(() => {
  teardowns.push(commands.register(inspectorCommands));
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
    scoped: true,
    select: vi.fn(),
    flipScope: vi.fn(),
    toggleDetails: vi.fn(),
    showNarrow: vi.fn(),
    unfoldList: vi.fn(),
    focusSheet: vi.fn(),
    ...over,
  };
  teardowns.push(commands.offer(() => viewHandlers(shell)));
  return shell;
}

describe('the view chords', () => {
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

  it('view.agent is inert in review mode, where view.files shows review mode’s Files', () => {
    const shell = sidebar({ tabs: REVIEW, view: 'overview' });
    expect(commands.run('view.agent', null)).toBe(false);
    expect(commands.run('view.files', null)).toBe(true);
    expect(shell.select).toHaveBeenCalledWith('files');
  });

  it('view.filesScope flips Files between all files and changes, only on Files with git', () => {
    const shell = sidebar();
    expect(commands.run('view.filesScope', null)).toBe(true);
    expect(shell.flipScope).toHaveBeenCalledOnce();
    teardowns.splice(1).forEach((t) => t());
    sidebar({ view: 'history' });
    expect(commands.run('view.filesScope', null)).toBe(false);
    teardowns.splice(1).forEach((t) => t());
    sidebar({ scoped: false });
    expect(commands.run('view.filesScope', null)).toBe(false);
  });

  it('view.details toggles Details and focuses the pane it shows', () => {
    const shell = sidebar();
    commands.run('view.details', null);
    expect(shell.toggleDetails).toHaveBeenCalledOnce();
    expect(shell.focusSheet).toHaveBeenCalledWith(true);
  });

  it('every view chord is inert with no task sidebar on screen', () => {
    expect(inspectorCommands.filter((c) => commands.run(c.id, null))).toEqual([]);
  });
});
