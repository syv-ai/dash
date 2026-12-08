import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { chord } from '@shared/keyChord';
import { useSettings } from '@renderer/state/settings';
import { chordsOf } from '../bindings';
import { commands } from '../commands';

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
