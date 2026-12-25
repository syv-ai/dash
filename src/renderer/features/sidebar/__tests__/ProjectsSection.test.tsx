// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useMemoryBadges } from '@renderer/features/memory';
import { storage } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { FOLDED_MAIN_TASKS, OPEN_PROJECTS } from '../folds';
import { ProjectsSection } from '../ProjectsSection';

beforeEach(() => {
  // happy-dom lays nothing out, and the list draws the rows that fit.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  // Rows move at once: happy-dom rejects a cancelled animation's `finished`, which no browser reports.
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
});

it("counts a click on a project's new memories", () => {
  const capture = vi.fn(() => Promise.resolve({ success: true }));
  window.electronAPI = makeElectronApiMock({
    'telemetry:capture': capture,
  }) as unknown as typeof window.electronAPI;
  const project = { id: 'p1', name: 'Dash', path: '/repo', isGitRepo: true } as Project;
  useProjects.setState({ projects: [project], tasksByProject: { p1: [] } });
  useMemoryBadges.setState({ newCounts: { p1: 2 } });
  render(<ProjectsSection />);
  fireEvent.click(screen.getByRole('button', { name: '2 new memories' }));
  expect(capture).toHaveBeenCalledWith('memory_opened', { surface: 'new_button' });
});

describe('a main task', () => {
  const reorder = vi.fn(() => Promise.resolve({ success: true }));
  const task = (id: string, parentTaskId: string | null = null) =>
    ({
      id,
      projectId: 'p1',
      name: id,
      path: `/w/${id}`,
      useWorktree: true,
      archivedAt: null,
      parentTaskId,
    }) as Task;
  const row = (name: string) => screen.getByRole('treeitem', { name: new RegExp(name) });
  const taskNames = () =>
    screen
      .getAllByRole('treeitem')
      .flatMap((el) => (el.dataset.key?.startsWith('t:') ? [el.dataset.key.slice(2)] : []));

  beforeEach(() => {
    localStorage.clear();
    reorder.mockClear();
    window.electronAPI = makeElectronApiMock({
      'task:reorder': reorder,
    }) as unknown as typeof window.electronAPI;
    storage.set(OPEN_PROJECTS, new Set(['p1']));
    useProjects.setState({
      projects: [{ id: 'p1', name: 'Dash', path: '/repo', isGitRepo: true } as Project],
      tasksByProject: {
        p1: [task('main'), task('under-a', 'main'), task('under-b', 'main'), task('solo')],
      },
      activeProjectId: 'p1',
      activeTaskId: null,
    });
    useRuntime.setState({
      taskActivity: { main: { state: 'idle' }, 'under-b': { state: 'waiting' } },
    });
  });

  it("folds the tasks under it, says the group's state while folded, and stays folded", () => {
    const { unmount } = render(<ProjectsSection />);
    expect(taskNames()).toEqual(['main', 'under-a', 'under-b', 'solo']);
    expect(within(row('main')).getByLabelText('Idle')).toBeTruthy();

    fireEvent.click(within(row('main')).getByRole('button', { name: 'Collapse' }));
    expect(taskNames()).toEqual(['main', 'solo']);
    expect(within(row('main')).getByLabelText('Needs you')).toBeTruthy();
    expect(within(row('main')).getByLabelText('2 tasks under it')).toBeTruthy();
    // The fold is the chevron's: the press never opened the task.
    expect(useProjects.getState().activeTaskId).toBeNull();

    unmount();
    expect(storage.get(FOLDED_MAIN_TASKS)).toEqual(new Set(['main']));
    render(<ProjectsSection />);
    expect(taskNames()).toEqual(['main', 'solo']);
  });

  it('opens as a task on Enter, and folds on the arrow', () => {
    render(<ProjectsSection />);
    fireEvent.keyDown(row('main'), { key: 'Enter' });
    expect(useProjects.getState().activeTaskId).toBe('main');
    fireEvent.keyDown(row('main'), { key: 'ArrowLeft' });
    expect(taskNames()).toEqual(['main', 'solo']);
  });

  it('is dragged with the tasks under it, and those only among themselves', () => {
    render(<ProjectsSection />);
    const dataTransfer = { setDragImage: vi.fn() };
    const drag = (from: string, over: string) => {
      fireEvent.dragStart(row(from), { dataTransfer });
      fireEvent.dragOver(row(over), { dataTransfer });
      fireEvent.drop(row(over), { dataTransfer });
      fireEvent.dragEnd(row(from), { dataTransfer });
    };
    drag('under-b', 'solo');
    expect(taskNames()).toEqual(['main', 'under-a', 'under-b', 'solo']);
    expect(reorder).not.toHaveBeenCalled();

    drag('under-b', 'under-a');
    expect(taskNames()).toEqual(['main', 'under-b', 'under-a', 'solo']);

    drag('main', 'solo');
    expect(taskNames()).toEqual(['solo', 'main', 'under-b', 'under-a']);
    expect(reorder).toHaveBeenLastCalledWith('p1', ['solo', 'main', 'under-b', 'under-a']);
  });
});
