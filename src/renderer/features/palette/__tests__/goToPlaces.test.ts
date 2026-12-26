import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { commands, type Command } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { inspectorCommands, viewHandlers, type ViewShell } from '@renderer/features/inspector';
import { notesOnScreen, useCommentsStore } from '@renderer/features/comments';
import type { DiffComment } from '@shared/diffComments';
import { paletteCommands } from '../commands';
import {
  goToClosed,
  goToClosing,
  goToRows,
  pickedBy,
  showGoToNotes,
  toggleGoTo,
  useGoTo,
} from '../goToPlaces';

/*
 * What Go to… lists for the task on screen: every place, available while the
 * command its owner registers answers it (the sidebar's views through the
 * views it offers), and the letter that picks one.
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
  teardowns.push(commands.register([...panes, ...inspectorCommands, ...paletteCommands]));
  useCommentsStore.setState({ taskId: 't1', disabled: false, byFile: {} });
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

const labels = () =>
  goToRows(null)
    .filter((r) => r.available)
    .map((r) => r.label);
const ALL = [
  'Terminal',
  'Editor',
  'Notes',
  'Overview',
  'Files',
  'Changes',
  'Threads',
  'History',
  'Agent',
  'Issues',
  'PRs',
  'Details',
  'Shell',
];

describe('Go to…', () => {
  it('lists every place, whatever there is to act on', () => {
    expect(goToRows(null).map((r) => r.label)).toEqual(ALL);
    sidebar({ tabs: ['files', 'agent'], scope: null });
    expect(goToRows(null).map((r) => r.label)).toEqual(ALL);
  });
});

describe('Go to…’s places', () => {
  it('each have their letter and command, in order', () => {
    expect(goToRows(null).map(({ label, letter, command }) => [label, letter, command])).toEqual([
      ['Terminal', 't', 'pane.agent'],
      ['Editor', 'e', 'editor.focus'],
      ['Notes', 'n', 'notes.goTo'],
      ['Overview', 'o', 'view.overview'],
      ['Files', 'f', 'view.files'],
      ['Changes', 'c', 'view.changes'],
      ['Threads', 'r', 'view.threads'],
      ['History', 'h', 'view.history'],
      ['Agent', 'a', 'view.agent'],
      ['Issues', 'i', 'view.issues'],
      ['PRs', 'p', 'view.prs'],
      ['Details', 'd', 'view.details'],
      ['Shell', 's', 'pane.shell'],
    ]);
  });

  it('never share a letter', () => {
    const letters = goToRows(null).map((r) => r.letter);
    expect(new Set(letters).size).toBe(letters.length);
  });

  it('list Agent as Context, on a letter of its own, once the setting is on', () => {
    useSettings.setState({ contextTab: true });
    onTestFinished(() => {
      useSettings.setState({ contextTab: false });
    });
    const rows = goToRows(null);
    expect(rows.find((r) => r.command === 'view.agent')).toMatchObject({
      label: 'Context',
      letter: 'x',
    });
    expect(rows.filter((r) => r.letter === 'x')).toHaveLength(1);
  });

  it('each have a name that starts with a capital', () => {
    for (const { label } of goToRows(null)) expect(label[0], label).toMatch(/\p{Lu}/u);
  });

  it('each take the first letter of their name no other place has', () => {
    const rows = goToRows(null);
    for (const { label, letter } of rows) {
      const name = label.toLowerCase();
      const taken = rows.filter((r) => r.label !== label).map((r) => r.letter);
      expect(name, `${label}'s ${letter}`).toContain(letter);
      expect([...name.slice(0, name.indexOf(letter))].filter((l) => !taken.includes(l))).toEqual(
        [],
      );
    }
  });
});

describe('Go to…’s Notes', () => {
  const note = (id: string, viewScope: string) =>
    ({ id, filePath: 'a.ts', startLine: 1, endLine: 1, viewScope, replyTo: null }) as DiffComment;
  /** The task sidebar shows t1's working tree. */
  const onScreen = () =>
    teardowns.push(notesOnScreen.offer(() => ({ taskId: 't1', scope: 'live', show: () => {} })));
  const notes = () => goToRows(null).find((r) => r.label === 'Notes');

  it('is available while the view on screen has notes', () => {
    onScreen();
    useCommentsStore.setState({ byFile: { 'a.ts': [note('n1', 'live')] } });
    expect(notes()).toMatchObject({ letter: 'n', available: true });
  });

  it('is greyed with none in the view, though another view has some', () => {
    onScreen();
    useCommentsStore.setState({ byFile: { 'a.ts': [note('n1', 'commit:abc')] } });
    expect(notes()?.available).toBe(false);
  });

  it('is greyed with no task on screen', () => {
    useCommentsStore.setState({ byFile: { 'a.ts': [note('n1', 'live')] } });
    expect(notes()?.available).toBe(false);
  });

  it('opens the box on its notes, or turns an open box to them', () => {
    useGoTo.setState({ open: false, closing: false, box: 0, step: 'places' });
    showGoToNotes();
    expect(useGoTo.getState()).toEqual({ open: true, closing: false, box: 1, step: 'notes' });
    useGoTo.setState({ step: 'places' });
    showGoToNotes();
    expect(useGoTo.getState()).toEqual({ open: true, closing: false, box: 1, step: 'notes' });
  });
});

describe('Go to… has available', () => {
  it('every place of a task with git, issues, PRs and a file open', () => {
    sidebar({ tabs: ['files', 'history', 'agent', 'issues', 'prs'] });
    expect(labels()).toEqual([
      'Terminal',
      'Editor',
      'Files',
      'Changes',
      'History',
      'Agent',
      'Issues',
      'PRs',
      'Details',
      'Shell',
    ]);
  });

  it('no Issues off a forge, no PRs while the branch has none, and no Editor with no file open', () => {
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

  it("review mode's Overview, Files, Threads and History, with no Changes or Agent", () => {
    sidebar({ tabs: ['overview', 'files', 'threads', 'history'], view: 'overview', scope: null });
    expect(labels()).toEqual([
      'Terminal',
      'Editor',
      'Overview',
      'Files',
      'Threads',
      'History',
      'Details',
      'Shell',
    ]);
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

  it('picks nothing with a modifier held, or for a key that is no place', () => {
    sidebar({ tabs: ['files', 'history', 'agent'] });
    const rows = goToRows(null);
    expect(pickedBy(rows, key('h', { metaKey: true }))).toBeUndefined();
    expect(pickedBy(rows, key('x'))).toBeUndefined();
  });

  it('picks a place with nothing to act on as unavailable', () => {
    sidebar({ tabs: ['files', 'history', 'agent'] });
    expect(pickedBy(goToRows(null), key('p'))).toMatchObject({
      command: 'view.prs',
      available: false,
    });
  });
});

describe('the box', () => {
  it('opens on the chord at its places, and the chord again closes it', () => {
    useGoTo.setState({ open: false, closing: false, box: 0, step: 'notes' });
    toggleGoTo();
    expect(useGoTo.getState()).toEqual({ open: true, closing: false, box: 1, step: 'places' });
    toggleGoTo();
    expect(useGoTo.getState().open).toBe(false);
  });

  it('opened while the last fades is a new box, which the old one’s end leaves open', () => {
    useGoTo.setState({ open: false, closing: false, box: 0 });
    toggleGoTo();
    goToClosing(1);
    toggleGoTo();
    goToClosed(1);
    expect(useGoTo.getState()).toMatchObject({ open: true, closing: false, box: 2 });
    goToClosing(2);
    goToClosed(2);
    expect(useGoTo.getState().open).toBe(false);
  });
});
