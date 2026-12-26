// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Project, Task } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { MainTaskItems } from '../MainTaskItems';
import { MoveTaskHost } from '../MoveTaskHost';

const update = vi.fn((_: unknown) => Promise.resolve({ success: true, data: {} }));
const task = (id: string, parentTaskId: string | null = null) =>
  ({ id, projectId: 'p1', name: id, archivedAt: null, parentTaskId }) as Task;
const Item = ({
  onSelect,
  children,
}: {
  onSelect?: (e: Event) => void;
  children?: React.ReactNode;
}) => <button onClick={(e) => onSelect?.(e.nativeEvent)}>{children}</button>;
const items = (id: string) => {
  const { unmount } = render(
    <MainTaskItems
      task={useProjects.getState().tasksByProject.p1!.find((t) => t.id === id)!}
      Item={Item}
    />,
  );
  return { labels: screen.queryAllByRole('button').map((b) => b.textContent), unmount };
};

beforeEach(() => {
  update.mockClear();
  window.electronAPI = makeElectronApiMock({
    'task:update': update,
    'workspaceConfig:read': vi.fn(() => Promise.resolve({ success: true, data: null })),
  }) as unknown as typeof window.electronAPI;
  useProjects.setState({
    projects: [{ id: 'p1', name: 'Dash', path: '/repo' } as Project],
    tasksByProject: { p1: [task('main'), task('sub', 'main'), task('solo')] },
  });
  useUi.setState({ moveTaskTarget: null, showTaskModal: false });
});

it('offers each task what one level allows', () => {
  const of = (id: string) => {
    const { labels, unmount } = items(id);
    unmount();
    return labels;
  };
  expect(of('main')).toEqual(['New task under this']);
  expect(of('sub')).toEqual(['Move under…', 'Move out of main']);
  expect(of('solo')).toEqual(['New task under this', 'Move under…']);
  useProjects.setState({ tasksByProject: { p1: [task('only')] } });
  expect(of('only')).toEqual(['New task under this']);
  // The one task it could go under is the one it is under.
  useProjects.setState({ tasksByProject: { p1: [task('main'), task('sub', 'main')] } });
  expect(of('sub')).toEqual(['Move out of main']);
});

it('opens New task under the task, and moves one out', async () => {
  const { unmount } = items('main');
  fireEvent.click(screen.getByText('New task under this'));
  await waitFor(() =>
    expect(useUi.getState()).toMatchObject({ showTaskModal: true, taskModalMainTaskId: 'main' }),
  );
  unmount();
  items('sub');
  fireEvent.click(screen.getByText('Move out of main'));
  expect(update).toHaveBeenCalledWith({ taskId: 'sub', patch: { parentTaskId: null } });
});

it('moves a task under the main task the dialog shows', () => {
  items('solo');
  fireEvent.click(screen.getByText('Move under…'));
  render(<MoveTaskHost />);
  fireEvent.click(screen.getByRole('button', { name: 'Move' }));
  expect(update).toHaveBeenCalledWith({ taskId: 'solo', patch: { parentTaskId: 'main' } });
});
