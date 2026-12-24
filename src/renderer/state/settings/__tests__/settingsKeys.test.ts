import { describe, it, expect } from 'vitest';
import { NO_LINK_SETTINGS, type LinkSettings } from '@shared/links';
import { SETTINGS_REGISTRY, type SettingsState } from '../settingsKeys';

describe('settings registry', () => {
  it("opens a terminal's file links in Dash's editor by default", () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'openFilesIn')!;
    expect(e.codec.decode(null)).toBe('dash');
    expect(e.codec.decode('ide')).toBe('ide');
    expect(e.codec.decode('vim')).toBe('dash');
  });

  it('maps theme to the legacy key with a System default', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'theme')!;
    expect(e.key).toBe('theme');
    expect(e.codec.decode(null)).toBe('system');
    expect(e.codec.decode('dark')).toBe('dark');
    expect(e.codec.decode('sepia')).toBe('system');
    expect(e.codec.encode('light')).toBe('light');
  });

  it('maps showTaskTokens to a true-by-default boolean', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'showTaskTokens')!;
    expect(e.key).toBe('showTaskTokens');
    expect(e.codec.decode(null)).toBe(true);
    expect(e.codec.encode(false)).toBe('false');
  });

  it('maps showTaskCost to a true-by-default boolean', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'showTaskCost')!;
    expect(e.key).toBe('showTaskCost');
    expect(e.codec.decode(null)).toBe(true);
    expect(e.codec.encode(false)).toBe('false');
  });

  it("keeps the sidebar tabs' choices, dropping what isn't one", () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'taskSidebarTabs')!;
    expect(e.codec.decode(null)).toEqual({});
    expect(e.codec.decode('{"prs":"hide","files":"hide","agent":"no"}')).toEqual({ prs: 'hide' });
  });

  it('keys are unique', () => {
    const keys = SETTINGS_REGISTRY.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  // Compile-time guard: every registry field is a SettingsState key.
  it('field type lines up with SettingsState', () => {
    const fields: (keyof SettingsState)[] = SETTINGS_REGISTRY.map((r) => r.field);
    expect(fields.length).toBe(SETTINGS_REGISTRY.length);
  });

  it('registers the phase-1b booleans with correct defaults', () => {
    const byField = Object.fromEntries(SETTINGS_REGISTRY.map((r) => [r.field, r]));
    expect(byField.showRateLimits!.codec.decode(null)).toBe(true); // boolDefaultTrue
    expect(byField.showUsageInline!.codec.decode('false')).toBe(false);
    expect(byField.showPace!.codec.decode(null)).toBe(false); // opt-in
    // A renamed field, its stored key kept.
    expect(byField.showPace!.key).toBe('showBurnRate');
    expect(byField.desktopNotification!.codec.decode(null)).toBe(false); // boolDefaultFalse
    expect(byField.syncShellEnv!.codec.decode('true')).toBe(true);
    expect(byField.showProjectTokens!.codec.decode(null)).toBe(true); // boolDefaultTrue
  });

  it('registers the phase-1c string settings', () => {
    const byField = Object.fromEntries(SETTINGS_REGISTRY.map((r) => [r.field, r]));
    expect(byField.effortLevel!.key).toBe('claudeEffortLevel'); // legacy key
    expect(byField.effortLevel!.codec.decode(null)).toBe('auto');
    expect(byField.terminalTheme!.codec.decode(null)).toBe('default');
    expect(byField.terminalTheme!.codec.decode('legacy')).toBe('default'); // removed palette
    expect(byField.terminalTheme!.codec.decode('nord')).toBe('nord');
    expect(byField.notificationSound!.codec.decode(null)).toBe('off');
    expect(byField.notificationSound!.codec.decode('chime')).toBe('chime');
    // A sound Dash no longer ships plays nothing rather than a missing file.
    expect(byField.notificationSound!.codec.decode('gone')).toBe('off');
  });

  it('registers the phase-1d json settings', () => {
    const byField = Object.fromEntries(SETTINGS_REGISTRY.map((r) => [r.field, r]));
    expect(byField.rotationOrder!.codec.decode(null)).toEqual([]);
    expect(byField.customClaudeEnvVars!.codec.decode(null)).toEqual({});
    expect(byField.usageThresholds!.codec.decode(null)).toMatchObject({ contextPercentage: 80 });
    expect(byField.customIDE!.codec.decode(null)).toEqual({ path: '', args: [] });
    // validator rejects wrong shape
    expect(byField.customIDE!.codec.decode('{"path":123}')).toEqual({ path: '', args: [] });
  });

  it('registers the phase-1e set settings', () => {
    const byField = Object.fromEntries(SETTINGS_REGISTRY.map((r) => [r.field, r]));
    expect([...(byField.rotationExclusions!.codec.decode(null) as Set<string>)]).toEqual([]);
    expect([...(byField.unseenTaskIds!.codec.decode('["t1","t2"]') as Set<string>)]).toEqual([
      't1',
      't2',
    ]);
  });

  it('registers the phase-1f special settings', () => {
    const byField = Object.fromEntries(SETTINGS_REGISTRY.map((r) => [r.field, r]));
    expect(byField.commitAttribution!.codec.decode(null)).toBeUndefined();
    expect(byField.commitAttribution!.codec.decode('')).toBe('');
  });

  it('registers preferredIDE with an auto default', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'preferredIDE')!;
    expect(e.key).toBe('preferredIDE');
    expect(e.codec.decode(null)).toBe('auto');
    expect(e.codec.decode('vscode')).toBe('vscode');
  });

  it('registers commandPriority, low unless set, and for a level it does not have', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'commandPriority')!;
    expect(e.codec.decode(null)).toBe('low');
    expect(e.codec.decode('normal')).toBe('normal');
    expect(e.codec.decode('background')).toBe('low');
  });

  it('registers keybindings as the overrides, none by default', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'keybindings')!;
    expect(e.key).toBe('keybindings');
    expect(e.codec.decode(null)).toEqual({});
  });

  it('registers the phase-1i panel-collapse settings', () => {
    const byField = Object.fromEntries(SETTINGS_REGISTRY.map((r) => [r.field, r]));
    expect(byField.sidebarCollapsed!.codec.decode(null)).toBe(false);
    expect(byField.taskSidebarCollapsed!.codec.decode('true')).toBe(true);
    // Renamed in code; the stored key stays, so the collapse carries over.
    expect(byField.taskSidebarCollapsed!.key).toBe('changesPanelCollapsed');
    expect(byField.shellDrawerCollapsed!.codec.decode(null)).toBe(false);
    expect(byField.portsDrawerCollapsed!.codec.decode(null)).toBe(true); // boolDefaultTrue
  });

  it('registers the phase-1j update settings (default true)', () => {
    const byField = Object.fromEntries(SETTINGS_REGISTRY.map((r) => [r.field, r]));
    expect(byField.autoUpdateEnabled!.codec.decode(null)).toBe(true);
    expect(byField.autoUpdateEnabled!.codec.decode('false')).toBe(false);
    expect(byField.updateNotificationsEnabled!.codec.decode(null)).toBe(true);
  });

  it('registers lastSeenReleaseNotesVersion, undefined when absent', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'lastSeenReleaseNotesVersion')!;
    expect(e.key).toBe('lastSeenReleaseNotesVersion');
    expect(e.codec.decode(null)).toBeUndefined();
    expect(e.codec.decode('0.13.0')).toBe('0.13.0');
    expect(e.codec.encode('0.13.0')).toBe('0.13.0');
  });

  it('registers sleepingTasksOpen under its old key, closed until opened', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'sleepingTasksOpen')!;
    expect(e.key).toBe('inactiveSessionsOpen');
    expect(e.codec.decode(null)).toBe(false);
    expect(e.codec.decode(e.codec.encode(true))).toBe(true);
  });

  it('registers sidebarView, the project tree unless the task list was chosen', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'sidebarView')!;
    expect(e.codec.decode(null)).toBe('projects');
    expect(e.codec.decode('tasks')).toBe('tasks');
    expect(e.codec.decode('garbage')).toBe('projects');
  });

  describe('links', () => {
    const e = SETTINGS_REGISTRY.find((r) => r.field === 'links')!;

    it('has no schemes or remembered links until the person adds some', () => {
      expect(e.key).toBe('links');
      expect(e.codec.decode(null)).toEqual(NO_LINK_SETTINGS);
      expect(e.codec.decode('{bad')).toEqual(NO_LINK_SETTINGS);
    });

    it('round-trips what Dash saves', () => {
      const links: LinkSettings = {
        schemes: ['acme'],
        alwaysOpenSchemes: ['acme', 'slack'],
        alwaysOpenFileTypes: ['pdf'],
      };
      expect(e.codec.decode(e.codec.encode(links))).toEqual(links);
    });

    it('sanitises a hand-edited value', () => {
      const edited = JSON.stringify({
        schemes: ['javascript', 'ms-settings', 'Acme:', 'acme', 42, 'slack'],
        alwaysOpenSchemes: ['acme', 'ssh', 'nope', 'slack', 'slack'],
        alwaysOpenFileTypes: ['exe', '.PDF', 'pdf', 'sh', null, 'a b'],
        extra: true,
      });
      expect(e.codec.decode(edited)).toEqual({
        schemes: ['acme'],
        alwaysOpenSchemes: ['acme', 'slack'],
        alwaysOpenFileTypes: ['pdf'],
      });
    });
  });
});
