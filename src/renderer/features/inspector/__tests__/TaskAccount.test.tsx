// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { Account } from '@shared/accounts';
import type { ActivityInfo } from '@shared/activity';
import type { PlacedReading } from '@shared/leveledSettings';
import type { Task } from '@shared/types';
import { runInit } from '@renderer/platform';
import { accountsModule, levelReading } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { followConversations } from '@renderer/features/tasks';
import { TaskAccount } from '../TaskAccount';

const TASK = { id: 't1', projectId: 'p1', sessionHome: null } as Task;
const DEFAULT: Account = { id: 'default', name: 'Personal', configDir: null };
const WORK: Account = { id: 'two', name: 'Work', configDir: '/home/me/.claude-work' };

let accounts: Account[];
let reading: PlacedReading;
let readFails: boolean;
const set = vi.fn();
let tell: (channel: string, payload?: unknown) => void;

beforeEach(() => {
  levelReading.clear();
  useProjects.setState({ tasksByProject: { p1: [TASK] } });
  useRuntime.setState({ limitUsage: {} });
  accounts = [DEFAULT, WORK];
  readFails = false;
  reading = { own: null, inherited: { value: 'two', from: 'project' }, held: null, runsOn: null };
  const heard = new Map<string, (payload: unknown) => void>();
  tell = (channel, payload) => act(() => heard.get(channel)?.(payload));
  set.mockReset().mockReturnValue({ success: true });
  window.electronAPI = {
    on: ((channel: string, handler: (payload: unknown) => void) => {
      heard.set(channel, handler);
      return () => heard.delete(channel);
    }) as never,
    invoke: (async (channel: string, args: unknown) => {
      if (channel === 'accounts:list') return { success: true, data: accounts };
      if (channel === 'levels:get') {
        return readFails ? { success: false, error: 'no' } : { success: true, data: reading };
      }
      return set(channel, args);
    }) as never,
  } as unknown as typeof window.electronAPI;
});

const picker = () => screen.findByRole('combobox', { name: 'Account' });
/** What the row named `label` says. */
const row = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

function show() {
  const stop = runInit(accountsModule.init);
  onTestFinished(stop);
  return render(<TaskAccount task={TASK} />);
}

it('names the account it inherits with that one’s limits, and gives the task one of its own', async () => {
  useRuntime.setState({
    limitUsage: {
      two: {
        shown: { fiveHour: null, sevenDay: { usedPercentage: 12.4, resetsAt: 0 } },
        histories: {},
        paces: {},
      },
    } as never,
  });
  show();
  await picker();
  expect(row('Runs on')).toBe('Work');
  expect(row('Limits')).toBe('5-hour 0% · Weekly 12%');

  fireEvent.keyDown(await picker(), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Personal' }));
  expect(set).toHaveBeenCalledWith('levels:set', {
    key: 'account',
    scope: { scope: 'task', id: 't1' },
    value: 'default',
  });
  reading = { ...reading, own: 'default' };
  tell('levels:changed', { key: 'account' });
  await waitFor(() => expect(row('Runs on')).toBe('Personal'));
  expect(row('Limits')).toBe('No figures yet');
  expect((await picker()).textContent).toBe('Personal');
});

it('lists each account once, and Resets one of its own to what it inherits', async () => {
  reading = { ...reading, own: 'default' };
  show();
  fireEvent.keyDown(await picker(), { key: 'Enter' });
  const offered = await screen.findAllByRole('option');
  expect(offered.map((o) => o.textContent)).toEqual(['Personal', 'Work']);
  fireEvent.keyDown(offered[0]!, { key: 'Escape' });

  fireEvent.click(await screen.findByRole('button', { name: 'Reset Account' }));
  const scope = { scope: 'task', id: 't1' };
  expect(set).toHaveBeenLastCalledWith('levels:set', { key: 'account', scope, value: null });
  reading = { ...reading, own: null };
  tell('levels:changed', { key: 'account' });
  await waitFor(async () => expect((await picker()).textContent).toBe('Work'));
  expect(screen.queryByRole('button', { name: 'Reset Account' })).toBeNull();
});

it('calls the first account the main one until it is given a name', async () => {
  accounts = [{ ...DEFAULT, name: 'Default' }, WORK];
  reading = { ...reading, own: 'default' };
  show();
  await waitFor(() => expect(row('Runs on')).toBe('Main account'));
});

it('says that a conversation stays on its account, from the moment there is one', async () => {
  onTestFinished(followConversations());
  show();
  await picker();
  reading = { ...reading, held: { value: 'default', setsUnder: false } };
  act(() => useRuntime.setState({ taskActivity: { t1: { state: 'busy' } as ActivityInfo } }));
  await screen.findByText(/conversation is on this account and stays there/);
  expect(row('Runs on')).toBe('Personal');
  expect(screen.queryByRole('combobox')).toBeNull();
});

it('says where a running session is until it next starts, only where the levels say otherwise', async () => {
  show();
  await picker();
  expect(screen.queryByText(/until it next starts/)).toBeNull();
  reading = { ...reading, runsOn: 'default' };
  tell('levels:changed', { key: 'account' });
  await screen.findByText('Its session runs on Personal until it next starts.');
  expect(row('Runs on')).toBe('Personal');
  expect((await picker()).textContent).toBe('Work');
});

it('goes on choosing for the tasks under a main task whose conversation stays', async () => {
  reading = { ...reading, held: { value: 'default', setsUnder: true } };
  show();
  const under = await screen.findByRole('combobox', { name: 'Tasks under it start on' });
  expect(row('Runs on')).toBe('Personal');
  expect(screen.getByText(/conversation is on this account and stays there/)).toBeTruthy();
  fireEvent.keyDown(under, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Work' }));
  const scope = { scope: 'task', id: 't1' };
  expect(set).toHaveBeenCalledWith('levels:set', { key: 'account', scope, value: 'two' });
});

it('waits for no reading that failed', async () => {
  readFails = true;
  show();
  await waitFor(() => expect(row('Runs on')).toBe('Unknown'));
});
