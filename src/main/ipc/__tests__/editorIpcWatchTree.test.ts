import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The all-files tree's watch: held per page and folder, so a reload never
// leaves main watching for a page that is gone.

const m = vi.hoisted(() => ({ watch: vi.fn(), unwatch: vi.fn() }));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('@main/db/DatabaseService', () => ({ DatabaseService: { getProjects: () => [] } }));
vi.mock('@main/services/git/WorkingTreeWatcher', () => ({
  watchWorkingTree: m.watch,
  unwatchWorkingTree: m.unwatch,
  stopWorkingTreeWatches: vi.fn(),
  isUnwatchedPath: () => false,
  WORKING_TREE_DEBOUNCE_MS: 300,
}));

import { ipcMain } from 'electron';
import { registerEditorIpc } from '../editorIpc';

let nextId = 1;
const page = () => Object.assign(new EventEmitter(), { id: nextId++ });
registerEditorIpc();
const handlers = new Map(vi.mocked(ipcMain.handle).mock.calls);
const invoke = (sender: EventEmitter, channel: string, args: unknown) =>
  Promise.resolve(
    handlers.get(channel)!({ sender } as unknown as Electron.IpcMainInvokeEvent, args),
  );

beforeEach(() => vi.clearAllMocks());

let n = 0;
const folder = () => `/repo${++n}`;

describe('editor:watchTree', () => {
  it('watches the folder once per page, and unwatch stops it', async () => {
    const p = page();
    const cwd = folder();
    expect(await invoke(p, 'editor:watchTree', { cwd })).toEqual({ success: true });
    await invoke(p, 'editor:watchTree', { cwd });
    expect(m.watch.mock.calls).toEqual([[cwd]]);
    expect(await invoke(p, 'editor:unwatchTree', { cwd })).toEqual({ success: true });
    expect(m.unwatch.mock.calls).toEqual([[cwd]]);
  });

  it("a reload stops the old page's watches", async () => {
    const p = page();
    const one = folder();
    const two = folder();
    await invoke(p, 'editor:watchTree', { cwd: one });
    await invoke(p, 'editor:watchTree', { cwd: two });
    p.emit('did-navigate');
    expect(m.unwatch.mock.calls).toEqual([[one], [two]]);
  });

  it('two pages on one folder stop it only when both left', async () => {
    const a = page();
    const b = page();
    const cwd = folder();
    await invoke(a, 'editor:watchTree', { cwd });
    await invoke(b, 'editor:watchTree', { cwd });
    await invoke(a, 'editor:unwatchTree', { cwd });
    expect(m.unwatch).not.toHaveBeenCalled();
    b.emit('destroyed');
    expect(m.unwatch.mock.calls).toEqual([[cwd]]);
  });
});
