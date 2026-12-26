import * as fs from 'fs';
import * as path from 'path';
import { IpcError } from '@main/utils/errors';
import type { ClaudeHome } from './claudePaths';

async function readSettings(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await fs.promises.readFile(file, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new IpcError(`Can't read ${file}: ${(error as Error).message}`, 'VALIDATION');
  }
}

function commitOf(settings: unknown): string | undefined {
  const attribution = (settings as { attribution?: { commit?: unknown } } | undefined)?.attribution;
  return typeof attribution?.commit === 'string' ? attribution.commit : undefined;
}

/**
 * Claude Code's own commit trailer (its `attribution.commit` setting) for a
 * project: the project's `.claude/settings.json`, else `home`'s user settings.
 * Null when neither names one, so Claude Code's built-in default applies.
 * `settings.local.json` isn't read: it can still hold the attribution an
 * earlier Dash wrote there for its own sessions, not Claude Code's.
 */
export async function readCommitAttribution(
  home: ClaudeHome,
  projectPath?: string,
): Promise<string | null> {
  const files = [
    ...(projectPath ? [path.join(projectPath, '.claude', 'settings.json')] : []),
    home.userSettingsFile(),
  ];
  for (const file of files) {
    const commit = commitOf(await readSettings(file));
    if (commit !== undefined) return commit;
  }
  return null;
}

const DASH_DEFAULT_ATTRIBUTION =
  '\n\nCo-Authored-By: Claude <noreply@anthropic.com> via Dash <dash@syv.ai>';

// undefined = "default" (Dash's attribution), '' = "none", any other string = custom text.
let commitAttributionSetting: string | undefined = undefined;

/** Set Dash's commit-attribution setting, for the next settings write. */
export function setCommitAttributionValue(value: string | undefined): void {
  commitAttributionSetting = value;
}

/** The `attribution` a Dash session's settings carry. */
export function sessionAttribution(): { commit: string } {
  return { commit: commitAttributionSetting ?? DASH_DEFAULT_ATTRIBUTION };
}
