import * as fs from 'fs';
import * as path from 'path';
import { IpcError } from '@main/utils/errors';
import { claudeUserSettingsFile } from './claudePaths';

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
 * project: the project's `.claude/settings.json`, else the user's settings.
 * Null when neither names one, so Claude Code's built-in default applies.
 * `settings.local.json` isn't read: Dash writes its own attribution there for
 * every session (hookSettings.ts), so it holds Dash's choice, not Claude Code's.
 */
export async function readCommitAttribution(projectPath?: string): Promise<string | null> {
  const files = [
    ...(projectPath ? [path.join(projectPath, '.claude', 'settings.json')] : []),
    claudeUserSettingsFile(),
  ];
  for (const file of files) {
    const commit = commitOf(await readSettings(file));
    if (commit !== undefined) return commit;
  }
  return null;
}
