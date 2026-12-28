import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  notificationCtor: vi.fn(),
  notificationShow: vi.fn(),
  nativeTheme: { themeSource: 'system' as string },
  setDesktopNotification: vi.fn(),
  setCommitAttribution: vi.fn(),
  setStopSessionsOnQuit: vi.fn(),
  setAppIsDark: vi.fn(),
  setConversations: vi.fn(),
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
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  Notification: class {
    static isSupported = () => true;
    on = vi.fn();
    show = m.notificationShow;
    constructor(opts: unknown) {
      m.notificationCtor(opts);
    }
  },
  nativeTheme: m.nativeTheme,
}));
vi.mock('@main/services/session', () => ({
  commandPriorityService: { set: m.setCommandPriority },
  sessionRollover: { check: () => {} },
  taskSessionService: {
    setCommitAttribution: m.setCommitAttribution,
    setStopOnQuit: m.setStopSessionsOnQuit,
    setAppIsDark: m.setAppIsDark,
    setConversations: m.setConversations,
    setOrchestratorPrompt: m.setOrchestratorPrompt,
  },
}));
vi.mock('@main/services/claude', () => ({
  hookServer: { setDesktopNotification: m.setDesktopNotification },
  setClaudeEnvVars: m.setClaudeEnvVars,
  setSyncShellEnv: m.setSyncShellEnv,
  setDefaultEffort: m.setDefaultEffort,
}));
vi.mock('@main/services/health', () => ({
  systemHealthService: { configure: m.healthConfigure },
}));

import { ipcMain } from 'electron';
import { registerSettingsIpc } from '../settingsIpc';

// Captured once at registration: beforeEach's clearAllMocks would wipe the mock calls.
let onCalls: Parameters<typeof ipcMain.on>[] = [];

function push(patch: unknown): void {
  const call = onCalls.find(([ch]) => ch === 'settings:push');
  if (!call) throw new Error('settings:push not registered');
  call[1]({} as Electron.IpcMainEvent, patch);
}

// Lets an async applier (the control port) settle before asserting no call.
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 10));

const services = () => [
  m.setDesktopNotification,
  m.setCommitAttribution,
  m.setStopSessionsOnQuit,
  m.setAppIsDark,
  m.setConversations,
  m.reopenConversations,
  m.setClaudeEnvVars,
  m.setSyncShellEnv,
  m.setDefaultEffort,
  m.setOrchestratorAccess,
  m.setOrchestratorEnabled,
  m.setOrchestratorPrompt,
  m.healthConfigure,
  m.setCommandPriority,
  m.setLinkSettings,
];

beforeAll(() => {
  // The ports main.ts passes: the control API and the link opener.
  registerSettingsIpc({
    control: {
      setOrchestratorAccess: async (enabled) => m.setOrchestratorAccess(enabled),
      setOrchestratorEnabled: async (enabled) => m.setOrchestratorEnabled(enabled),
    },
    links: { setSettings: m.setLinkSettings },
    conversations: { reopenAll: m.reopenConversations },
  });
  onCalls = [...vi.mocked(ipcMain.on).mock.calls];
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  m.nativeTheme.themeSource = 'system';
});

const health = { alerts: true, indicator: false, thresholdGb: 8 };
const links = { schemes: ['foo'], alwaysOpenSchemes: ['foo'], alwaysOpenFileTypes: ['pdf'] };

/** Each key: a well-formed patch, the call its service gets, and a malformed value. */
const KEYS = [
  ['desktopNotification', true, () => m.setDesktopNotification, [{ enabled: true }], 'yes'],
  ['commitAttribution', 'Made by me', () => m.setCommitAttribution, ['Made by me'], 42],
  ['claudeEnvVars', { FOO: 'bar' }, () => m.setClaudeEnvVars, [{ FOO: 'bar' }], { FOO: 1 }],
  ['syncShellEnv', true, () => m.setSyncShellEnv, [true], 'true'],
  ['defaultEffort', 'high', () => m.setDefaultEffort, ['high'], 'extreme'],
  ['stopSessionsOnQuit', false, () => m.setStopSessionsOnQuit, [false], 'true'],
  ['showConversation', true, () => m.setConversations, [true], 'yes'],
  ['isDark', true, () => m.setAppIsDark, [true], 1],
  ['orchestratorAccess', true, () => m.setOrchestratorAccess, [true], 'on'],
  ['orchestratorEnabled', false, () => m.setOrchestratorEnabled, [false], 'off'],
  ['orchestratorPrompt', 'Be brief', () => m.setOrchestratorPrompt, ['Be brief'], 7],
  ['systemHealth', health, () => m.healthConfigure, [health], { ...health, thresholdGb: 1000 }],
  ['commandPriority', 'normal', () => m.setCommandPriority, ['normal'], 'background'],
  ['links', links, () => m.setLinkSettings, [links], ['foo']],
] as const;

