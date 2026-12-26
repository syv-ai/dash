import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

const m = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => m.userData, getLocale: () => 'en-US', on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock('@main/utils/broadcast');

import { databaseService } from '@main/db';
import { accountsService } from '../AccountsService';
import { DEFAULT_HOME } from '../claudePaths';

let root: string;
const openDash = () => {
  databaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  accountsService.start();
};
const add = (folder: string, name = 'Work') => accountsService.add({ name, folder });

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-accounts-')));
  m.userData = path.join(root, 'userData');
  vi.stubEnv('HOME', path.join(root, 'home'));
  vi.stubEnv('USERPROFILE', path.join(root, 'home'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', '');
  fs.mkdirSync(path.join(root, 'home', '.claude'), { recursive: true });
  openDash();
});
afterEach(async () => {
  databaseService.close();
  vi.unstubAllEnvs();
  await removeDir(root);
});

it("has the default account alone at first, on Dash's own environment", () => {
  expect(accountsService.list()).toEqual([{ id: 'default', name: 'Default', configDir: null }]);
  expect(accountsService.allHomes()).toEqual([DEFAULT_HOME]);
  expect(DEFAULT_HOME.env()).toEqual({});
});

it('makes the folder, and knows the account and its home after a restart of Dash', () => {
  const { id, configDir } = add('~/.claude-work');
  expect(configDir).toBe(path.join(root, 'home', '.claude-work'));
  expect(fs.statSync(configDir!).isDirectory()).toBe(true);
  accountsService.rename(id, ' Client ');
  databaseService.close();
  openDash();
  expect(accountsService.list().map((a) => a.name)).toEqual(['Default', 'Client']);
  expect(accountsService.home(id)!.env()).toEqual({ CLAUDE_CONFIG_DIR: configDir });
});

it("leaves a folder's files as they are when it is added, and when its account goes", () => {
  const folder = path.join(root, 'work');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'settings.json'), '{}');
  const { id } = add(folder);
  accountsService.remove(id);
  expect(accountsService.home(id)).toBeUndefined();
  expect(fs.readdirSync(folder)).toEqual(['settings.json']);
});

it('refuses a folder that is, holds or is in the one of another account, however it is spelled', () => {
  add(path.join(root, 'work'));
  fs.symlinkSync(path.join(root, 'work'), path.join(root, 'link'), 'junction');
  for (const folder of ['work', 'link', 'work/deeper']) {
    expect(() => add(path.join(root, folder), 'Other')).toThrow(/Work's/);
  }
  expect(() => add('~/.claude', 'Other')).toThrow(/Main account's/);
  expect(() => add('~', 'Other')).toThrow(/home folder/);
  expect(accountsService.list()).toHaveLength(2);
});

it.runIf(process.platform !== 'win32')(
  'says in words that it may not read where the folder is to be',
  () => {
    const locked = path.join(root, 'locked');
    fs.mkdirSync(path.join(locked, 'work'), { recursive: true });
    fs.chmodSync(locked, 0o000);
    try {
      expect(() => add(path.join(locked, 'work'))).toThrow(/^Dash could not make or write/);
    } finally {
      fs.chmodSync(locked, 0o700);
    }
  },
);

it('refuses what is no folder, and a name that is empty, too long or taken', () => {
  fs.writeFileSync(path.join(root, 'file'), '');
  for (const folder of ['', 'relative/folder']) expect(() => add(folder)).toThrow(/full path/);
  expect(() => add(path.join(root, 'file'))).toThrow(/a file/);
  for (const name of [' ', 'x'.repeat(41), 'Default', ' default ', 'main account']) {
    expect(() => add(path.join(root, 'work'), name)).toThrow();
  }
  expect(fs.existsSync(path.join(root, 'work'))).toBe(false);
  expect(() => accountsService.remove('default')).toThrow(/stays/);
});

it('names the default account as another is added, or does neither', () => {
  const names = () => accountsService.list().map((a) => a.name);
  const folder = path.join(root, 'work');
  const both = (name: string, firstName: string) =>
    accountsService.add({ name, folder, firstName });
  for (const firstName of ['work', ' ', 'Default']) {
    expect(() => both('Work', firstName)).toThrow();
  }
  expect(() => accountsService.add({ name: 'Work', folder: '~', firstName: 'Personal' })).toThrow();
  expect(names()).toEqual(['Default']);
  both('Work', ' Personal ');
  expect(names()).toEqual(['Personal', 'Work']);
});

it('names the default account only while it has no name of its own', () => {
  const names = () => accountsService.list().map((a) => a.name);
  accountsService.rename('default', 'Personal');
  // As an earlier Dash let one be named.
  databaseService.addAccount({ id: 'old', name: 'Default', configDir: path.join(root, 'old') });
  accountsService.start();
  const input = { name: 'Work', folder: path.join(root, 'work'), firstName: 'Mine' };
  expect(() => accountsService.add(input)).toThrow(/named Personal already/);
  expect(names()).toEqual(['Personal', 'Default']);
});

it('says which input a refusal is about', () => {
  const file = path.join(root, 'file');
  fs.writeFileSync(file, '');
  const fieldOf = (over: object) => {
    try {
      accountsService.add({ name: 'Work', folder: path.join(root, 'work'), ...over });
    } catch (err) {
      return (err as { data?: { field: string } }).data?.field;
    }
  };
  expect(fieldOf({ name: 'default' })).toBe('name');
  expect(fieldOf({ firstName: 'default' })).toBe('firstName');
  expect([file, '~', 'relative', '~/.claude'].map((folder) => fieldOf({ folder }))).toEqual(
    Array(4).fill('folder'),
  );
});

it('adds no account where the first could not be named with it', () => {
  vi.spyOn(databaseService, 'renameAccount').mockImplementationOnce(() => {
    throw new Error('disk full');
  });
  const input = { name: 'Work', folder: path.join(root, 'work'), firstName: 'Personal' };
  expect(() => accountsService.add(input)).toThrow('disk full');
  accountsService.start();
  expect(accountsService.list().map((a) => a.name)).toEqual(['Default']);
});

it('calls only the first account, not yet named, the main one', () => {
  // As an earlier Dash let one be named.
  databaseService.addAccount({ id: 'old', name: 'Default', configDir: path.join(root, 'old') });
  accountsService.start();
  expect(accountsService.nameOf('default')).toBe('Main account');
  expect(accountsService.nameOf('old')).toBe('Default');
  accountsService.rename('default', 'Personal');
  expect(accountsService.nameOf('default')).toBe('Personal');
});
