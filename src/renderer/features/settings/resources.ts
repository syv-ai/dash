/**
 * What the Settings pages read from main. Each is fetched when a page that
 * shows it mounts; one that may have changed since (Claude Code's settings
 * files) is read again then, showing the last value meanwhile. The CLI is
 * runtime's (`claudeCli`), read again each time Settings opens.
 */
import { createResource, ipc, onSelect, unwrap, type Unsubscribe } from '@renderer/platform';
import { readClaudeCli } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';

/**
 * Claude Code's own commit trailer for a project (its `attribution` setting),
 * keyed by the project's path, `''` for none (the user's settings only).
 * Null when Claude Code names none.
 */
export const claudeAttribution = createResource<string, string | null>({
  name: 'claudeAttribution',
  key: (projectPath) => projectPath,
  fetch: async (projectPath) =>
    unwrap(await ipc().getClaudeAttribution(projectPath || undefined)) ?? null,
  staleMs: 0,
});

/** Dash's version. One key; it never changes while Dash runs. */
export const dashVersion = createResource<'app', string>({
  name: 'dashVersion',
  key: () => 'app',
  fetch: () => ipc().getAppVersion(),
});

export interface TelemetryStatus {
  enabled: boolean;
  /** `TELEMETRY_ENABLED` turned it off: the switch can't turn it on. */
  envDisabled: boolean;
}

/** Whether anonymous usage data is sent. One key. */
export const telemetryStatus = createResource<'telemetry', TelemetryStatus>({
  name: 'telemetryStatus',
  key: () => 'telemetry',
  fetch: async () => unwrap(await ipc().telemetryGetStatus()),
  staleMs: 0,
});

/**
 * Turn telemetry on or off: shown at once, then told to main, then main's
 * status read back. That settles a click made before the first read (the
 * environment flag) and a write main refused.
 */
export function setTelemetryEnabled(enabled: boolean): void {
  const current = telemetryStatus.get('telemetry').data;
  telemetryStatus.set('telemetry', { envDisabled: current?.envDisabled ?? false, enabled });
  void ipc()
    .telemetrySetEnabled(enabled)
    .catch((err: unknown) => console.warn('[telemetry] could not save the choice', err))
    .finally(() => telemetryStatus.invalidate('telemetry'));
}

/** Read the CLI probe again each time Settings opens: the shell keeps it subscribed, so a mount alone would show the boot probe. */
export function readCliWhenSettingsOpen(): Unsubscribe {
  return onSelect(
    useUi,
    (s) => s.showSettings,
    (open) => {
      if (open) void readClaudeCli();
    },
  );
}
