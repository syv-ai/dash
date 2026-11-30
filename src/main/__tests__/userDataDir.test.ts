import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { dataFolder } from '../userDataDir';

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
