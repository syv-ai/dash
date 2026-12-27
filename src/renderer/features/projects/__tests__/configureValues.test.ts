import { describe, it, expect } from 'vitest';
import {
  configToValues,
  localToValues,
  localValuesOk,
  valuesToConfig,
  valuesToLocal,
} from '../configureValues';

describe('configure form dashAccess', () => {
  it('reads the project default, off when unset', () => {
    expect(configToValues(null, 'p').dashAccess).toBe(false);
    expect(configToValues({ taskDefaults: { dashAccess: true } }, 'p').dashAccess).toBe(true);
  });

  it('writes only an opt-in', () => {
    const on = { ...configToValues(null, 'p'), dashAccess: true };
    expect(valuesToConfig(on).taskDefaults?.dashAccess).toBe(true);
    const off = configToValues(null, 'p');
    expect(valuesToConfig(off).taskDefaults).not.toHaveProperty('dashAccess', false);
  });
});

describe('configure form baseRef', () => {
  it('stays empty when unset and writes none, so saving never pins a guess', () => {
    const unset = configToValues(null, 'p');
    expect(unset.baseRef).toBe('');
    expect(valuesToConfig(unset).taskDefaults?.baseRef).toBeUndefined();
  });

  it('keeps a configured one', () => {
    const set = configToValues({ taskDefaults: { baseRef: 'origin/main' } }, 'p');
    expect(valuesToConfig(set).taskDefaults?.baseRef).toBe('origin/main');
  });
});

describe('configure form permissionMode', () => {
  it('reads auto when unset, and writes a mode only when it is not auto', () => {
    const unset = configToValues(null, 'p');
    expect(unset.permissionMode).toBe('auto');
    expect(valuesToConfig(unset).taskDefaults?.permissionMode).toBeUndefined();
    const edits = { ...unset, permissionMode: 'acceptEdits' as const };
    expect(valuesToConfig(edits).taskDefaults?.permissionMode).toBe('acceptEdits');
  });
});

describe('appended system prompt', () => {
  it('round-trips it, and writes no session block when blank', () => {
    const v = configToValues({ session: { appendSystemPrompt: 'Use pnpm.' } }, 'p');
    expect(v.appendSystemPrompt).toBe('Use pnpm.');
    expect(valuesToConfig({ ...v, appendSystemPrompt: ' Be brief. ' }).session).toEqual({
      appendSystemPrompt: 'Be brief.',
    });
    expect(valuesToConfig({ ...v, appendSystemPrompt: '  ' }).session).toBeUndefined();
  });
});

describe('local-only settings', () => {
  const own = { extraArgs: '', addDirs: [], autoCompactWindow: '', sidebarTabs: {} };

  it('round-trips them and drops blank ones', () => {
    const config = {
      taskDefaults: { extraArgs: '--chrome', addDirs: ['/a'] },
      session: { autoCompactWindow: 600_000 },
      sidebarTabs: { prs: 'hide' as const },
    };
    const { sidebarTabs } = config;
    const values = {
      extraArgs: '--chrome',
      addDirs: ['/a'],
      autoCompactWindow: '600000',
      sidebarTabs,
    };
    expect(localToValues(config)).toEqual(values);
    expect(localToValues({})).toEqual(own);
    expect(
      valuesToLocal(
        {
          extraArgs: ' --chrome ',
          addDirs: [' /a', ''],
          autoCompactWindow: ' 600k ',
          sidebarTabs,
        },
        own,
      ),
    ).toEqual(config);
    expect(
      valuesToLocal({ ...own, extraArgs: '  ', addDirs: [''], autoCompactWindow: ' ' }, values),
    ).toEqual({
      taskDefaults: { extraArgs: undefined, addDirs: undefined },
      session: { autoCompactWindow: undefined },
      sidebarTabs: {},
      showConversation: null,
    });
  });

  it('keeps the compact window with no system prompt, out of the shared file', () => {
    const shared = configToValues(null, 'p');
    expect(valuesToConfig(shared).session).toBeUndefined();
    expect(valuesToLocal({ ...own, autoCompactWindow: '1M' }, own)).toEqual({
      session: { autoCompactWindow: 1_000_000 },
    });
  });

  it("can't be saved with flags, folders or a window a session couldn't take", () => {
    const ok = (over: Partial<typeof own> | { addDirs: string[] }) =>
      localValuesOk({ ...own, ...over });
    expect(ok({ extraArgs: '--chrome', addDirs: ['/a', ''], autoCompactWindow: '1.1M' })).toBe(
      true,
    );
    expect(ok({ extraArgs: '--settings x' })).toBe(false);
    expect(ok({ addDirs: ['~/a'] })).toBe(false);
    for (const window of ['99999', '200', 'auto', '-500k', '200000.5']) {
      expect(ok({ autoCompactWindow: window })).toBe(false);
    }
  });
});
