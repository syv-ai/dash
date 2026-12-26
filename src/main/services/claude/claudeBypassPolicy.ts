import type { BypassAvailability } from '@shared/types';
import type { ClaudeHome } from './claudePaths';
import { readSettingsSources, record, type SettingsSource } from './claudeSettingsSources';

/**
 * Whether Claude Code would let a task's session run in bypassPermissions,
 * read from the settings files that decide it (code.claude.com/docs:
 * permission-modes "Skip all checks with bypassPermissions mode",
 * managed-settings, settings-reference; fetched 2026-11-27 for 2.1.332):
 *
 * - `permissions.disableBypassPermissionsMode: "disable"` is a lock: the
 *   strictest value from any file applies (managed, user, project, local).
 *   Verified live: a session started with `--dangerously-skip-permissions`
 *   under it falls back without a word and reports its fallback mode.
 * - `claude --bg` refuses bypass unless `skipDangerousModePermissionPrompt`
 *   is true in user or managed settings (the accepted warning).
 *
 * Server-managed settings aren't read (claudeSettingsSources); a lock from there still shows,
 * as the mode the session reports in its hooks (ActivityInfo.permissionMode).
 */

function disablesBypass(settings: unknown): boolean {
  return record(record(settings)?.permissions)?.disableBypassPermissionsMode === 'disable';
}

function acceptsBypass(settings: unknown): boolean {
  return record(settings)?.skipDangerousModePermissionPrompt === true;
}

/** The decision, from every source found (pure). */
export function bypassAvailability(sources: readonly SettingsSource[]): BypassAvailability {
  const lock = sources.filter((s) => disablesBypass(s.settings));
  if (lock.length > 0) {
    return {
      available: false,
      reason: 'disabled',
      managed: lock.some((s) => s.scope === 'managed'),
    };
  }
  const accepted = sources.some((s) => s.scope !== 'project' && acceptsBypass(s.settings));
  return accepted ? { available: true } : { available: false, reason: 'not-accepted' };
}

/** Read every source for a session in `cwd` and decide. */
export async function readBypassAvailability(
  home: ClaudeHome,
  cwd: string,
): Promise<BypassAvailability> {
  return bypassAvailability(await readSettingsSources(home, cwd));
}
