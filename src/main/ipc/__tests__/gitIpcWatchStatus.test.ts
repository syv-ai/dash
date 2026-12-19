import { EventEmitter } from 'node:events';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// A git hold through the app's real status watcher, which the contract test
// replaces with a mock.

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));

import { ipcMain } from 'electron';
import { gitStatusWatcher } from '@main/services/git';
import { heldWatchCount } from '@main/utils/senderWatches';
import { gitWatch } from '../gitIpc';
import { registerWatchTopics } from './helpers/watchTopics';

registerWatchTopics({ git: gitWatch });
const handlers = new Map(vi.mocked(ipcMain.handle).mock.calls);
const page = Object.assign(new EventEmitter(), { id: 1 });
const hold = (id: string, cwd: string) =>
  Promise.resolve(
    handlers.get('watch:hold')!({ sender: page } as unknown as Electron.IpcMainInvokeEvent, {
      kind: 'git',
      id,
      cwd,
    }),
  );

let root: string;

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-hold-')));
});

afterAll(() => {
  gitStatusWatcher.dispose();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('a git hold', () => {
  it('on a worktree whose git dir was pruned settles quietly and holds nothing', async () => {
    const worktree = path.join(root, 'wt');
    fs.mkdirSync(worktree);
    fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${path.join(root, 'pruned')}\n`);
    expect(await hold('pruned', worktree)).toEqual({ success: true });
    expect(gitStatusWatcher.isWatched('pruned')).toBe(false);
    expect(heldWatchCount()).toBe(0);
  });
});
