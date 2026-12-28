import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PlacedReading } from '@shared/leveledSettings';
import type { Task } from '@shared/types';
import { confirmQueue, toast } from '@renderer/platform';
import { useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { moveConversation } from '../moveConversation';

/* The one place a person moves a conversation to another account: what it asks, and what it asks main for. */

const task = (id: string, parentTaskId: string | null = null) =>
  ({ id, projectId: 'p1', name: `task ${id}`, parentTaskId, archivedAt: null }) as Task;
const TASK = task('t1');
const asked = { taskId: 't1', accountId: 'work', from: 'default' };

let reading: PlacedReading;
const main = vi.fn();
const settle = () => new Promise((r) => setTimeout(r, 0));
/** Ask, and answer the confirm, if one comes, whose words it returns. */
async function moveTo(accountId: string, yes = true) {
  const done = moveConversation(TASK, accountId);
  await settle();
  const said = confirmQueue.pending();
  said?.settle({ confirmed: yes, checked: false });
  const result = await done;
  said?.close();
  return { said, result };
}

beforeEach(() => {
  reading = {
    own: null,
    inherited: { value: 'default', from: 'app' },
    held: { value: 'default', setsUnder: false },
    runsOn: null,
  };
  main.mockReset().mockReturnValue({ success: true, data: { outcome: 'there', on: 'work' } });
  installWindow(
    makeElectronApiMock({
      'levels:get': async () => ({ success: true, data: reading }),
      'levels:set': async (input: unknown) => main('levels:set', input),
      'task:moveConversation': async (input: unknown) => main('task:moveConversation', input),
    }),
  );
  useAccounts.setState({
    accounts: [
      { id: 'default', name: 'Personal', configDir: null },
      { id: 'work', name: 'Work', configDir: '/w' },
    ],
  });
  useProjects.setState({ tasksByProject: { p1: [TASK] } });
  useRuntime.setState({ taskActivity: {} });
});
afterEach(() => {
  vi.restoreAllMocks();
  resetWindow();
});

it('says whose admins may read the conversation and what stays, and moves on yes alone', async () => {
  const no = await moveTo('work', false);
  expect(no.said).toMatchObject({
    title: 'Move this conversation from Personal to Work?',
    confirmLabel: 'Move',
    // Enter, pressed by habit, sends nothing.
    focusCancel: true,
  });
  expect(no.said!.message).toMatch(/whole conversation will be sent on Work, whose .* admins/);
  expect(no.said!.message).toMatch(/Claude Code may ask you once more in the terminal/);
  expect(no.said!.message).toMatch(
    /memory, "always allow" .* Remote Control link stay with Personal/,
  );
  expect(no.said!.message).not.toMatch(/turn|Tasks under/);
  expect([no.result, main.mock.calls]).toEqual([false, []]);

  expect((await moveTo('work')).result).toBe(true);
  expect(main.mock.calls).toEqual([['task:moveConversation', asked]]);
});

it('says that a turn ends first, and that the move waits for it', async () => {
  const info = vi.spyOn(toast, 'info');
  useRuntime.setState({ taskActivity: { t1: { state: 'busy' } } });
  main.mockReturnValue({ success: true, data: { outcome: 'waits', on: 'default' } });
  expect((await moveTo('work')).said!.message).toMatch(/Claude finishes its turn first/);
  expect(info).toHaveBeenCalledWith("task t1 moves to Work when Claude's turn ends");
});

it('says when tasks under it follow, and not when they have a choice of their own', async () => {
  useProjects.setState({ tasksByProject: { p1: [TASK, task('t2', 't1')] } });
  reading = { ...reading, held: { value: 'default', setsUnder: true } };
  expect((await moveTo('work', false)).said!.message).toMatch(/Tasks under it .* start on Work/);
  reading = { ...reading, own: 'work' };
  expect((await moveTo('work', false)).said!.message).not.toMatch(/Tasks under it/);
});

it('asks nothing to stay where it is, which calls off a move that waits', async () => {
  const { said, result } = await moveTo('default');
  expect([said, result]).toEqual([null, true]);
  expect(main).toHaveBeenCalledWith('task:moveConversation', { ...asked, accountId: 'default' });
});

it('says so when it was too late to stay', async () => {
  const warning = vi.spyOn(toast, 'warning');
  main.mockReturnValue({ success: true, data: { outcome: 'tooLate', on: 'work' } });
  expect((await moveTo('default')).result).toBe(false);
  expect(warning).toHaveBeenCalledWith("task t1's conversation has already moved to Work");
});

it('is a plain choice of account where there is no conversation', async () => {
  reading = { ...reading, held: null };
  expect((await moveTo('work')).said).toBeNull();
  const scope = { scope: 'task', id: 't1' };
  expect(main.mock.calls).toEqual([['levels:set', { key: 'account', scope, value: 'work' }]]);
});

it('says why main refused', async () => {
  const failure = vi.spyOn(toast, 'failure');
  main.mockReturnValue({ success: false, error: 'Work already has files', code: 'CONFLICT' });
  expect((await moveTo('work')).result).toBe(false);
  expect(failure).toHaveBeenCalledWith(
    "task t1's conversation was not moved",
    expect.objectContaining({ message: 'Work already has files' }),
  );
});

it('names the first account as the interface does while it has no name of its own', async () => {
  const info = vi.spyOn(toast, 'info');
  const warning = vi.spyOn(toast, 'warning');
  const [first, work] = useAccounts.getState().accounts;
  useAccounts.setState({ accounts: [{ ...first!, name: 'Default' }, work!] });
  useProjects.setState({ tasksByProject: { p1: [TASK, task('t2', 't1')] } });
  const { said } = await moveTo('work', false);
  expect(said!.title).toBe('Move this conversation from Main account to Work?');
  expect(said!.message).toMatch(/stay with Main account/);

  reading = { ...reading, held: { value: 'work', setsUnder: true } };
  main.mockReturnValue({ success: true, data: { outcome: 'waits', on: 'work' } });
  const back = await moveTo('default');
  expect(back.said!.title).toBe('Move this conversation from Work to Main account?');
  expect(back.said!.message).toMatch(/sent on Main account, .* start on Main account next/);
  expect(info).toHaveBeenCalledWith("task t1 moves to Main account when Claude's turn ends");
  main.mockReturnValue({ success: true, data: { outcome: 'tooLate', on: 'default' } });
  await moveTo('work');
  expect(warning).toHaveBeenCalledWith("task t1's conversation has already moved to Main account");
});
