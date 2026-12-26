// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Project, Task } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useProjects } from '@renderer/state/projects';
import { TaskStateList } from '../TaskStateList';
import type { TaskStateRow } from '../taskStates';

const project = (id: string) => ({ id, name: id, path: `/${id}` }) as Project;

beforeEach(() => {
  window.electronAPI = makeElectronApiMock({}) as unknown as typeof window.electronAPI;
  useProjects.setState({ projects: [project('p1'), project('p2')], tasksByProject: { p1: [] } });
});

it("says there are no tasks only once every project's have loaded", () => {
  render(<TaskStateList rows={[]} />);
  expect(screen.queryByText('No tasks yet')).toBeNull();

  act(() => useProjects.setState({ tasksByProject: { p1: [], p2: [] } }));
  expect(screen.queryByText('No tasks yet')).not.toBeNull();
});

it('names the main task on the second line, in place of the project where the row says why it waits', () => {
  // happy-dom lays nothing out, and the list draws the rows that fit.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const row = (id: string, more: Pick<TaskStateRow, 'state' | 'reason'>): TaskStateRow => ({
    task: { id, projectId: 'p1', name: id, path: `/${id}`, jobId: 'j', useWorktree: true } as Task,
    projectName: 'dash',
    mainTaskName: 'release prep',
    ...more,
  });
  render(
    <TaskStateList
      rows={[
        row('works', { state: 'work' }),
        row('waits', { state: 'needs', reason: 'Approve Bash' }),
      ]}
    />,
  );
  expect(screen.getByRole('treeitem', { name: /works/ }).textContent).toContain(
    'dash · release prep',
  );
  expect(screen.getByRole('treeitem', { name: /waits/ }).textContent).toContain(
    'release prep · Approve Bash',
  );
  expect(screen.getByRole('treeitem', { name: /waits/ }).textContent).not.toContain('dash');
});
