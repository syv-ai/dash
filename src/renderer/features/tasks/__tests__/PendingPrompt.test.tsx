// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { PendingPrompt } from '../PendingPrompt';

const WAITING = { id: 't1', pendingPrompt: 'Fix the login.', jobId: null } as Task;
const shown = () => screen.queryByText('Fix the login.') !== null;
const later = () => act(async () => void (await vi.advanceTimersByTimeAsync(5000)));

beforeEach(() => {
  vi.useFakeTimers();
  useRuntime.setState({ taskActivity: {} });
});
afterEach(() => vi.useRealTimers());

it('shows a prompt whose session did not start, and drops it on a press', async () => {
  const dropPendingPrompt = vi.fn(async () => {});
  useProjects.setState({ dropPendingPrompt });
  render(<PendingPrompt task={WAITING} />);
  // A start may be about to take it.
  expect(shown()).toBe(false);
  await later();
  expect(shown()).toBe(true);
  screen.getByRole('button', { name: 'Drop it' }).click();
  expect(dropPendingPrompt).toHaveBeenCalledWith('t1');
});

it('shows nothing while a session starts, once one has it, and for no prompt', async () => {
  useRuntime.setState({ taskActivity: { t1: { state: 'idle' } } });
  const { rerender } = render(<PendingPrompt task={WAITING} />);
  await later();
  expect(shown()).toBe(false);
  await act(async () => useRuntime.setState({ taskActivity: {} }));
  await later();
  expect(shown()).toBe(true);
  rerender(<PendingPrompt task={{ ...WAITING, jobId: 'j1' }} />);
  expect(shown()).toBe(false);
  rerender(<PendingPrompt task={{ ...WAITING, pendingPrompt: null }} />);
  await later();
  expect(shown()).toBe(false);
});
