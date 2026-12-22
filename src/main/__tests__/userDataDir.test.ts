import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalDir, dataFolder, lockHeldMessage } from '../userDataDir';
// Transforms the graph at collection, which no test's timeout bounds.
import '@main/utils/realData';

const appData = '/Users/x/Library/Application Support';
const installed = path.join(appData, 'Dash');

const folder = ({
  flags = [],
  env = {},
  isPackaged = false,
  hasDb = true,
}: {
  flags?: string[];
  env?: NodeJS.ProcessEnv;
  isPackaged?: boolean;
  hasDb?: boolean;
}) =>
  dataFolder({
    argv: ['/electron', '.', '--dev', ...flags],
    env,
    isPackaged,
    appData,
    hasDb: () => hasDb,
    canonical: path.resolve,
  });

describe('dataFolder', () => {
  it("keeps the default (the installed app's folder) for a packaged run, flags or not", () => {
    expect(folder({ isPackaged: true, flags: ['--real-data'] })).toEqual({
      dir: null,
      realData: 'off',
    });
  });

  it('gives an unpackaged run its own Dash-dev folder', () => {
    expect(folder({})).toEqual({ dir: path.join(appData, 'Dash-dev'), realData: 'off' });
  });

  it("points --real-data at the installed app's folder, and --migrate beside it lets it migrate", () => {
    expect(folder({ flags: ['--real-data'] })).toEqual({ dir: installed, realData: 'on' });
    expect(folder({ flags: ['--real-data', '--migrate'] })).toEqual({
      dir: installed,
      realData: 'migrate',
    });
    expect(folder({ flags: ['--migrate'] })).toEqual({
      dir: path.join(appData, 'Dash-dev'),
      realData: 'off',
    });
  });

  it('refuses --real-data where the installed app has no data, before anything creates its folder', () => {
    expect(folder({ flags: ['--real-data'], hasDb: false })).toEqual({
      refusal: expect.stringContaining(installed),
    });
  });

  it('refuses --real-data beside DASH_USER_DATA_DIR, which names another folder', () => {
    expect(folder({ flags: ['--real-data'], env: { DASH_USER_DATA_DIR: '/tmp/b' } })).toEqual({
      refusal: expect.stringContaining('DASH_USER_DATA_DIR'),
    });
  });

  it("guards a DASH_USER_DATA_DIR that names the installed app's folder as --real-data would", () => {
    expect(folder({ env: { DASH_USER_DATA_DIR: installed } })).toEqual({
      dir: installed,
      realData: 'on',
    });
  });

  it('lets DASH_USER_DATA_DIR name any other folder, packaged or not', () => {
    const env = { DASH_USER_DATA_DIR: '/tmp/dash-b' };
    expect(folder({ env })).toEqual({ dir: '/tmp/dash-b', realData: 'off' });
    expect(folder({ env, isPackaged: true })).toEqual({ dir: '/tmp/dash-b', realData: 'off' });
    expect(folder({ env: { DASH_USER_DATA_DIR: 'data' } })).toEqual({
      dir: path.resolve('data'),
      realData: 'off',
    });
  });

  it('ignores an empty DASH_USER_DATA_DIR', () => {
    expect(folder({ env: { DASH_USER_DATA_DIR: '' } })).toEqual({
      dir: path.join(appData, 'Dash-dev'),
      realData: 'off',
    });
  });
});

describe("dataFolder on another spelling of the installed app's folder", () => {
  let root = '';
  let realAppData = '';
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-spelling-'));
    realAppData = path.join(root, 'appData');
    fs.mkdirSync(path.join(realAppData, 'Dash'), { recursive: true });
    fs.writeFileSync(path.join(realAppData, 'Dash', 'app.db'), '');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  /**
   * As a volume that ignores case finds a folder's database, on any host: the
   * test's own tmp volume may tell cases apart (Linux), where `dash` is not `Dash`.
   */
  const hasDbIgnoringCase = (d: string) => {
    const name = path.basename(d).toLowerCase();
    return fs
      .readdirSync(path.dirname(d))
      .some(
        (entry) =>
          entry.toLowerCase() === name &&
          fs.existsSync(path.join(path.dirname(d), entry, 'app.db')),
      );
  };

  /** As entry.ts reads the disk, with `dir` as DASH_USER_DATA_DIR. */
  const onDisk = (dir: string, platform?: 'darwin' | 'win32') =>
    dataFolder({
      argv: ['/electron', '.', '--dev'],
      env: { DASH_USER_DATA_DIR: dir },
      isPackaged: false,
      appData: realAppData,
      hasDb: platform ? hasDbIgnoringCase : (d) => fs.existsSync(path.join(d, 'app.db')),
      canonical: (d) => canonicalDir(d, platform),
    });

  it('guards a symlink to it', () => {
    const link = path.join(root, 'link');
    fs.symlinkSync(path.join(realAppData, 'Dash'), link);
    expect(onDisk(link)).toEqual({ dir: link, realData: 'on' });
  });

  it('guards another case of it where volumes ignore case (macOS, Windows)', () => {
    expect(onDisk(path.join(realAppData, 'dash'), 'darwin')).toMatchObject({ realData: 'on' });
    expect(onDisk(path.join(realAppData, 'DASH'), 'win32')).toMatchObject({ realData: 'on' });
  });

  it('keeps case on Linux, whose volumes tell cases apart', () => {
    expect(canonicalDir('/nowhere/Dash', 'linux')).toBe('/nowhere/Dash');
    expect(canonicalDir('/nowhere/Dash', 'darwin')).toBe('/nowhere/dash');
  });
});

describe('lockHeldMessage', () => {
  const dir = path.join(appData, 'Dash-dev');

  it('says nothing for a packaged run, which hands off to the first', () => {
    expect(lockHeldMessage(true, 'off', dir)).toBeNull();
  });

  it('names the folder and how to run a second dev instance beside the first', () => {
    const message = lockHeldMessage(false, 'off', dir);
    expect(message).toContain(dir);
    expect(message).toContain('DASH_USER_DATA_DIR');
    expect(message).toContain('DASH_DEV_URL');
  });

  it('asks a real-data run to quit the installed Dash', () => {
    expect(lockHeldMessage(false, 'on', installed)).toBe(
      `Dash is already running on ${installed}. Quit it, then start this run again.`,
    );
  });
});

describe('setRealData', () => {
  it('decides once per run', async () => {
    vi.resetModules();
    const flag = await import('@main/utils/realData');
    flag.setRealData('on');
    expect(() => flag.setRealData('off')).toThrow();
    expect(flag.realData()).toBe('on');
  });
});
