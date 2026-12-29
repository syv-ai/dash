import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mainSettingDefaults } from '@shared/mainSettings';
import { runInit, type StorageLike } from '@renderer/platform';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { SETTINGS_REGISTRY, type WindowSettings } from '../settingsKeys';
import '../settingsStore';

/** Every setting of the window's, none at its default: a new one doesn't compile until it is here. */
const CHOSEN: WindowSettings = {
  theme: 'dark',
  showTaskTokens: false,
  showTaskCost: false,
  showRateLimits: false,
  showUsageInline: false,
  limitCircles: 'every',
  showPace: true,
  sidebarView: 'tasks',
  sleepingTasksOpen: true,
  showProjectTokens: false,
  notificationSound: 'chime',
  terminalTheme: 'nord',
  terminalFontFamily: 'Menlo',
  terminalsKeptReady: 9,
  newTaskModel: 'opus',
  newTaskPermissionMode: 'acceptEdits',
  customIDE: { path: '/bin/ed', args: ['-n'] },
  usageThresholds: { contextPercentage: 50, fiveHourPercentage: 60, sevenDayPercentage: 70 },
  rotationOrder: ['b', 'a'],
  rotationExclusions: new Set(['c']),
  unseenTaskIds: new Set(['t1', 't2']),
  preferredIDE: 'cursor',
  openFilesIn: 'ide',
  runHtmlScripts: true,
  keybindings: { 'task.new': ['Meta+j'] },
  sidebarCollapsed: true,
  taskSidebarCollapsed: true,
  taskSidebarTabs: { prs: 'hide' },
  contextTab: true,
  shellDrawerCollapsed: true,
  portsDrawerCollapsed: false,
  autoUpdateEnabled: false,
  updateNotificationsEnabled: false,
  lastSeenReleaseNotesVersion: '0.50.0',
  autoSleepAfter: '1h',
};

const MAINS = {
  ...mainSettingDefaults(false),
  showConversation: true,
  effortLevel: 'high' as const,
};

/** The page loaded anew on the same storage, as `main.tsx` starts it. */
async function startPage() {
  vi.resetModules();
  const { useSettings, loadMainSettings, settingsModule } = await import('../settingsStore');
  await loadMainSettings();
  const stop = runInit(settingsModule.init);
  return { useSettings, stop };
}

let storage: StorageLike;
beforeEach(() => {
  const api = makeElectronApiMock({
    'settings:adopt': vi.fn(async () => ({ success: true, data: MAINS })),
    'settings:change': vi.fn(async () => ({ success: true })),
  });
  storage = installWindow(api);
});
afterEach(() => resetWindow());

describe("the window's own settings", () => {
  it('stay as they were stored, whatever main’s are, at every start', async () => {
    for (const { field, key, codec } of SETTINGS_REGISTRY) {
      expect(CHOSEN[field], field).not.toEqual(codec.decode(null));
      storage.setItem(key, codec.encode(CHOSEN[field] as never));
    }
    const stored = () => SETTINGS_REGISTRY.map(({ key }) => [key, storage.getItem(key)]);
    const before = stored();

    for (const start of ['first', 'second']) {
      const { useSettings, stop } = await startPage();
      const shown = Object.entries({ ...MAINS, ...CHOSEN });
      for (const [field, value] of shown) {
        expect(useSettings.getState()[field as keyof WindowSettings], field).toEqual(value);
      }
      expect(stored(), start).toEqual(before);
      useSettings.getState().setSyncShellEnv(true);
      expect(stored(), start).toEqual(before);
      stop();
    }
  });
});
