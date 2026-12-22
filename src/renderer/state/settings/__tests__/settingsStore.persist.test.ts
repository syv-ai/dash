import { afterEach, describe, it, expect, vi } from 'vitest';
import type { StorageValue } from 'zustand/middleware';
import {
  createMemoryStorage,
  fanOutStorage as fanOut,
  runInit,
  type StorageLike,
} from '@renderer/platform';
import { SETTINGS_REGISTRY, type SettingsState } from '../settingsKeys';
// Transforms the graph at collection, which no test's timeout bounds.
import '../settingsStore';

const NAME = 'settings';

/** The settings store's persist storage: every registered field under its own key. */
const fanOutStorage = (backing: StorageLike) => fanOut<SettingsState>(SETTINGS_REGISTRY, backing);

/** getItem is synchronous in this adapter; narrow away the Promise/null arms. */
function read(backing: ReturnType<typeof createMemoryStorage>): StorageValue<SettingsState> {
  return fanOutStorage(backing).getItem(NAME) as StorageValue<SettingsState>;
}

describe('settings persistence (fanOutStorage over the registry)', () => {
  it('setItem fans each field out to its own key in legacy encoding', () => {
    const mem = createMemoryStorage();
    fanOutStorage(mem).setItem(NAME, {
      state: { theme: 'light', showTaskTokens: false } as never,
      version: 0,
    });
    expect(mem.getItem('theme')).toBe('light'); // raw string, not JSON-quoted
    expect(mem.getItem('showTaskTokens')).toBe('false'); // legacy bool string
  });

  it('getItem reassembles state from individual keys', () => {
    const mem = createMemoryStorage();
    mem.setItem('theme', 'light');
    mem.setItem('showTaskTokens', 'false');
    expect(read(mem).state).toMatchObject({ theme: 'light', showTaskTokens: false });
  });

  it('absent keys decode to defaults (system / true)', () => {
    expect(read(createMemoryStorage()).state).toMatchObject({
      theme: 'system',
      showTaskTokens: true,
    });
  });

  it("keeps the orchestrator's role prompt apart: Dash's own (null), none ('') and the person's", () => {
    for (const orchestratorPrompt of [null, '', 'Be brief.\n- One line.']) {
      const mem = createMemoryStorage();
      fanOutStorage(mem).setItem(NAME, { state: { orchestratorPrompt } as never, version: 0 });
      expect(read(mem).state.orchestratorPrompt).toBe(orchestratorPrompt);
    }
    expect(read(createMemoryStorage()).state.orchestratorPrompt).toBeNull();
  });

  it('round-trips an external reader value untouched', () => {
    const mem = createMemoryStorage();
    mem.setItem('theme', 'light');
    expect(read(mem).state.theme).toBe('light');
  });

  it('writes only the keys whose encoded value changed', () => {
    const mem = createMemoryStorage();
    let writes = 0;
    const counting: StorageLike = {
      getItem: (k) => mem.getItem(k),
      setItem: (k, v) => {
        writes++;
        mem.setItem(k, v);
      },
      removeItem: (k) => {
        writes++;
        mem.removeItem(k);
      },
    };
    const s = fanOutStorage(counting);

    s.setItem(NAME, { state: { theme: 'light', showTaskTokens: false } as never, version: 0 });
    expect(writes).toBe(2); // theme + showTaskTokens

    // Re-persisting the same state writes nothing.
    writes = 0;
    s.setItem(NAME, { state: { theme: 'light', showTaskTokens: false } as never, version: 0 });
    expect(writes).toBe(0);

    // Changing one field writes only that key.
    writes = 0;
    s.setItem(NAME, { state: { theme: 'dark', showTaskTokens: false } as never, version: 0 });
    expect(writes).toBe(1);
  });

  it('removes the key when a field is undefined (e.g. commitAttribution default)', () => {
    const mem = createMemoryStorage();
    mem.setItem('commitAttribution', 'old custom text'); // a stale prior value
    fanOutStorage(mem).setItem(NAME, {
      state: { commitAttribution: undefined } as never,
      version: 0,
    });
    expect(mem.getItem('commitAttribution')).toBeNull();
  });
});

describe('settingsModule', () => {
  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('a persist store is empty until init rehydrates it', async () => {
    const localStorage = createMemoryStorage();
    localStorage.setItem('theme', 'light');
    const getItem = vi.spyOn(localStorage, 'getItem');
    (globalThis as unknown as { window: unknown }).window = { localStorage };

    vi.resetModules();
    const { useSettings, settingsModule } = await import('../settingsStore');
    expect(getItem).not.toHaveBeenCalled();
    expect(useSettings.getState().theme).toBe('system');

    const stop = runInit(settingsModule.init);
    expect(useSettings.getState().theme).toBe('light');
    stop();
  });

  it('a change after hydration is stored under its own key', async () => {
    const localStorage = createMemoryStorage();
    (globalThis as unknown as { window: unknown }).window = { localStorage };
    vi.resetModules();
    const { useSettings, settingsModule } = await import('../settingsStore');
    runInit(settingsModule.init);
    useSettings.getState().setTheme('dark');
    expect(localStorage.getItem('theme')).toBe('dark');
  });
});
