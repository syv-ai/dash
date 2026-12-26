// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Account } from '@shared/accounts';
import type { ActivityInfo } from '@shared/activity';
import type { PlacedReading } from '@shared/leveledSettings';
import type { Task } from '@shared/types';
import { runInit } from '@renderer/platform';
import { accountsModule, levelReading } from '@renderer/state/accounts';
import { useRuntime } from '@renderer/state/runtime';
import { followConversations } from '@renderer/features/tasks';
import { TaskAccount } from '../TaskAccount';

const TASK = { id: 't1' } as Task;
const DEFAULT: Account = { id: 'default', name: 'Default', configDir: null };
const WORK: Account = { id: 'two', name: 'Work', configDir: '/home/me/.claude-work' };

let accounts: Account[];
let reading: PlacedReading;
const set = vi.fn();
let tell: (channel: string, payload?: unknown) => void;

beforeEach(() => {
  levelReading.clear();
  accounts = [DEFAULT, WORK];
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
      if (channel === 'levels:get') return { success: true, data: reading };
      return set(channel, args);
    }) as never,
  } as unknown as typeof window.electronAPI;
});

const picker = () => screen.findByRole('combobox', { name: 'Account' });

it('names what the task inherits, and from where, and gives it one of its own', async () => {
  const stop = runInit(accountsModule.init);
  render(<TaskAccount task={TASK} />);
  expect((await picker()).textContent).toBe('Work, from the project');

  fireEvent.keyDown(await picker(), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Default' }));
  const place = { scope: 'task', id: 't1' };
  expect(set).toHaveBeenCalledWith('levels:set', {
    key: 'account',
    scope: place,
    value: 'default',
  });
  reading = { ...reading, own: 'default' };
  tell('levels:changed', { key: 'account' });
  await waitFor(async () => expect((await picker()).textContent).toBe('Default'));

  fireEvent.keyDown(await picker(), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Work, from the project' }));
  expect(set).toHaveBeenLastCalledWith('levels:set', { key: 'account', scope: place, value: null });
  stop();
});

it('says that a conversation stays on its account, from the moment there is one', async () => {
  const stop = runInit(accountsModule.init);
  const forget = followConversations();
  render(<TaskAccount task={TASK} />);
  await picker();
  reading = { ...reading, held: { value: 'default', setsUnder: false } };
  act(() => useRuntime.setState({ taskActivity: { t1: { state: 'busy' } as ActivityInfo } }));
  await screen.findByText(/conversation is on this account and stays there/);
  expect(screen.getByText('Default')).toBeTruthy();
  expect(screen.queryByRole('combobox')).toBeNull();
  forget();
  stop();
});

it('says where a running session is until it next starts, only where the levels say otherwise', async () => {
  const stop = runInit(accountsModule.init);
  render(<TaskAccount task={TASK} />);
  await picker();
  expect(screen.queryByText(/until it next starts/)).toBeNull();
  reading = { ...reading, runsOn: 'default' };
  tell('levels:changed', { key: 'account' });
  await screen.findByText('Its session runs on Default until it next starts.');
  expect((await picker()).textContent).toBe('Work, from the project');
  stop();
});

it('goes on choosing for the tasks under a main task whose conversation stays', async () => {
  const stop = runInit(accountsModule.init);
  reading = { ...reading, held: { value: 'default', setsUnder: true } };
  render(<TaskAccount task={TASK} />);
  const under = await screen.findByRole('combobox', { name: 'Tasks under it start on' });
  expect(screen.getByText('Default')).toBeTruthy();
  expect(screen.getByText(/conversation is on this account and stays there/)).toBeTruthy();
  fireEvent.keyDown(under, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Work' }));
  const scope = { scope: 'task', id: 't1' };
  expect(set).toHaveBeenCalledWith('levels:set', { key: 'account', scope, value: 'two' });
  stop();
});

it('shows nothing with one account', async () => {
  accounts = [DEFAULT];
  const stop = runInit(accountsModule.init);
  const { container } = render(<TaskAccount task={TASK} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(container.innerHTML).toBe('');
  stop();
});
