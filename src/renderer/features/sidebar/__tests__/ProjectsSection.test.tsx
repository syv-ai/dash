// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Project } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useMemoryBadges } from '@renderer/features/memory';
import { useProjects } from '@renderer/state/projects';
import { ProjectsSection } from '../ProjectsSection';

it("counts a click on a project's new memories", () => {
  // happy-dom lays nothing out, and the list draws the rows that fit.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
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
