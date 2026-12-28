// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';

const answers = vi.hoisted((): Record<string, string | null> => ({}));
vi.mock('@renderer/platform', async (original) => ({
  ...(await original<object>()),
  request: (channel: string) => Promise.resolve(answers[channel]),
}));

const { NothingYet } = await import('../NothingYet');
const { useProjects } = await import('@renderer/state/projects');

const task = (id: string, name: string) => ({ id, projectId: 'p1', name, sessionId: null }) as Task;
useProjects.setState({ tasksByProject: { p1: [task('t1', 'Follow-up'), task('t2', 'The plan')] } });

it('says whose conversation a copy starts with, which has not been written yet', async () => {
  answers['conversation:copyToCome'] = 's2';
  answers['conversation:taskOfSession'] = 't2';
  render(<NothingYet taskId="t1" />);
  expect(await screen.findByText("Starts with The plan's conversation")).toBeTruthy();
});

it('says that nothing was said in one that is no copy', async () => {
  answers['conversation:copyToCome'] = null;
  render(<NothingYet taskId="t2" />);
  expect(await screen.findByText('Nothing said yet')).toBeTruthy();
});
