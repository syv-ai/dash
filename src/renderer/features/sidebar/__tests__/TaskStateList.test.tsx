// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import type { Project } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useProjects } from '@renderer/state/projects';
import { TaskStateList } from '../TaskStateList';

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
