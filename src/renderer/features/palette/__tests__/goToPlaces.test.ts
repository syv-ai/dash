import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { commands, type Command } from '@renderer/state/keyboard';
import { inspectorCommands, viewHandlers, type ViewShell } from '@renderer/features/inspector';
import { goToClosed, goToClosing, goToRows, pickedBy, toggleGoTo, useGoTo } from '../goToPlaces';

/*
 * What Go to… lists for the task on screen, each place answered by the
 * command its owner registers (the sidebar's views through the views it
 * offers), and the letter that picks one.
 */

const teardowns: Teardown[] = [];
let editorOpen = true;
/** The pane commands' stand-ins: the agent terminal and the shell always there, the editor while it has a file. */
const panes: Command[] = [
  { id: 'pane.agent', label: 'Terminal', category: 'Test', run: () => {} },
  {
    id: 'editor.focus',
    label: 'Editor',
    category: 'Test',
    enabled: () => editorOpen,
    run: () => {},
  },
  { id: 'pane.shell', label: 'Shell', category: 'Test', run: () => {} },
];

beforeEach(() => {
  editorOpen = true;
  teardowns.push(commands.register([...panes, ...inspectorCommands]));
});
afterEach(() => {
  for (const teardown of teardowns.splice(0).reverse()) teardown();
});

/** The task sidebar on screen, offering its views as `RightInspector` does. */
function sidebar(over: Partial<ViewShell>) {
  const shell: ViewShell = {
    layout: 'narrow',
    tabs: ['files', 'history', 'agent'],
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
}

const labels = () => goToRows(null).map((r) => r.label);

describe('Go to… lists', () => {
  it('every place of a task with git, PRs and a file open', () => {
    sidebar({ tabs: ['files', 'history', 'agent', 'prs'] });
    expect(labels()).toEqual([
      'Terminal',
      'Editor',
      'Files',
      'Changes',
      'History',
      'Agent',
      'PRs',
      'Details',
      'Shell',
    ]);
  });

  it('no PRs while the branch has none, and no Editor with no file open', () => {
    editorOpen = false;
    sidebar({});
    expect(labels()).toEqual([
      'Terminal',
      'Files',
      'Changes',
      'History',
      'Agent',
      'Details',
      'Shell',
    ]);
  });

  it('no Changes or History in a folder with no git', () => {
    sidebar({ tabs: ['files', 'agent'], scope: null });
    expect(labels()).toEqual(['Terminal', 'Editor', 'Files', 'Agent', 'Details', 'Shell']);
  });

  it("review mode's Files and History, with no Changes or Agent", () => {
    sidebar({ tabs: ['overview', 'files', 'threads', 'history'], view: 'overview', scope: null });
    expect(labels()).toEqual(['Terminal', 'Editor', 'Files', 'History', 'Details', 'Shell']);
  });

  it('only the panes with no task sidebar on screen', () => {
    expect(labels()).toEqual(['Terminal', 'Editor', 'Shell']);
  });
});

describe('a letter', () => {
  const key = (key: string, mods: Partial<KeyboardEvent> = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...mods,
  });

  it('picks its place, in either case', () => {
    sidebar({});
    const rows = goToRows(null);
    expect(pickedBy(rows, key('h'))?.command).toBe('view.history');
    expect(pickedBy(rows, key('C'))?.command).toBe('view.changes');
  });

  it('picks nothing with a modifier held, or for a place not listed', () => {
    sidebar({ tabs: ['files', 'history', 'agent'] });
    const rows = goToRows(null);
    expect(pickedBy(rows, key('h', { metaKey: true }))).toBeUndefined();
    expect(pickedBy(rows, key('p'))).toBeUndefined();
  });
});

describe('the box', () => {
  it('opens on the chord, and the chord again closes it', () => {
    useGoTo.setState({ open: false, closing: false, box: 0 });
    toggleGoTo();
    expect(useGoTo.getState()).toEqual({ open: true, closing: false, box: 1 });
    toggleGoTo();
    expect(useGoTo.getState().open).toBe(false);
  });

  it('opened while the last fades is a new box, which the old one’s end leaves open', () => {
    useGoTo.setState({ open: false, closing: false, box: 0 });
    toggleGoTo();
    goToClosing(1);
    toggleGoTo();
    goToClosed(1);
    expect(useGoTo.getState()).toEqual({ open: true, closing: false, box: 2 });
    goToClosing(2);
    goToClosed(2);
    expect(useGoTo.getState().open).toBe(false);
  });
});
