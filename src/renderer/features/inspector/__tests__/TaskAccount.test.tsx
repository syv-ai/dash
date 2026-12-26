// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { Account } from '@shared/accounts';
import type { ActivityInfo } from '@shared/activity';
import type { PlacedReading } from '@shared/leveledSettings';
import type { Task } from '@shared/types';
import { confirmQueue, runInit } from '@renderer/platform';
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
  set.mockReset().mockReturnValue({ success: true, data: { outcome: 'there', on: 'two' } });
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
  const scope = { scope: 'task', id: 't1' };
  await waitFor(() =>
    expect(set).toHaveBeenCalledWith('levels:set', { key: 'account', scope, value: 'default' }),
  );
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

/** Pick `name` in the task's own picker. */
async function pick(name: string) {
  fireEvent.keyDown(await picker(), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name }));
}

it('moves the conversation to the account picked once the person agrees, from the moment there is one', async () => {
  onTestFinished(followConversations());
  show();
  await picker();
  reading = { ...reading, held: { value: 'default', setsUnder: false } };
  act(() => useRuntime.setState({ taskActivity: { t1: { state: 'busy' } as ActivityInfo } }));
  await waitFor(async () => expect((await picker()).textContent).toBe('Personal'));
  expect(row('Runs on')).toBe('Personal');
  // Nothing to go back to: the levels don't decide for a conversation.
  expect(screen.queryByRole('button', { name: 'Reset Account' })).toBeNull();

  await pick('Work');
  const asked = await waitFor(() => {
    const pending = confirmQueue.pending();
    expect(pending).toMatchObject({ title: 'Move this conversation from Personal to Work?' });
    return pending!;
  });
  expect(set).not.toHaveBeenCalled();
  asked.settle({ confirmed: true, checked: false });
  asked.close();
  await waitFor(() => expect(set).toHaveBeenCalledTimes(1));
  expect(set).toHaveBeenCalledWith('task:moveConversation', {
    taskId: 't1',
    accountId: 'two',
    from: 'default',
  });
});

it('takes a pick of the account the conversation is on, which calls a waiting move off', async () => {
  reading = { ...reading, held: { value: 'default', setsUnder: false } };
  show();
  await pick('Personal');
  await waitFor(() =>
    expect(set).toHaveBeenCalledWith('task:moveConversation', {
      taskId: 't1',
      accountId: 'default',
      from: 'default',
    }),
  );
  expect(confirmQueue.pending()).toBeNull();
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

it('chooses for the tasks under a main task apart from its own conversation', async () => {
  reading = { ...reading, held: { value: 'default', setsUnder: true } };
  show();
  const under = await screen.findByRole('combobox', { name: 'Tasks under it start on' });
  expect(row('Runs on')).toBe('Personal');
  expect((await picker()).textContent).toBe('Personal');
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
