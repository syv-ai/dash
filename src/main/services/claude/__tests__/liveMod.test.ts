import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const h = vi.hoisted(() => ({ userData: '', isNewEnough: true }));
vi.mock('electron', () => ({ app: { getPath: () => h.userData } }));
vi.mock('../claudeCli', () => ({ isClaudeVersionAtLeast: () => h.isNewEnough }));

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
  h.isNewEnough = true;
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
    await prepareLiveMod(SHIPPED);
    const env = liveModEnv('t1', {});
    expect(env[DIRS]).toBe(mod());
    const manifest = JSON.parse(fs.readFileSync(path.join(mod(), 'hooks/hooks.json'), 'utf8'));
    expect(fs.existsSync(path.join(mod(), 'hooks', manifest.modules[0]))).toBe(true);
    expect(fs.existsSync(path.join(mod(), '.claude-plugin/plugin.json'))).toBe(true);
    expect(isLiveModToken('t1', env.DASH_LIVE_TOKEN!)).toBe(true);
    expect(isLiveModToken('t2', env.DASH_LIVE_TOKEN!)).toBe(false);
  });

  it('keeps a file that is the same, as a session that runs loads one that changed', async () => {
    await prepareLiveMod(SHIPPED);
    const file = path.join(mod(), 'hooks/register.mjs');
    const before = new Date('2020-01-01');
    fs.utimesSync(file, before, before);
    await prepareLiveMod(SHIPPED);
    expect(fs.statSync(file).mtime).toEqual(before);
    fs.writeFileSync(file, 'an older one');
    await prepareLiveMod(SHIPPED);
    expect(fs.readFileSync(file, 'utf8')).toBe(
      fs.readFileSync(path.join(SHIPPED, 'hooks/register.mjs'), 'utf8'),
    );
  });

  it('still loads the folders the person loads', async () => {
    settings('settings.json', { env: { [DIRS]: '/theirs' } });
    await prepareLiveMod(SHIPPED);
    expect(liveModEnv('t1', {})[DIRS]).toBe([mod(), '/theirs'].join(path.delimiter));
    expect(liveModEnv('t1', { [DIRS]: '/dash' })[DIRS]).toBe([mod(), '/dash'].join(path.delimiter));
  });
});

describe('a session that can not', () => {
  const given = async () => {
    await prepareLiveMod(SHIPPED);
    return liveModEnv('t1', {});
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

  it('starts without it on an older Claude Code, and where it is not in the app', async () => {
    h.isNewEnough = false;
    expect(await given()).toEqual({});
    h.isNewEnough = true;
    await prepareLiveMod(path.join(h.userData, 'nowhere'));
    expect(liveModEnv('t1', {})).toEqual({});
  });
});
