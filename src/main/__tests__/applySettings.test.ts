import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mainSettingDefaults, type MainSettings } from '@shared/mainSettings';

const m = vi.hoisted(() => ({
  notificationCtor: vi.fn(),
  notificationShow: vi.fn(),
  setDesktopNotification: vi.fn(),
  setCommitAttribution: vi.fn(),
  setCommitAttributionValue: vi.fn(),
  refreshLiveSettings: vi.fn(),
  setStopSessionsOnQuit: vi.fn(),
  setConversations: vi.fn(),
  checkSessions: vi.fn(),
  start: vi.fn(),
  settings: null as unknown as MainSettings,
  reopenConversations: vi.fn(),
  setClaudeEnvVars: vi.fn(),
  setSyncShellEnv: vi.fn(),
  setDefaultEffort: vi.fn(),
  setOrchestratorAccess: vi.fn(),
  setOrchestratorEnabled: vi.fn(),
  setOrchestratorPrompt: vi.fn(),
  healthConfigure: vi.fn(),
  setCommandPriority: vi.fn(),
  setLinkSettings: vi.fn(),
}));

vi.mock('electron', () => ({
  Notification: class {
    static isSupported = () => true;
    on = vi.fn();
    show = m.notificationShow;
    constructor(opts: unknown) {
      m.notificationCtor(opts);
    }
  },
}));
vi.mock('@main/services/session', () => ({
  commandPriorityService: { set: m.setCommandPriority },
  sessionRollover: { check: m.checkSessions },
  taskSessionService: {
    setCommitAttribution: m.setCommitAttribution,
    refreshLiveSettings: m.refreshLiveSettings,
    setStopOnQuit: m.setStopSessionsOnQuit,
    setConversations: m.setConversations,
    setOrchestratorPrompt: m.setOrchestratorPrompt,
  },
}));
vi.mock('@main/services/claude', () => ({
  hookServer: { setDesktopNotification: m.setDesktopNotification },
  setClaudeEnvVars: m.setClaudeEnvVars,
  setCommitAttributionValue: m.setCommitAttributionValue,
  setSyncShellEnv: m.setSyncShellEnv,
  setDefaultEffort: m.setDefaultEffort,
}));
vi.mock('@main/services/health', () => ({
  systemHealthService: { configure: m.healthConfigure },
}));

vi.mock('@main/control', () => ({
  setOrchestratorAccess: m.setOrchestratorAccess,
  setOrchestratorEnabled: m.setOrchestratorEnabled,
}));
vi.mock('@main/services/settings', () => ({
  settingsService: { start: m.start, read: () => m.settings },
}));

import { applySettings } from '../applySettings';

const DEFAULTS = mainSettingDefaults(false);

/** Tells what `applySettings` started of `key`, set to `value`. */
function tell<K extends keyof MainSettings>(key: K, value: MainSettings[K], isChange = true): void {
  m.settings = { ...m.settings, [key]: value };
  m.start.mock.lastCall![0](key, value, { isChange });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.settings = DEFAULTS;
  applySettings({
    links: { setSettings: m.setLinkSettings },
    reopenConversations: m.reopenConversations,
  });
});

const links = { schemes: ['foo'], alwaysOpenSchemes: ['foo'], alwaysOpenFileTypes: ['pdf'] };
const health = { alerts: true, indicator: true, thresholdGb: 8 };

describe('applySettings', () => {
  it.each([
    ['desktopNotification', true, m.setDesktopNotification, { enabled: true }],
    ['commitAttribution', 'Made by me', m.setCommitAttribution, 'Made by me'],
    // Dash's own default.
    ['commitAttribution', null, m.setCommitAttribution, undefined],
    ['customClaudeEnvVars', { FOO: 'bar', LOST: null }, m.setClaudeEnvVars, { FOO: 'bar' }],
    ['syncShellEnv', true, m.setSyncShellEnv, true],
    ['effortLevel', 'high', m.setDefaultEffort, 'high'],
    // Claude Code decides.
    ['effortLevel', 'auto', m.setDefaultEffort, null],
    ['stopSessionsOnQuit', true, m.setStopSessionsOnQuit, true],
    ['showConversation', true, m.setConversations, true],
    ['orchestratorAccess', true, m.setOrchestratorAccess, true],
    ['orchestratorEnabled', false, m.setOrchestratorEnabled, false],
    ['orchestratorPrompt', '', m.setOrchestratorPrompt, ''],
    ['memoryWarning', false, m.healthConfigure, { ...health, alerts: false }],
    ['memoryWarningGb', 12, m.healthConfigure, { ...health, thresholdGb: 12 }],
    ['systemHealthIcon', false, m.healthConfigure, { ...health, indicator: false }],
    ['commandPriority', 'normal', m.setCommandPriority, 'normal'],
    ['links', links, m.setLinkSettings, links],
  ] as const)('%s (%j) reaches its reader', async (key, value, reader, expected) => {
    tell(key, value as never);
    await vi.waitFor(() => expect(reader).toHaveBeenCalledExactlyOnceWith(expected));
  });

  it('writes the live sessions’ files once all of them are in, not by the trailer alone', () => {
    tell('commitAttribution', 'Mine', false);
    expect(m.setCommitAttributionValue).toHaveBeenCalledExactlyOnceWith('Mine');
    expect(m.setCommitAttribution).not.toHaveBeenCalled();
    m.start.mock.lastCall![1]();
    expect(m.refreshLiveSettings).toHaveBeenCalledOnce();
  });

  it('shows a test notification as they are turned on, so macOS asks, not at every start', () => {
    tell('desktopNotification', true, false);
    tell('desktopNotification', false);
    expect(m.notificationShow).not.toHaveBeenCalled();
    tell('desktopNotification', true);
    expect(m.notificationCtor).toHaveBeenCalledExactlyOnceWith({
      title: 'Dash',
      body: 'Notifications enabled!',
    });
  });

  it('brings the sessions over as the person changes to conversations or back, not at the start', () => {
    tell('showConversation', true, false);
    expect(m.checkSessions).not.toHaveBeenCalled();
    tell('showConversation', false);
    expect(m.checkSessions).toHaveBeenCalledOnce();
    expect(m.reopenConversations).not.toHaveBeenCalled();
    tell('showConversation', true);
    expect(m.reopenConversations).toHaveBeenCalledOnce();
  });
});
