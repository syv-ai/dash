import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: { getListedProjects: () => [], getTasksByPath: () => [] },
}));

import { ipcMain } from 'electron';
import { registerEditorIpc } from '../editorIpc';

// A revision reaches git as a positional argument, so one the renderer spells
// as an option would run as one: `diff-tree --output=<path>` writes a file.

const invoke = (channel: string, raw: unknown): Promise<unknown> => {
  const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, raw));
};

describe('editor channels that name a revision', () => {
  let tmp: string;
  let cwd: string;
  let out: string;
  let head: string;

  beforeAll(() => {
    registerEditorIpc();
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-revs-')));
    cwd = path.join(tmp, 'repo');
    out = path.join(tmp, 'written');
    fs.mkdirSync(cwd);
    const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    git('init', '-q');
    fs.writeFileSync(path.join(cwd, 'a.txt'), 'one\n');
    git('add', 'a.txt');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one');
    fs.writeFileSync(path.join(cwd, 'a.txt'), 'two\n');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'two');
    head = git('rev-parse', 'HEAD');
  });
  afterAll(() => removeDir(tmp));

  const option = () => `--output=${out}`;
  const cases: Array<[string, () => unknown]> = [
    ['editor:listFilesInCommit', () => ({ cwd, hash: head, base: option() })],
    ['editor:listFilesInCommit', () => ({ cwd, hash: option() })],
    ['editor:readCommit', () => ({ cwd, filePath: 'a.txt', hash: head, base: option() })],
    ['editor:readCommit', () => ({ cwd, filePath: 'a.txt', hash: option() })],
    ['editor:readAgainstBase', () => ({ cwd, filePath: 'a.txt', base: option() })],
    ['editor:blame', () => ({ cwd, filePath: 'a.txt', ref: option() })],
    ['editor:listRepoFiles', () => ({ cwd, source: { kind: 'commit', hash: option() } })],
  ];

  for (const [channel, raw] of cases) {
    it(`${channel} refuses an option for a revision, and git writes nothing`, async () => {
      expect(await invoke(channel, raw())).toMatchObject({ success: false, code: 'VALIDATION' });
      expect(fs.existsSync(out)).toBe(false);
    });
  }

  it('a commit id still reads', async () => {
    expect(await invoke('editor:listFilesInCommit', { cwd, hash: head })).toMatchObject({
      success: true,
      data: [expect.objectContaining({ path: 'a.txt' })],
    });
    expect(
      await invoke('editor:readCommit', { cwd, filePath: 'a.txt', hash: head.slice(0, 7) }),
    ).toMatchObject({
      success: true,
      data: { originalContent: 'one\n', modifiedContent: 'two\n' },
    });
  });

  it("a commit the checkout doesn't have lists no files; a git that fails is a failure", async () => {
    const gone = { kind: 'commit', hash: '0'.repeat(40) };
    expect(await invoke('editor:listRepoFiles', { cwd, source: gone })).toEqual({
      success: true,
      data: { files: [], dirs: [] },
    });
    expect(await invoke('editor:listFilesInCommit', { cwd, hash: gone.hash })).toEqual({
      success: true,
      data: [],
    });
    expect(await invoke('editor:listFilesInCommit', { cwd: tmp, hash: gone.hash })).toMatchObject({
      success: false,
    });
    expect(await invoke('editor:listRepoFiles', { cwd: tmp, source: gone })).toMatchObject({
      success: false,
    });
  });

  it('a repository with no commits yet has no history; a git that fails is a failure', async () => {
    const empty = path.join(tmp, 'empty');
    fs.mkdirSync(empty);
    execFileSync('git', ['init', '-q'], { cwd: empty });
    expect(await invoke('editor:listCommits', { cwd: empty })).toEqual({ success: true, data: [] });
    expect(await invoke('editor:listCommits', { cwd: tmp })).toMatchObject({ success: false });
  });
});
