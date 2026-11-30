import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { userDataDir } from '../userDataDir';
import { parseRealData } from '../utils/realData';

const appData = '/Users/x/Library/Application Support';

describe('userDataDir', () => {
  it("keeps the default (the installed app's folder) for a packaged run", () => {
    expect(userDataDir({}, true, appData, 'off')).toBeNull();
  });

  it('gives an unpackaged run its own Dash-dev folder', () => {
    expect(userDataDir({}, false, appData, 'off')).toBe(path.join(appData, 'Dash-dev'));
  });

  it("points an unpackaged --real-data run at the installed app's folder", () => {
    expect(userDataDir({}, false, appData, 'on')).toBe(path.join(appData, 'Dash'));
    expect(userDataDir({}, false, appData, 'migrate')).toBe(path.join(appData, 'Dash'));
  });

  it('lets DASH_USER_DATA_DIR win, packaged or not, with --real-data or not', () => {
    const env = { DASH_USER_DATA_DIR: '/tmp/dash-b' };
    expect(userDataDir(env, false, appData, 'off')).toBe('/tmp/dash-b');
    expect(userDataDir(env, false, appData, 'on')).toBe('/tmp/dash-b');
    expect(userDataDir(env, true, appData, 'off')).toBe('/tmp/dash-b');
  });

  it('resolves a relative DASH_USER_DATA_DIR', () => {
    expect(userDataDir({ DASH_USER_DATA_DIR: 'data' }, false, appData, 'off')).toBe(
      path.resolve('data'),
    );
  });

  it('ignores an empty DASH_USER_DATA_DIR', () => {
    expect(userDataDir({ DASH_USER_DATA_DIR: '' }, false, appData, 'off')).toBe(
      path.join(appData, 'Dash-dev'),
    );
  });
});

describe('parseRealData', () => {
  const argv = (...flags: string[]) => ['/electron', '.', '--dev', ...flags];

  it('reads --real-data, and --migrate beside it', () => {
    expect(parseRealData(argv(), false)).toBe('off');
    expect(parseRealData(argv('--real-data'), false)).toBe('on');
    expect(parseRealData(argv('--real-data', '--migrate'), false)).toBe('migrate');
    expect(parseRealData(argv('--migrate'), false)).toBe('off');
  });

  it('ignores the flags in the packaged app, which is the installed one', () => {
    expect(parseRealData(argv('--real-data', '--migrate'), true)).toBe('off');
  });
});
