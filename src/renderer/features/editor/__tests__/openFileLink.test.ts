import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { LocatedFile } from '@shared/editor';
import type { Task } from '@shared/types';
import '../openFileLink';

vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeTaskServices: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const task = (id: string) => ({ id, projectId: 'p1', path: `/wt/${id}`, archivedAt: null }) as Task;

let located: LocatedFile;
const api = {
  'editor:locateFile': vi.fn(() => Promise.resolve({ success: true, data: located })),
  'app:openInEditor': vi.fn(
    (_args: unknown): Promise<unknown> => Promise.resolve({ success: true }),
  ),
};
const stops: Array<() => void> = [];

/** The app with task t1 open, and what a link leaves behind. */
async function load() {
  vi.resetModules();
  const { attachToastHost } = await import('@renderer/platform');
  const { useProjects } = await import('@renderer/state/projects');
  const { useSettings } = await import('@renderer/state/settings');
  const { useEditors } = await import('../editorsStore');
  const { useEditorTabs } = await import('../editorTabsStore');
  const { openFileLink } = await import('../openFileLink');
  useProjects.setState({
    tasksByProject: { p1: [task('t1'), task('t2')] },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  useSettings.setState({ openFilesIn: 'dash' });
  const toasts: string[] = [];
  stops.push(
    attachToastHost((command) => {
      if (command.type === 'show') toasts.push(command.toast.title);
    }),
  );
  return { useProjects, useSettings, useEditors, useEditorTabs, openFileLink, toasts };
}

beforeEach(() => {
  vi.clearAllMocks();
  located = { found: 'file', path: '/wt/t1/src/a.ts' };
  installWindow(makeElectronApiMock(api));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  resetWindow();
});

describe('openFileLink', () => {
  it.each<[LocatedFile['found'], string]>([
    ['nothing', "There's no file at src/a.ts."],
    ['folder', 'src/a.ts is a folder, not a file.'],
  ])('says so and opens nothing when the path names %s', async (found, said) => {
    const app = await load();
    located = { found } as LocatedFile;
    for (const openFilesIn of ['dash', 'ide'] as const) {
      app.useSettings.setState({ openFilesIn });
      await app.openFileLink('/wt/t1', 'src/a.ts', 3);
    }
    expect(app.toasts).toEqual([said, said]);
    expect(app.useEditors.getState().byCwd).toEqual({});
    expect(app.useEditorTabs.getState().layouts).toEqual({});
    expect(api['app:openInEditor']).not.toHaveBeenCalled();
  });

  it("opens the file found at its line, looked for in the link's folder and the task's", async () => {
    const app = await load();
    await app.openFileLink('/wt/t1/pkg', 'src/a.ts', 3, 2);
    expect(api['editor:locateFile']).toHaveBeenCalledWith({
      filePath: 'src/a.ts',
      from: ['/wt/t1/pkg', '/wt/t1'],
    });
    expect(app.useEditorTabs.getState().reveal).toMatchObject({
      key: 't1',
      path: 'src/a.ts',
      range: { startLineNumber: 3, startColumn: 2 },
    });
    expect(app.useEditors.getState().byCwd['/wt/t1']).toMatchObject({ hidden: false });
    expect(app.toasts).toEqual([]);
  });

  it('opens it in the task it was clicked in when another is open by the time it is found', async () => {
    const app = await load();
    const done = app.openFileLink('/wt/t1', 'src/a.ts');
    app.useProjects.setState({ activeTaskId: 't2' });
    await done;
    expect(Object.keys(app.useEditorTabs.getState().layouts)).toEqual(['t1']);
    expect(api['app:openInEditor']).not.toHaveBeenCalled();
  });

  it('shows the working tree when the editor is on a commit, which may not have the file', async () => {
    const app = await load();
    const { writeStoredView } = await import('../data/viewPersistence');
    writeStoredView('/wt/t1', { kind: 'commit', hash: 'abc' });
    await app.openFileLink('/wt/t1', 'src/a.ts');
    expect(app.useEditors.getState().byCwd['/wt/t1']?.target.initialView).toEqual({
      kind: 'working',
      ref: 'HEAD',
    });
  });

  it("opens a file outside the task in the external editor, and says when that couldn't start", async () => {
    const app = await load();
    located = { found: 'file', path: '/home/me/notes/a.md' };
    api['app:openInEditor'].mockResolvedValueOnce({ success: false, error: 'exited with 1' });
    await app.openFileLink('/wt/t1', '~/notes/a.md', 4);
    expect(api['app:openInEditor']).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: '/home/me/notes/a.md', line: 4 }),
    );
    expect(app.useEditorTabs.getState().layouts).toEqual({});
    expect(app.toasts).toEqual(["Couldn't open the file"]);
  });
});
