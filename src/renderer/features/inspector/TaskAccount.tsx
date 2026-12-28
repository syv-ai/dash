import { accountName } from '@shared/accounts';
import type { Task } from '@shared/types';
import { moveConversation, setAccount } from '@renderer/features/tasks';
import { AccountField, useAccountLevel } from '@renderer/features/tasks/views';
import { limitFigures, useTaskAccount } from '@renderer/features/usage';
import { useAccounts } from '@renderer/state/accounts';
import { useRuntime } from '@renderer/state/runtime';
import { DetailItem, DetailList } from '@renderer/ui/blocks';
import { Select, Skeleton } from '@renderer/ui/primitives';

const UNDER_LABEL = 'Tasks under it start on';

/**
 * The Claude account the task is on and its limits, then the one to pick for
 * it, which its conversation, if it has one, is moved to. A main task with a
 * conversation chooses for the tasks under it apart from that.
 */
export function TaskAccount({ task }: { task: Task }) {
  const accounts = useAccounts((s) => s.accounts);
  const place = { scope: 'task', id: task.id } as const;
  const level = useAccountLevel(place);
  const isUnread = level === undefined;
  const accountId = useTaskAccount(task.id);
  const usage = useRuntime((s) => (accountId ? s.limitUsage[accountId] : undefined));
  const account = accounts.find((a) => a.id === accountId);
  const figures = limitFigures(usage?.shown);
  const setOwn = (id: string | null) => void setAccount(place, id);
  const move = (id: string) => void moveConversation(task, id);
  return (
    <>
      <DetailList>
        <DetailItem label="Runs on">
          {account ? (
            accountName(account)
          ) : isUnread ? (
            <Skeleton className="h-3.5 w-24" />
          ) : (
            'Unknown'
          )}
        </DetailItem>
        <DetailItem label="Limits">
          {!account && isUnread ? (
            <Skeleton className="h-3.5 w-32" />
          ) : figures.length > 0 ? (
            figures.map((f) => f.text).join(' · ')
          ) : (
            'No figures yet'
          )}
        </DetailItem>
      </DetailList>
      {level?.held ? (
        <Select
          aria-label="Account"
          value={level.held.value}
          tellsRepick
          options={accounts.map((a) => ({ value: a.id, label: accountName(a) }))}
          onValueChange={move}
        />
      ) : (
        <AccountField bare level={level} onPick={(id) => (id === null ? setOwn(null) : move(id))} />
      )}
      {level?.runsOn && account && (
        <p className="type-caption">
          Its session runs on {accountName(account)} until it next starts.
        </p>
      )}
      {level?.held?.setsUnder && (
        <div className="grid gap-2 pt-1.5">
          <p className="type-label">{UNDER_LABEL}</p>
          <AccountField bare label={UNDER_LABEL} level={level} onPick={setOwn} />
        </div>
      )}
    </>
  );
}
