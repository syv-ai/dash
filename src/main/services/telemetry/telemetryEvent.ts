/** One analytics event, shape only (docs/telemetry.md). */
export interface TelemetryEvent {
  event: string;
  properties: Record<string, string | number | boolean>;
}

/** A launch on another version than the last one (the update took). */
export function installedUpdate(
  lastVersion: string | undefined,
  currentVersion: string,
): TelemetryEvent | null {
  if (!lastVersion || lastVersion === currentVersion) return null;
  return {
    event: 'app_update_installed',
    properties: { from_version: lastVersion, to_version: currentVersion },
  };
}
