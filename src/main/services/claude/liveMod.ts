import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { caught, caughtAs } from '@shared/caught';
import { isClaudeVersionAtLeast } from './claudeCli';
import { claudeUserSettingsFile } from './claudePaths';
import { readOrganizationPolicies, record } from './claudeSettingsSources';
import { getHookPortFilePath } from './HookServer';
import { liveModToken } from './liveModToken';

/**
 * The mod Dash loads into a session it shows as a conversation (`claude-mod/`),
 * which posts the reply Claude is writing and the subagents that run to the
 * hook server. Without it a conversation shows each message once it is
 * recorded, so where it can't load nothing is said.
 */

const FILES = ['.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.mjs'];
/** From this file's place in `dist/main`, in a checkout and in the packaged app alike. */
const SHIPPED = path.join(__dirname, '..', '..', '..', '..', '..', 'claude-mod');
const DIRS_VARIABLE = 'CLAUDE_CODE_PLUGIN_DIRS';

/** The mod's folder and the folders the person loads themselves; null while the mod can't load. */
let loadable: { mod: string; others: string | undefined } | null = null;

/**
 * Copy the mod out of the app: Claude Code can't read inside an asar archive,
 * and it writes type files into a mod's folder. A session that runs loads a
 * file that changed by itself, so one with the same text is left alone.
 */
async function install(shipped: string, to: string): Promise<void> {
  for (const file of FILES) {
    const text = await fs.promises.readFile(path.join(shipped, file), 'utf8');
    const target = path.join(to, file);
    const held = await fs.promises.readFile(target, 'utf8').catch(caughtAs('liveMod.held', null));
    if (held === text) continue;
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, text);
  }
}

/**
 * Whether an organization keeps such mods out. With `disableSideloadFlags`
 * Claude Code exits as it starts when it is given a plugin folder (seen on
 * 2.1.358), and with `allowManagedModsOnly` it says in the session that it
 * refused one.
 */
function barsMods(policy: unknown): boolean {
  const settings = record(policy);
  const guard = record(record(settings?.pluginConfigs)?.['cc-plugin-sec-default@builtin']);
  return (
    settings?.disableSideloadFlags === true || record(guard?.options)?.allowManagedModsOnly === true
  );
}

/** The folders the person's own settings load: a task's settings file outranks theirs. */
async function ownPluginDirs(): Promise<string | undefined> {
  try {
    const settings = JSON.parse(await fs.promises.readFile(claudeUserSettingsFile(), 'utf8'));
    const dirs = record(record(settings)?.env)?.[DIRS_VARIABLE];
    if (typeof dirs === 'string') return dirs;
  } catch (err) {
    caught('liveMod.ownPluginDirs', err);
  }
  return process.env[DIRS_VARIABLE];
}

/** Put the mod in place and find out whether a session may load it, before a session's settings are written. */
export async function prepareLiveMod(shipped = SHIPPED): Promise<void> {
  try {
    // The first version with mods on for everyone.
    if (!isClaudeVersionAtLeast(2, 1, 286) || (await readOrganizationPolicies()).some(barsMods)) {
      loadable = null;
      return;
    }
    const mod = path.join(app.getPath('userData'), 'claude-mod');
    await install(shipped, mod);
    loadable = { mod, others: await ownPluginDirs() };
  } catch (err) {
    loadable = null;
    caught('liveMod.prepare', err, 'conversations show each message once it is whole');
  }
}

/** What a session's env needs to load the mod and reach Dash, over the env it has; none where it can't load. */
export function liveModEnv(
  taskId: string,
  sessionEnv: Readonly<Record<string, string>>,
): Record<string, string> {
  if (!loadable) return {};
  const others = sessionEnv[DIRS_VARIABLE] ?? loadable.others;
  return {
    [DIRS_VARIABLE]: [loadable.mod, others].filter(Boolean).join(path.delimiter),
    // Read when it posts, as the hooks do: the port is another after each launch.
    DASH_LIVE_PORT_FILE: getHookPortFilePath(),
    DASH_LIVE_TASK: taskId,
    DASH_LIVE_TOKEN: liveModToken(taskId),
  };
}