describe('settings:push', () => {
  it.each(KEYS)('%s reaches its service', async (key, value, service, args) => {
    push({ [key]: value });
    await vi.waitFor(() => expect(service()).toHaveBeenCalledExactlyOnceWith(...args));
  });

  it.each(KEYS)('a malformed %s reaches no service', async (key, _value, _service, _args, bad) => {
    push({ [key]: bad });
    await settle();
    for (const service of services()) expect(service).not.toHaveBeenCalled();
  });

  it('a malformed key drops only itself, not the well-formed key beside it', async () => {
    push({ syncShellEnv: true, isDark: 'yes', nope: 1 });
    await settle();
    expect(m.setSyncShellEnv).toHaveBeenCalledExactlyOnceWith(true);
    expect(m.setAppIsDark).not.toHaveBeenCalled();
  });

  it('conversations shown again are attached again, not ones turned off', () => {
    push({ showConversation: false });
    expect(m.reopenConversations).not.toHaveBeenCalled();
    push({ showConversation: true });
    expect(m.reopenConversations).toHaveBeenCalledOnce();
  });

  it('links reach the opener as sent, for its own sanitiser to judge each entry', () => {
    const raw = { schemes: ['javascript', 'foo', 7], alwaysOpenSchemes: 'slack', extra: true };
    push({ links: raw });
    expect(m.setLinkSettings).toHaveBeenCalledExactlyOnceWith(raw);
  });

  it('malformed links drop only themselves', async () => {
    push({ links: 'nope', syncShellEnv: true });
    await settle();
    expect(m.setLinkSettings).not.toHaveBeenCalled();
    expect(m.setSyncShellEnv).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('a one-key patch reaches only its own service', async () => {
    push({ syncShellEnv: true });
    await settle();
    expect(m.setSyncShellEnv).toHaveBeenCalledOnce();
    for (const service of services().filter((s) => s !== m.setSyncShellEnv)) {
      expect(service).not.toHaveBeenCalled();
    }
    expect(m.nativeTheme.themeSource).toBe('system');
    expect(m.notificationShow).not.toHaveBeenCalled();
  });

  it('one service throwing does not stop the next key', async () => {
    m.setSyncShellEnv.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    push({ syncShellEnv: true, isDark: true });
    await vi.waitFor(() => expect(m.setAppIsDark).toHaveBeenCalledWith(true));
    expect(console.error).toHaveBeenCalledWith(
      '[fault] [settingsIpc.push] syncShellEnv was not applied',
      expect.any(Error),
    );
  });

  it("commitAttribution null (Dash's default) reaches the service as undefined", () => {
    push({ commitAttribution: null });
    expect(m.setCommitAttribution).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('defaultEffort null crosses as is: Auto, Claude Code decides', () => {
    push({ defaultEffort: null });
    expect(m.setDefaultEffort).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("orchestratorPrompt null (Dash's own role) and '' (none) cross as they are", () => {
    push({ orchestratorPrompt: null });
    push({ orchestratorPrompt: '' });
    expect(m.setOrchestratorPrompt.mock.calls).toEqual([[null], ['']]);
  });

  it('orchestratorPrompt takes 32,000 characters and drops a longer one', () => {
    push({ orchestratorPrompt: 'x'.repeat(32_001) });
    push({ orchestratorPrompt: 'x'.repeat(32_000) });
    expect(m.setOrchestratorPrompt.mock.calls).toEqual([['x'.repeat(32_000)]]);
  });

  it('themeSource sets nativeTheme, and a malformed one leaves it', () => {
    push({ themeSource: 'blue' });
    expect(m.nativeTheme.themeSource).toBe('system');
    push({ themeSource: 'dark' });
    expect(m.nativeTheme.themeSource).toBe('dark');
  });

  it('enabling desktop notifications shows a test one, so macOS asks for permission', () => {
    push({ desktopNotification: false });
    expect(m.notificationShow).not.toHaveBeenCalled();
    push({ desktopNotification: true });
    expect(m.notificationCtor).toHaveBeenCalledWith({
      title: 'Dash',
      body: 'Notifications enabled!',
    });
    expect(m.notificationShow).toHaveBeenCalledOnce();
  });

  it('a failed test notification is its own failure, not the setting failing', () => {
    m.notificationShow.mockImplementationOnce(() => {
      throw new Error('denied');
    });
    push({ desktopNotification: true });
    expect(m.setDesktopNotification).toHaveBeenCalledWith({ enabled: true });
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      '[fault] [appWindow.notify] no desktop notification',
      expect.any(Error),
    );
  });
});
