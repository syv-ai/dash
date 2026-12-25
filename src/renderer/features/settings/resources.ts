/**
 * What the Settings pages read from main, fetched when a page that shows it
 * mounts. The CLI is runtime's (`claudeCli`), read again each time Settings opens.
 */
import { caught } from '@shared/caught';
import { createResource, ipc, onSelect, request, type Unsubscribe } from '@renderer/platform';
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
  fetch: (projectPath) => request('claude:getAttribution', projectPath || undefined),
  staleMs: 0,
});

interface TelemetryStatus {
  enabled: boolean;
  /** `TELEMETRY_ENABLED` turned it off: the switch can't turn it on. */
  envDisabled: boolean;
  /** A dev run on the installed app's data: off, and the switch held. */
  realData: boolean;
}

/** Whether anonymous usage data is sent. One key. */
export const telemetryStatus = createResource<'telemetry', TelemetryStatus>({
  name: 'telemetryStatus',
  key: () => 'telemetry',
  fetch: () => request('telemetry:getStatus'),
  staleMs: 0,
});

/**
 * Turn telemetry on or off: shown at once, then told to main, then main's
 * status read back. That settles a click made before the first read (the
 * environment flag) and a write main refused.
 */
export function setTelemetryEnabled(enabled: boolean): void {
  const current = telemetryStatus.get('telemetry').data;
  telemetryStatus.set('telemetry', {
    ...(current ?? { envDisabled: false, realData: false }),
    enabled,
  });
  void ipc()
    .invoke('telemetry:setEnabled', enabled)
    .catch((err: unknown) => caught('settings.telemetry', err, 'the choice was not saved'))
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
