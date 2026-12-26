// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { LevelPlace, PlacedReading, Placement } from '@shared/leveledSettings';
import type { Task } from '@shared/types';
import { bus, runInit } from '@renderer/platform';
import {
  makeElectronApiMock,
  mockSnapshots,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { accountsModule, levelReading, useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { runtimeModule, useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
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
    runsOn: null,
  };
  const conversation = { value: 'default', setsUnder: false };
  const levels = vi.fn(async ({ place }: { place: LevelPlace }) => ({
    success: true,
    data: 'id' in place && place.id === 't1' ? { ...reading, held: conversation } : reading,
  }));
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
  const t2 = { scope: 'task', id: 't2' } as const;
  rerender(<UsageSection taskId="t2" />);
  // Never the account of the task before, while this one's is read.
  expect(screen.queryByRole('button')).toBeNull();
  await circle(71);
  expect(levels).toHaveBeenLastCalledWith({ key: 'account', place: { scope: 'task', id: 't2' } });

  reading = { ...reading, own: 'default' };
  act(() => bus.emit('levels:changed', { key: 'account' }));
  await circle(11);

  // Running and not written to, it stays as the project's changes, until its next start.
  act(() => useProjects.setState({ tasksByProject: { p: [taskOn('t2', 'default')] } }));
  reading = { ...reading, own: null, runsOn: 'default' };
  act(() => bus.emit('levels:changed', { key: 'account' }));
  await waitFor(() =>
    expect(levelReading.get({ key: 'account', place: t2 }).data).toEqual(reading),
  );
  await circle(11);
  reading = { ...reading, runsOn: null };
  act(() => useProjects.setState({ tasksByProject: { p: [taskOn('t2', 'work')] } }));
  act(() => bus.emit('task:changed', { projectId: 'p' }));
  await circle(71);
  reading = { ...reading, own: 'default' };

  // Its conversation began on the other meanwhile, and that is where it stays.
  reading = { ...reading, held: { value: 'work', setsUnder: false } };
  act(() => bus.emit('task:changed', { projectId: 'p' }));
  await circle(71);

  // One Dash doesn't have: the app's.
  reading = { ...reading, held: null };
  rerender(<UsageSection taskId="gone" />);
  await waitFor(() =>
    expect(levels).toHaveBeenLastCalledWith({ key: 'account', place: { scope: 'app' } }),
  );

  fireEvent.click(await circle(11));
  expect(useUi.getState()).toMatchObject({ showSettings: true, settingsPage: 'usage' });
  for (const stop of stops) stop();
});

it("keeps a main task's circles with its own conversation, whatever it sets for those under it", async () => {
  const usage = (usedPercentage: number) => ({
    shown: { sevenDay: { usedPercentage, resetsAt: 0 } },
    histories: {},
    paces: {},
  });
  let placed: Placement = { held: { value: 'default', setsUnder: true }, runsOn: null };
  window.electronAPI = makeElectronApiMock({
    'levels:get': async () => ({
      success: true,
      data: { own: 'work', inherited: { value: 'default', from: 'app' }, ...placed },
    }),
  }) as never;
  useAccounts.setState({
    accounts: [
      { id: 'default', name: 'Personal', configDir: null },
      { id: 'work', name: 'Work', configDir: '/c/work' },
    ],
  });
  useProjects.setState({ tasksByProject: { p: [{ id: 'm', sessionHome: null } as Task] } });
  useRuntime.setState({ limitUsage: { default: usage(11), work: usage(71) } });
  levelReading.clear();
  render(<UsageSection taskId="m" />);
  await screen.findByRole('button', { name: /11%/ });

  // Asleep with nothing written, its next start leaves the session it has.
  placed = { held: null, runsOn: null };
  act(() => {
    useProjects.setState({ tasksByProject: { p: [{ id: 'm', sessionHome: 'default' } as Task] } });
    levelReading.invalidate();
  });
  await screen.findByRole('button', { name: /71%/ });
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

it("shows every account's circle in one order, the task's own standing out", async () => {
  const usage = (usedPercentage: number) => ({
    shown: { sevenDay: { usedPercentage, resetsAt: 0 } },
    histories: {},
    paces: {},
  });
  window.electronAPI = makeElectronApiMock({
    'levels:get': async ({ place }: { place: { id: string } }) => ({
      success: true,
      data: {
        own: place.id === 't1' ? 'default' : 'work',
        inherited: { value: 'default', from: 'app' },
        held: null,
        runsOn: null,
      },
    }),
  }) as never;
  useAccounts.setState({
    accounts: [
      { id: 'default', name: 'Default', configDir: null },
      { id: 'work', name: 'Work', configDir: '/c/work' },
    ],
  });
  useRuntime.setState({ limitUsage: { default: usage(11), work: usage(71) } });
  useSettings.setState({ limitCircles: 'every' });
  levelReading.clear();
  const circles = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
  const current = () => document.querySelector('button [aria-current]')?.textContent;
  const both = [
    'Main account, weekly limit used, 11%: show Settings › Usage',
    'Work, weekly limit used, 71%: show Settings › Usage',
  ];
  const { rerender } = render(<UsageSection taskId="t1" />);
  // Before it is known which account the task is on, too.
  expect(circles()).toEqual(both);
  useProjects.setState({ tasksByProject: { p: ['t1', 't2'].map((id) => ({ id }) as Task) } });
  await waitFor(() => expect(current()).toBe('Main account'));
  rerender(<UsageSection taskId="t2" />);
  await waitFor(() => expect(current()).toBe('Work'));
  expect(circles()).toEqual(both);
  useSettings.setState({ limitCircles: 'task' });
});
