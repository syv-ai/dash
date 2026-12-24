// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@shared/types';
import { useGit } from '@renderer/features/git';
import { CommitGraphHost } from '@renderer/features/git/views';
import { useProjects } from '@renderer/state/projects';
import { showCommitGraph } from '../actions';

// The graph itself draws from git; what it is handed, and what picking a task does, is the host's.
vi.mock('@renderer/features/git/commitGraph/CommitGraphModal', () => ({
  CommitGraphModal: (p: {
    projectName: string;
    onClose: () => void;
    onSelectTask: (id: string) => void;
  }) => (
    <div role="dialog" aria-label={p.projectName}>
      <button onClick={p.onClose}>Close</button>
      <button onClick={() => p.onSelectTask('b')}>Pick b</button>
    </div>
  ),
}));

const project = (id: string) =>
  ({ id, name: `Project ${id}`, path: `/${id}`, isGitRepo: true }) as Project;
const task = (id: string, projectId: string) =>
  ({ id, projectId, name: id, branch: id, path: `/w/${id}` }) as Task;
const selection = () => {
  const { activeProjectId, activeTaskId } = useProjects.getState();
  return `${activeProjectId}/${activeTaskId}`;
};

beforeEach(() => {
  useProjects.setState({
    projects: [project('p'), project('q'), { ...project('plain'), isGitRepo: false }],
    tasksByProject: { p: [task('a', 'p')], q: [task('b', 'q')] },
    activeProjectId: 'p',
    activeTaskId: 'a',
  });
  render(<CommitGraphHost />);
  act(() => showCommitGraph('q'));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("another project's commit graph", () => {
  it('shows that project and, closed, leaves the open task open', () => {
    expect(screen.getByRole('dialog', { name: 'Project q' })).toBeTruthy();
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(selection()).toBe('p/a');
  });

  it('opens the task picked in it, with its project', () => {
    fireEvent.click(screen.getByText('Pick b'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(selection()).toBe('q/b');
  });
});

it("a plain folder's commit graph does not open, so nothing is left for the next key to close", () => {
  fireEvent.click(screen.getByText('Close'));
  act(() => showCommitGraph('plain'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(useGit.getState().shownCommitGraph).toBeNull();
});
