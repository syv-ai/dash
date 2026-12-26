// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { LevelPlace } from '@shared/leveledSettings';
import type { AccountLimits, AccountReading } from '@shared/rateLimits';
import type { Task } from '@shared/types';
import { bus, runInit } from '@renderer/platform';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { runtimeModule } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { UsageTab } from '../UsageTab';

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 25, 14, 10).getTime();
const account = (id: string, name: string) => ({ id, name, configDir: null });
const at = (usedPercentage: number, hours: number) => ({
  usedPercentage,
  resetsAt: (NOW + hours * HOUR) / 1000,
});
const read = (limits: AccountLimits, hoursAgo = 0): AccountReading => ({
  limits,
  heardAt: NOW - hoursAgo * HOUR,
  login: 0,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  const app = { own: null, inherited: { value: 'default', from: 'app' }, held: null, runsOn: null };
  const task = { ...app, held: { value: 'w', setsUnder: false } };
  window.electronAPI = makeElectronApiMock({
    'levels:get': async ({ place }: { place: LevelPlace }) => ({
      success: true,
      data: place.scope === 'task' ? task : app,
    }),
  }) as never;
  useAccounts.setState({ accounts: [account('default', 'Personal')] });
  const stop = runInit(runtimeModule.init);
  return () => {
    stop();
    vi.useRealTimers();
  };
});

const cells = () =>
  screen.getAllByRole('row').map((row) => [...row.children].map((cell) => cell.textContent));

it('has a meter for each limit the only account has, at 0% with no window running', () => {
  bus.emit('usage:rateLimits', { default: read({ sevenDay: null }) });
  render(<UsageTab />);
  expect(screen.getByText('Weekly')).toBeTruthy();
  expect(screen.getByText('starts with the next message')).toBeTruthy();
  expect(screen.queryByText('5-hour')).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Accounts' })).toBeNull();
});

it('has a row for each of several accounts, with when each limit resets and how old it is', () => {
  useAccounts.setState({
    accounts: [
      account('default', 'Personal'),
      account('w', 'Work'),
      account('n', 'Northwind'),
      account('l', 'Lab'),
    ],
  });
  bus.emit('usage:rateLimits', {
    default: read({ fiveHour: at(34, 2.5), sevenDay: at(58, 90) }),
    w: read({ fiveHour: null, sevenDay: at(81, 65) }, 3),
    n: read({ sevenDay: at(97, 30) }, 5),
  });
  bus.emit('usage:limit', { n: { limit: 'sevenDay', resetsAt: 0, hitAt: NOW - 2 * HOUR } });
  render(<UsageTab />);
  const back = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(NOW + 30 * HOUR);
  expect(cells()).toEqual([
    ['Account', '5-hour', 'Weekly', 'Read'],
    ['Personal', '34%resets in 2h 30m', '58%resets in 3d 18h', 'just now'],
    ['Work', '0%no window running', '81%resets in 2d 17h', '3h ago'],
    ['Northwind', '—', `100%reached · back ${back}`, '2h ago'],
    ['Lab', 'No figures yet. They show after its first reply.', 'never'],
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Accounts' }));
  expect(useUi.getState().settingsPage).toBe('claude-code');
});

it('marks the account of the task in view, and none with no task in view', async () => {
  useAccounts.setState({ accounts: [account('default', 'Personal'), account('w', 'Work')] });
  useProjects.setState({
    activeTaskId: 't',
    tasksByProject: { p: [{ id: 't', sessionHome: 'w' } as Task] },
  });
  render(<UsageTab />);
  const names = () => cells().map(([name]) => name);
  expect(names()).toEqual(['Account', 'Personal', 'WorkCurrent task']);
  await act(async () => useProjects.setState({ activeTaskId: null }));
  expect(names()).toEqual(['Account', 'Personal', 'Work']);
});

it('has no 5-hour column where no account has that limit', () => {
  useAccounts.setState({ accounts: [account('default', 'Personal'), account('w', 'Work')] });
  bus.emit('usage:rateLimits', { w: read({ sevenDay: at(81, 65) }) });
  render(<UsageTab />);
  expect(cells()[0]).toEqual(['Account', 'Weekly', 'Read']);
});
