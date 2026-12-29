import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import {
  NO_LINK_SETTINGS,
  addScheme,
  forgetFileType,
  forgetScheme,
  rememberFileType,
  rememberScheme,
  removeScheme,
} from '@shared/links';
import { useSettings } from '../settingsStore';

beforeEach(() => void installWindow(makeElectronApiMock()));
afterEach(() => resetWindow());

describe('settingsStore generated actions', () => {
  it('exposes a working value-setter for representative fields (name generation is correct)', () => {
    const s = useSettings.getState();
    s.setTheme('light');
    expect(useSettings.getState().theme).toBe('light');
    s.setShowTaskTokens(false);
    expect(useSettings.getState().showTaskTokens).toBe(false);
    s.setEffortLevel('high');
    expect(useSettings.getState().effortLevel).toBe('high');
    s.setShellDrawerCollapsed(true);
    expect(useSettings.getState().shellDrawerCollapsed).toBe(true);
  });

  it('generates a setter for every registered field', async () => {
    const { SETTINGS_REGISTRY } = await import('../settingsKeys');
    const store = useSettings.getState() as unknown as Record<string, unknown>;
    for (const e of SETTINGS_REGISTRY) {
      const name = `set${e.field[0]!.toUpperCase()}${e.field.slice(1)}`;
      expect(typeof store[name]).toBe('function');
    }
  });

  it('every setter accepts either a value or a function of the current one', () => {
    const s = useSettings.getState();
    s.setShowTaskCost(true);
    s.setShowTaskCost((v) => !v);
    expect(useSettings.getState().showTaskCost).toBe(false);

    s.setUnseenTaskIds(new Set(['a']));
    expect([...useSettings.getState().unseenTaskIds]).toEqual(['a']);
    s.setUnseenTaskIds((prev) => new Set([...prev, 'b']));
    expect([...useSettings.getState().unseenTaskIds].sort()).toEqual(['a', 'b']);

    s.setPreferredIDE('vscode');
    s.setPreferredIDE((cur) => (cur === 'vscode' ? 'auto' : cur));
    expect(useSettings.getState().preferredIDE).toBe('auto');
  });
});

describe('terminalsKeptReady setting', () => {
  it('defaults to 5', async () => {
    const { defaultSettings } = await import('../settingsKeys');
    expect(defaultSettings().terminalsKeptReady).toBe(5);
  });

  it('clamps a stored value and falls back on garbage', async () => {
    const { SETTINGS_REGISTRY } = await import('../settingsKeys');
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'terminalsKeptReady');
    expect(e?.codec.decode('40')).toBe(14);
    expect(e?.codec.decode('0')).toBe(2);
    expect(e?.codec.decode('abc')).toBe(5);
    expect(e?.codec.decode('')).toBe(5);
    expect(e?.codec.decode('8')).toBe(8);
    expect(e?.codec.decode(null)).toBe(5);
  });
});

describe('setLinks', () => {
  const links = () => useSettings.getState().links;
  const { setLinks } = useSettings.getState();
  beforeEach(() => setLinks(NO_LINK_SETTINGS));

  it('stores a value sanitised: no denied scheme, no executable type', () => {
    setLinks({
      schemes: ['javascript', 'Acme:'],
      alwaysOpenSchemes: ['ssh', 'acme'],
      alwaysOpenFileTypes: ['exe', '.PDF'],
    });
    expect(links()).toEqual({
      schemes: ['acme'],
      alwaysOpenSchemes: ['acme'],
      alwaysOpenFileTypes: ['pdf'],
    });
  });

  it('sanitises what an updater returns', () => {
    setLinks((l) => ({ ...l, alwaysOpenFileTypes: ['sh', 'pdf'] }));
    expect(links().alwaysOpenFileTypes).toEqual(['pdf']);
  });

  it('adds a scheme, and keeps the settings, same reference, for one it refuses', () => {
    setLinks((l) => addScheme(l, 'acme'));
    expect(links().schemes).toEqual(['acme']);
    const before = links();
    setLinks((l) => addScheme(l, 'javascript'));
    setLinks((l) => addScheme(l, 'slack'));
    expect(links()).toBe(before);
  });

  it('removes a scheme with its "open without asking"', () => {
    setLinks((l) => rememberScheme(addScheme(l, 'acme'), 'acme'));
    setLinks((l) => removeScheme(l, 'acme'));
    expect(links()).toEqual(NO_LINK_SETTINGS);
  });

  it('remembers and forgets a built-in or added scheme, never an unknown one', () => {
    setLinks((l) => rememberScheme(rememberScheme(l, 'slack'), 'nope'));
    expect(links().alwaysOpenSchemes).toEqual(['slack']);
    setLinks((l) => forgetScheme(l, 'slack'));
    expect(links().alwaysOpenSchemes).toEqual([]);
  });

  it('remembers and forgets a file type, never an executable one', () => {
    setLinks((l) => rememberFileType(rememberFileType(l, '.PDF'), 'exe'));
    expect(links().alwaysOpenFileTypes).toEqual(['pdf']);
    setLinks((l) => forgetFileType(l, 'pdf'));
    expect(links().alwaysOpenFileTypes).toEqual([]);
  });
});
