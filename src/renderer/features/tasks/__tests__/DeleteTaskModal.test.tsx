// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { Task } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { DeleteTaskModal } from '../DeleteTaskModal';

const task = (id: string, over: Partial<Task> = {}) =>
  ({
    id,
    projectId: 'p1',
    name: id,
    archivedAt: null,
    parentTaskId: 'main',
    protected: false,
    ...over,
  }) as Task;

it('says beside its box how many of the tasks under it are protected', () => {
  const main = task('main', { parentTaskId: null });
  const show = (...under: Task[]) => {
    useProjects.setState({ tasksByProject: { p1: [main, ...under] } });
    const { unmount } = render(
      <DeleteTaskModal task={main} onClose={() => {}} onConfirm={async () => {}} />,
    );
    const name = screen.getByRole('checkbox', { name: /^Archive the/ }).parentElement!.textContent;
    unmount();
    return name;
  };
  expect(show(task('a'), task('b'))).toMatch(/2 tasks under it.*or they move out/);
  expect(show(task('a'), task('b'))).not.toContain('protected');
  expect(show(task('a'), task('b', { protected: true }))).toMatch(
    /under it\s*\(1 of them protected\) or they move out/,
  );
});
