import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import type { Task } from '@shared/types';
import { useEditors } from '../editorsStore';
import { editorModule } from '../module';

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    projectId: 'p1',
    name: id,
    branch: 'b',
    path: `/p/p1/${id}`,
    archivedAt: null,
    ...over,
  }) as Task;

describe('editorModule', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  let stop: () => void;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
    stop = runInit((scope) => editorModule.init(scope));
  });
  afterEach(() => {
    stop();
    for (const cwd of Object.keys(useEditors.getState().byCwd)) useEditors.getState().close(cwd);
    resetWindow();
  });

  it('closes the editor of a task archived or deleted in the background', async () => {
    useProjects.setState({ tasksByProject: { p1: [task('t1'), task('t2'), task('t3')] } });
    for (const id of ['t1', 't2', 't3'])
      useEditors.getState().open({ cwd: `/p/p1/${id}`, filePath: '' });
    api['task:list'].mockResolvedValue({
      success: true,
      data: [task('t1', { archivedAt: '2' }), task('t3')],
    });
    await useProjects.getState().loadTasks('p1');
    expect(Object.keys(useEditors.getState().byCwd)).toEqual(['/p/p1/t3']);
  });

  it('keeps an editor whose folder a live task still uses', async () => {
    const shared = { path: '/p/p1', useWorktree: false };
    useProjects.setState({ tasksByProject: { p1: [task('t1', shared), task('t2', shared)] } });
    useEditors.getState().open({ cwd: '/p/p1', filePath: '' });
    api['task:list'].mockResolvedValue({
      success: true,
      data: [task('t1', { ...shared, archivedAt: '2' }), task('t2', shared)],
    });
    await useProjects.getState().loadTasks('p1');
    expect(useEditors.getState().byCwd['/p/p1']).toBeDefined();
  });
});
