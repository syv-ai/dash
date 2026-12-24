import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { selectLayout, useEditorTabs } from '../editorTabsStore';

type Storage = ReturnType<typeof installWindow>;
let storage: Storage;

beforeEach(() => {
  storage = installWindow(makeElectronApiMock());
  useEditorTabs.setState({ layouts: {}, reveal: null, closed: {} });
});

afterEach(() => resetWindow());

const layoutOf = (key: string) => selectLayout(key)(useEditorTabs.getState());

describe('editorTabsStore', () => {
  it('persists a task workspace and restores it', () => {
    const s = useEditorTabs.getState();
    s.load('task-1', true);
    s.open('task-1', 'src/a.ts');
    s.open('task-1', 'src/b.ts', { toSide: true });
    const saved = layoutOf('task-1');

    useEditorTabs.setState({ layouts: {} });
    useEditorTabs.getState().load('task-1', true);
    expect(saved).toMatchObject(layoutOf('task-1'));
    expect(saved.groups).toHaveLength(2);
  });

  it('does not persist a workspace loaded without persistence', () => {
    const s = useEditorTabs.getState();
    s.load('/tmp/memory', false);
    s.open('/tmp/memory', 'MEMORY.md');
    expect(storage.getItem('dash:editor-tabs:/tmp/memory')).toBeNull();
  });

  it('restores a layout stored under its raw name by an earlier build', () => {
    const layout = {
      groups: [{ tabs: ['src/a.ts', 'src/b.ts'], active: 'src/b.ts', preview: null }],
      focused: 0,
    };
    storage.setItem('dash:editor-tabs:task-3', JSON.stringify(layout));
    useEditorTabs.getState().load('task-3', true);
    expect(layoutOf('task-3')).toEqual(layout);
  });

  it('a stored layout that does not parse loads empty', () => {
    storage.setItem('dash:editor-tabs:task-4', '{nope');
    useEditorTabs.getState().load('task-4', true);
    expect(layoutOf('task-4').groups.flatMap((g) => g.tabs)).toEqual([]);
  });

  it('opens at a range and asks the focused group to reveal it, once', () => {
    const s = useEditorTabs.getState();
    s.load('task-2', false);
    s.open('task-2', 'a.ts');
    s.open('task-2', 'b.ts', { toSide: true });
    const range = { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 9 };
    s.openAt('task-2', 'c.ts', range);

    const reveal = useEditorTabs.getState().reveal!;
    expect(reveal).toMatchObject({ key: 'task-2', group: 1, path: 'c.ts', range });
    expect(layoutOf('task-2').groups[1]!.active).toBe('c.ts');

    useEditorTabs.getState().clearReveal(reveal.nonce + 1);
    expect(useEditorTabs.getState().reveal).not.toBeNull();
    useEditorTabs.getState().clearReveal(reveal.nonce);
    expect(useEditorTabs.getState().reveal).toBeNull();
  });
});

describe('reopening closed tabs', () => {
  it('reopens the last closed first, each in its group', () => {
    const s = useEditorTabs.getState();
    s.load('t', false);
    s.open('t', 'x.ts');
    s.open('t', 'a.ts');
    s.open('t', 'b.ts', { toSide: true });
    s.open('t', 'c.ts');
    s.close('t', 0, 'a.ts');
    s.close('t', 1, 'b.ts');
    expect(layoutOf('t').groups.map((g) => g.tabs)).toEqual([['x.ts'], ['c.ts']]);
    s.reopen('t');
    expect(layoutOf('t').groups[1]).toMatchObject({ tabs: ['c.ts', 'b.ts'], active: 'b.ts' });
    s.reopen('t');
    expect(layoutOf('t').groups[0]).toMatchObject({ tabs: ['x.ts', 'a.ts'], active: 'a.ts' });
    expect(layoutOf('t').focused).toBe(0);
  });

  it('a group gone since is split off again', () => {
    const s = useEditorTabs.getState();
    s.load('t', false);
    s.open('t', 'a.ts');
    s.open('t', 'b.ts', { toSide: true });
    s.close('t', 1, 'b.ts');
    expect(layoutOf('t').groups).toHaveLength(1);
    s.reopen('t');
    expect(layoutOf('t').groups.map((g) => g.tabs)).toEqual([['a.ts'], ['b.ts']]);
  });

  it('with nothing closed changes nothing', () => {
    const s = useEditorTabs.getState();
    s.load('t', false);
    s.open('t', 'a.ts');
    const before = layoutOf('t');
    s.reopen('t');
    expect(layoutOf('t')).toBe(before);
  });

  it('keeps the last twenty', () => {
    const s = useEditorTabs.getState();
    s.load('t', false);
    const paths = Array.from({ length: 25 }, (_, i) => `f${i}.ts`);
    for (const p of paths) s.open('t', p);
    s.closeMany('t', 0, paths);
    expect(useEditorTabs.getState().closed.t?.map((c) => c.path)).toEqual(paths.slice(5));
  });
});
