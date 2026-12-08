import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { chord } from '@shared/keyChord';
import { useSettings } from '@renderer/state/settings';
import { chordsOf, conflicts } from '../bindings';
import { commands, type Command } from '../commands';

const unregister = commands.register([
  {
    id: 'tab.close',
    label: 'Close tab',
    category: 'Editor',
    keys: { darwin: ['Meta+w'], other: ['Ctrl+w', 'Ctrl+F4'] },
  },
  { id: 'palette.only', label: 'Palette only', category: 'Test' },
]);
afterAll(unregister);
afterEach(() => useSettings.setState({ keybindings: {} }));

describe('chordsOf', () => {
  it("gives the command's default for the OS", () => {
    expect(chordsOf('tab.close', 'darwin')).toEqual([chord('Meta+w')]);
    expect(chordsOf('tab.close', 'win32')).toEqual([chord('Ctrl+w'), chord('Ctrl+F4')]);
    expect(chordsOf('palette.only', 'linux')).toEqual([]);
    expect(chordsOf('unknown', 'linux')).toEqual([]);
  });

  it('gives the override when one is stored, and none for []', () => {
    useSettings.setState({ keybindings: { 'tab.close': ['Meta+Shift+x'] } });
    expect(chordsOf('tab.close', 'darwin')).toEqual([chord('Meta+Shift+x')]);
    useSettings.setState({ keybindings: { 'tab.close': [] } });
    expect(chordsOf('tab.close', 'linux')).toEqual([]);
  });
});

describe('conflicts', () => {
  const command = (id: string, keys: string[], panes?: Command['panes']): Command => ({
    id,
    label: id,
    category: 'Test',
    keys: { darwin: keys, other: keys },
    panes,
  });
  const clashes = (list: Command[], overrides: Record<string, string[]> = {}) =>
    conflicts(list, (id) =>
      (overrides[id] ?? list.find((c) => c.id === id)?.keys?.darwin ?? []).map((k) => chord(k)),
    );

  it("flags both commands once one is rebound onto the other's chord", () => {
    const list = [command('task.next', ['Meta+Shift+k']), command('view.files', ['Meta+Shift+e'])];
    expect(clashes(list).size).toBe(0);
    expect(clashes(list, { 'task.next': ['Meta+Shift+e'] })).toEqual(
      new Map([
        ['task.next', ['view.files']],
        ['view.files', ['task.next']],
      ]),
    );
  });

  it('leaves two on one chord alone when their panes never meet', () => {
    const list = [command('a', ['Meta+y'], ['editor']), command('b', ['Meta+y'], ['appSidebar'])];
    expect(clashes(list).size).toBe(0);
  });

  it('flags one that applies anywhere against either', () => {
    const list = [
      command('a', ['Meta+y'], ['editor']),
      command('b', ['Meta+y'], ['appSidebar']),
      command('c', ['Meta+y']),
    ];
    expect(clashes(list)).toEqual(
      new Map([
        ['a', ['c']],
        ['b', ['c']],
        ['c', ['a', 'b']],
      ]),
    );
  });

  it('reads a chord by its keys, however it was written', () => {
    const list = [
      command('a', ['Shift+Meta+y']),
      command('b', ['Meta+Shift+y']),
      // The recorder writes a digit by its physical key; a default by its character.
      command('c', ['Meta+1']),
      command('d', ['Meta+code:Digit1']),
    ];
    expect(clashes(list).get('a')).toEqual(['b']);
    expect(clashes(list).get('c')).toEqual(['d']);
  });
});
