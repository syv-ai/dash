// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PlacedReading } from '@shared/leveledSettings';
import type { Task } from '@shared/types';
import { bus, runInit } from '@renderer/platform';
import {
  makeElectronApiMock,
  mockSnapshots,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { accountsModule, levelReading, useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { runtimeModule, useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { UsageSection } from '../UsageSection';

it("holds the second line's place while the session's window is not known", () => {
  const usage = { used: 50_000, total: 1_000_000, percentage: 5 };
  const secondLine = (window?: number) => {
    useRuntime.setState({ contextUsage: { t1: { ...usage, window } } });
    const { unmount } = render(<UsageSection taskId="t1" />);
    const text = screen.getAllByText('Session')[0]!.nextElementSibling?.textContent;
    unmount();
    return text;
  };
  expect(secondLine(1_000_000)).toBe('vs 1M');
  // Not nothing: an empty line has no height.
  expect(secondLine()).toBe('\u00a0');
});

it("shows the limits of the task's account: its session's, else where it would start", async () => {
  const taskOn = (id: string, sessionHome: string | null) => ({ id, sessionHome }) as Task;
  let reading: PlacedReading = {
    own: null,
    inherited: { value: 'work', from: 'project' },
    held: null,
  };
  const levels = vi.fn(async (_asked: unknown) => ({ success: true, data: reading }));
  const week = (usedPercentage: number, login: number) => ({
    limits: { sevenDay: { usedPercentage, resetsAt: 0 } },
    heardAt: 1,
    login,
  });
  window.electronAPI = makeElectronApiMock({
    'events:snapshot': mockSnapshots({
      'usage:rateLimits': { default: week(11, 0), work: week(71, 1) },
    }),
    'levels:get': levels,
    'accounts:list': async () => ({
      success: true,
      data: [
        { id: 'default', name: 'Personal', configDir: null },
        { id: 'work', name: 'Work', configDir: '/c/work' },
      ],
    }),
  }) as never;
  useProjects.setState({ tasksByProject: { p: [taskOn('t1', 'default'), taskOn('t2', null)] } });
  const stops = [runInit(accountsModule.init), runInit(runtimeModule.init)];

  const { rerender } = render(<UsageSection taskId="t1" />);
  const circle = (pct: number) =>
    screen.findByRole('button', { name: `Weekly limit used, ${pct}%: show Settings › Usage` });
  await circle(11);
  rerender(<UsageSection taskId="t2" />);
  // Never the account of the task before, while this one's is read.
  expect(screen.queryByRole('button')).toBeNull();
  await circle(71);
  expect(levels).toHaveBeenLastCalledWith({ key: 'account', place: { scope: 'task', id: 't2' } });

  reading = { ...reading, own: 'default' };
  act(() => bus.emit('levels:changed', { key: 'account' }));
  await circle(11);
  // It started on the other meanwhile, and that is where it stays.
  act(() => useProjects.setState({ tasksByProject: { p: [taskOn('t2', 'work')] } }));
  await circle(71);

  // One Dash doesn't have: the app's.
  rerender(<UsageSection taskId="gone" />);
  await waitFor(() =>
    expect(levels).toHaveBeenLastCalledWith({ key: 'account', place: { scope: 'app' } }),
  );

  fireEvent.click(await circle(11));
  expect(useUi.getState()).toMatchObject({ showSettings: true, settingsPage: 'usage' });
  for (const stop of stops) stop();
});

it('keeps the circles of a conversation begun with one account as another is added', async () => {
  const week = (usedPercentage: number, login: number) => ({
    limits: { sevenDay: { usedPercentage, resetsAt: 0 } },
    heardAt: 1,
    login,
  });
  let accounts = [{ id: 'default', name: 'Personal', configDir: null as string | null }];
  window.electronAPI = makeElectronApiMock({
    'events:snapshot': mockSnapshots({
      'usage:rateLimits': { default: week(11, 0), work: week(71, 1) },
    }),
    'levels:get': async () => ({
      success: true,
      data: { own: null, inherited: { value: 'work', from: 'app' }, held: 'default' },
    }),
    'accounts:list': async () => ({ success: true, data: accounts }),
  }) as never;
  // Main reloads a task's row for its session's account only with several, so this one has none.
  useProjects.setState({ tasksByProject: { p: [{ id: 'began', sessionHome: null } as Task] } });
  levelReading.clear();
  const stops = [runInit(accountsModule.init), runInit(runtimeModule.init)];
  render(<UsageSection taskId="began" />);
  await screen.findByRole('button', { name: /11%/ });
  accounts = [...accounts, { id: 'work', name: 'Work', configDir: '/c/work' }];
  act(() => bus.emit('accounts:changed', { count: 2 }));
  await waitFor(() => expect(useAccounts.getState().accounts).toHaveLength(2));
  await waitFor(() => expect(screen.getAllByRole('button')).toHaveLength(1));
  expect(screen.getByRole('button').getAttribute('aria-label')).toContain('11%');
  for (const stop of stops) stop();
});

it("shows no limits until the accounts are read, as they may be another account's", () => {
  useAccounts.setState({ accounts: [] });
  useProjects.setState({ tasksByProject: { p: [{ id: 't1', sessionHome: 'work' } as Task] } });
  const shown = { sevenDay: { usedPercentage: 11, resetsAt: 0 } };
  useRuntime.setState({ limitUsage: { default: { shown, histories: {}, paces: {} } } });
  render(<UsageSection taskId="t1" />);
  expect(screen.queryByRole('button')).toBeNull();
});

it("shows a session's own account where the accounts could not be read", () => {
  useAccounts.setState({ accounts: [{ id: 'default', name: 'Default', configDir: null }] });
  useProjects.setState({
    tasksByProject: { p: [{ id: 't1', sessionHome: 'work' } as Task, { id: 't2' } as Task] },
  });
  const usage = (usedPercentage: number) => ({
    shown: { sevenDay: { usedPercentage, resetsAt: 0 } },
    histories: {},
    paces: {},
  });
  useRuntime.setState({ limitUsage: { default: usage(11), work: usage(71) } });
  const { rerender } = render(<UsageSection taskId="t1" />);
  expect(screen.getByRole('button').getAttribute('aria-label')).toContain('71%');
  rerender(<UsageSection taskId="t2" />);
  expect(screen.getByRole('button').getAttribute('aria-label')).toContain('11%');
});
