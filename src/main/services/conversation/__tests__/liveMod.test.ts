import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const h = vi.hoisted(() => ({ userData: '', patch: 333 }));
vi.mock('electron', () => ({ app: { getPath: () => h.userData } }));
vi.mock('@main/services/claude', async (original) => ({
  ...(await original<object>()),
  isClaudeVersionAtLeast: (_major: number, _minor: number, patch: number) => h.patch >= patch,
}));

import { ClaudeHome, DEFAULT_HOME } from '@main/services/claude';
import { liveModEnv, prepareLiveMod } from '../liveMod';
import { isLiveModToken } from '../liveModToken';

/* What a session's settings get so it loads the mod, and where they get nothing. */

const SHIPPED = path.resolve(__dirname, '../../../../../claude-mod');
const DIRS = 'CLAUDE_CODE_PLUGIN_DIRS';
const original = { config: process.env.CLAUDE_CONFIG_DIR, dirs: process.env[DIRS] };
const restore = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};
const mod = () => path.join(h.userData, 'claude-mod');
const settings = (file: string, value: unknown) =>
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR!, file), JSON.stringify(value));

beforeEach(() => {
  h.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-live-mod-'));
  h.patch = 333;
  process.env.CLAUDE_CONFIG_DIR = path.join(h.userData, 'config');
  fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR);
  delete process.env[DIRS];
});
afterEach(() => {
  restore('CLAUDE_CONFIG_DIR', original.config);
  restore(DIRS, original.dirs);
  fs.rmSync(h.userData, { recursive: true, force: true });
});

describe('a session that can load the mod', () => {
  it('gets a folder with all of it, and a token of its own', async () => {
    await prepareLiveMod(DEFAULT_HOME, SHIPPED);
    const env = liveModEnv(DEFAULT_HOME, 't1', {});
    expect(env[DIRS]).toBe(mod());
    const manifest = JSON.parse(fs.readFileSync(path.join(mod(), 'hooks/hooks.json'), 'utf8'));
    expect(fs.existsSync(path.join(mod(), 'hooks', manifest.modules[0]))).toBe(true);
    expect(fs.existsSync(path.join(mod(), '.claude-plugin/plugin.json'))).toBe(true);
    expect(isLiveModToken('t1', env.DASH_LIVE_TOKEN!)).toBe(true);
    expect(isLiveModToken('t2', env.DASH_LIVE_TOKEN!)).toBe(false);
  });

  it('keeps a file that is the same, as a session that runs loads one that changed', async () => {
    await prepareLiveMod(DEFAULT_HOME, SHIPPED);
    const file = path.join(mod(), 'hooks/register.mjs');
    const before = new Date('2020-01-01');
    fs.utimesSync(file, before, before);
    await prepareLiveMod(DEFAULT_HOME, SHIPPED);
    expect(fs.statSync(file).mtime).toEqual(before);
    fs.writeFileSync(file, 'an older one');
    await prepareLiveMod(DEFAULT_HOME, SHIPPED);
    expect(fs.readFileSync(file, 'utf8')).toBe(
      fs.readFileSync(path.join(SHIPPED, 'hooks/register.mjs'), 'utf8'),
    );
  });

  it('still loads the folders the person loads', async () => {
    settings('settings.json', { env: { [DIRS]: '/theirs' } });
    await prepareLiveMod(DEFAULT_HOME, SHIPPED);
    expect(liveModEnv(DEFAULT_HOME, 't1', {})[DIRS]).toBe([mod(), '/theirs'].join(path.delimiter));
    expect(liveModEnv(DEFAULT_HOME, 't1', { [DIRS]: '/dash' })[DIRS]).toBe(
      [mod(), '/dash'].join(path.delimiter),
    );
  });
});

describe('a session that can not', () => {
  const given = async () => {
    await prepareLiveMod(DEFAULT_HOME, SHIPPED);
    return liveModEnv(DEFAULT_HOME, 't1', {});
  };

  it.each([
    ['plugin folders', { disableSideloadFlags: true }],
    [
      "people's own mods",
      {
        pluginConfigs: {
          'cc-plugin-sec-default@builtin': { options: { allowManagedModsOnly: true } },
        },
      },
    ],
  ])('starts without it where the organization refuses %s', async (_, policy) => {
    settings('remote-settings.json', policy);
    expect(await given()).toEqual({});
  });

  it.each([
    [
      'can not be parsed',
      () => fs.writeFileSync(path.join(DEFAULT_HOME.configDir(), 'remote-settings.json'), '{'),
    ],
    ['is in a folder that is away', () => fs.rmSync(DEFAULT_HOME.configDir(), { recursive: true })],
  ])('starts without it where a policy %s, even one that had it before', async (_, breaks) => {
    expect(await given()).not.toEqual({});
    breaks();
    expect(await given()).toEqual({});
  });

  it('starts without it on a Claude Code that lacks an event it hooks, and where it is not in the app', async () => {
    h.patch = 332;
    expect(await given()).toEqual({});
    h.patch = 333;
    await prepareLiveMod(DEFAULT_HOME, path.join(h.userData, 'nowhere'));
    expect(liveModEnv(DEFAULT_HOME, 't1', {})).toEqual({});
  });
});

it('goes by the policy and the folders of its own account alone', async () => {
  const work = new ClaudeHome('work', path.join(h.userData, 'work'));
  fs.mkdirSync(work.configDir());
  fs.writeFileSync(work.userSettingsFile(), JSON.stringify({ env: { [DIRS]: '/work' } }));
  settings('remote-settings.json', { disableSideloadFlags: true });
  const both = async () => {
    await Promise.all([DEFAULT_HOME, work].map((home) => prepareLiveMod(home, SHIPPED)));
    return [DEFAULT_HOME, work].map((home) => liveModEnv(home, 't1', {})[DIRS]);
  };
  expect(await both()).toEqual([undefined, [mod(), '/work'].join(path.delimiter)]);
  fs.renameSync(
    path.join(DEFAULT_HOME.configDir(), 'remote-settings.json'),
    path.join(work.configDir(), 'remote-settings.json'),
  );
  expect(await both()).toEqual([mod(), undefined]);
});
