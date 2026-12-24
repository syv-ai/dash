// @vitest-environment happy-dom
import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { Project } from '@shared/types';
import type { MenuParts } from '@renderer/features/tasks/views';
import { ProjectMenuItems } from '../ProjectMenuItems';

const parts = {
  Item: ({ children }: { children: ReactNode }) => <div role="menuitem">{children}</div>,
  Separator: () => <hr />,
} as unknown as MenuParts;

afterEach(cleanup);

it.each([
  ['a git repository', true],
  ['a plain folder', false],
])('the menu of %s offers its commit graph: %s', (_, isGitRepo) => {
  const project = { id: 'p', name: 'p', path: '/p', isGitRepo } as Project;
  render(<ProjectMenuItems project={project} parts={parts} />);
  expect(screen.queryByRole('menuitem', { name: 'Commit graph' }) !== null).toBe(isGitRepo);
  expect(screen.getByRole('menuitem', { name: 'Project settings' })).toBeTruthy();
});
