// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import type { Project } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useProjects } from '@renderer/state/projects';
import { ProjectOverview } from '../ProjectOverview';

const PROJECT = { id: 'p1', name: 'Dash', path: '/repo', isGitRepo: false } as Project;

beforeEach(() => {
  window.electronAPI = makeElectronApiMock({}) as unknown as typeof window.electronAPI;
  useProjects.setState({ projects: [PROJECT], tasksByProject: {}, activeProjectId: PROJECT.id });
});

it('says a project has no tasks only once they have loaded', () => {
  render(<ProjectOverview project={PROJECT} tasks={[]} archivedTasks={[]} />);
  expect(screen.queryByText(/No tasks yet/)).toBeNull();

  act(() => useProjects.setState({ tasksByProject: { p1: [] } }));
  expect(screen.queryByText(/No tasks yet/)).not.toBeNull();
});
