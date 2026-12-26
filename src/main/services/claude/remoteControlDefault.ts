import * as fs from 'fs';
import { caught } from '@shared/caught';
import type { ClaudeHome } from './claudePaths';
import { readSettingsSources, record, type SettingsSource } from './claudeSettingsSources';

const settingOf = (settings: unknown): boolean | undefined => {
  const value = record(settings)?.remoteControlAtStartup;
  return typeof value === 'boolean' ? value : undefined;
};

/**
 * Whether Claude Code turns Remote Control on for every session by default
 * (code.claude.com/docs, remote-control "Enable Remote Control for all
 * sessions", fetched 2026-12-24 for 2.1.357): a project's `false` turns it off,
 * over a managed `true` too, and its `true` counts for nothing; else the
 * managed value applies, then the person's own. `legacy` is `~/.claude.json`,
 * where older versions kept it.
 */
export function remoteControlDefault(
  sources: readonly SettingsSource[],
  legacy?: unknown,
): boolean {
  const from = (scope: SettingsSource['scope']) =>
    sources.filter((s) => s.scope === scope).map((s) => settingOf(s.settings));
  if (from('project').includes(false)) return false;
  const known = [...from('managed'), ...from('user'), settingOf(legacy)];
  return known.find((v) => v !== undefined) ?? false;
}

/** The default for a session of `home` in `cwd`. An organization's own default, which no file holds, isn't seen. */
export async function readRemoteControlDefault(home: ClaudeHome, cwd: string): Promise<boolean> {
  const legacy = await fs.promises
    .readFile(home.stateFile(), 'utf8')
    .then((raw) => JSON.parse(raw) as unknown)
    .catch((err: unknown) => caught('remoteControlDefault.read', err));
  return remoteControlDefault(await readSettingsSources(home, cwd), legacy);
}
