import { accountName, type Account } from '@shared/accounts';
import { choosesForUnder, type PlacedReading } from '@shared/leveledSettings';
import { tasksUnder } from '@shared/mainTask';
import type { Task } from '@shared/types';
import { confirm, request, toast, type ConfirmOptions } from '@renderer/platform';
import { useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { setAccount } from './setAccount';

/** What moving a task's conversation asks first: Claude Code may not ask itself, so this says it all. */
function moveQuestion(
  task: Task,
  { own, held }: PlacedReading,
  from: Account,
  to: Account,
): ConfirmOptions {
  const [leaves, joins] = [accountName(from), accountName(to)];
  const state = useRuntime.getState().taskActivity[task.id]?.state;
  const isMidTurn = state === 'busy' || state === 'waiting';
  const siblings = useProjects.getState().tasksByProject[task.projectId] ?? [];
  const isInherited =
    held !== null && !choosesForUnder(own, held) && tasksUnder(siblings, task.id).length > 0;
  return {
    title: `Move this conversation from ${leaves} to ${joins}?`,
    message: [
      `The whole conversation will be sent on ${joins}, whose organisation's admins may be able to read it.`,
      'Claude Code may ask you once more in the terminal.',
      `Project memory, "always allow" answers and the Remote Control link stay with ${leaves}.`,
      ...(isMidTurn ? ['Claude finishes its turn first.'] : []),
      ...(isInherited ? [`Tasks under it that follow its account start on ${joins} next.`] : []),
    ].join(' '),
    confirmLabel: 'Move',
    focusCancel: true,
  };
}

/**
 * Put the task on another account, its conversation with it, once the person
 * has agreed to that; one without a conversation just gets the account. Asked
 * for the account it is on, a move under way or waiting is called off if there is
 * time. False when it will not be on that account, which has been said unless they said no.
 */
export async function moveConversation(task: Task, accountId: string): Promise<boolean> {
  try {
    const place = { scope: 'task', id: task.id } as const;
    const reading = await request('levels:get', { key: 'account', place });
    if (!reading.held) return await setAccount(place, accountId);
    const { accounts } = useAccounts.getState();
    const [from, to] = [reading.held.value, accountId].map((id) =>
      accounts.find((a) => a.id === id),
    );
    if (!from || !to) throw new Error('That account is no longer in Dash.');
    if (from !== to && !(await confirm(moveQuestion(task, reading, from, to)))) return false;
    const { outcome, on } = await request('task:moveConversation', {
      taskId: task.id,
      accountId,
      from: from.id,
    });
    if (outcome === 'waits') {
      toast.info(`${task.name} moves to ${accountName(to)} when Claude's turn ends`);
    }
    if (outcome === 'tooLate') {
      const now = accounts.find((a) => a.id === on);
      toast.warning(
        `${task.name}'s conversation has already moved to ${now ? accountName(now) : 'another account'}`,
      );
    }
    return outcome === 'there' || outcome === 'waits';
  } catch (err) {
    toast.failure(`${task.name}'s conversation was not moved`, err);
    return false;
  }
}
