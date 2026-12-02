import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The all-files tree's watch: held per page and folder, so a reload never
// leaves main watching for a page that is gone.

const m = vi.hoisted(() => ({ watch: vi.fn(), unwatch: vi.fn() }));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('@main/db/DatabaseService', () => ({ DatabaseService: { getProjects: () => [] } }));
vi.mock('@main/services/git/workingTreeWatcher', () => ({
  watchWorkingTree: m.watch,
  unwatchWorkingTree: m.unwatch,
  stopWorkingTreeWatches: vi.fn(),
  isUnwatchedPath: () => false,
  WORKING_TREE_DEBOUNCE_MS: 300,
}));

import { ipcMain } from 'electron';
import { registerEditorIpc, treeWatch } from '../editorIpc';
import { registerWatchTopics } from './helpers/watchTopics';

let nextId = 1;
const page = () => Object.assign(new EventEmitter(), { id: nextId++ });
registerEditorIpc();
registerWatchTopics({ tree: treeWatch });
const handlers = new Map(vi.mocked(ipcMain.handle).mock.calls);
const invoke = (sender: EventEmitter, channel: string, cwd: string) =>
  Promise.resolve(
    handlers.get(channel)!({ sender } as unknown as Electron.IpcMainInvokeEvent, {
      kind: 'tree',
      cwd,
    }),
  );

beforeEach(() => vi.clearAllMocks());

let n = 0;
const folder = () => `/repo${++n}`;

describe('a tree hold', () => {
  it('watches the folder once per page, and a release stops it', async () => {
    const p = page();
    const cwd = folder();
    expect(await invoke(p, 'watch:hold', cwd)).toEqual({ success: true });
    await invoke(p, 'watch:hold', cwd);
    expect(m.watch.mock.calls).toEqual([[cwd]]);
    expect(await invoke(p, 'watch:release', cwd)).toEqual({ success: true });
    expect(m.unwatch.mock.calls).toEqual([[cwd]]);
  });

  it("a reload stops the old page's watches", async () => {
    const p = page();
    const one = folder();
    const two = folder();
    await invoke(p, 'watch:hold', one);
    await invoke(p, 'watch:hold', two);
    p.emit('did-navigate');
    expect(m.unwatch.mock.calls).toEqual([[one], [two]]);
  });

  it('two pages on one folder stop it only when both left', async () => {
    const a = page();
    const b = page();
    const cwd = folder();
    await invoke(a, 'watch:hold', cwd);
    await invoke(b, 'watch:hold', cwd);
    await invoke(a, 'watch:release', cwd);
    expect(m.unwatch).not.toHaveBeenCalled();
    b.emit('destroyed');
    expect(m.unwatch.mock.calls).toEqual([[cwd]]);
  });
});
