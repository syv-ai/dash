import { accountName } from '@shared/accounts';
import type { Task } from '@shared/types';
import { setAccount } from '@renderer/features/tasks';
import { AccountField } from '@renderer/features/tasks/views';
import { limitFigures, useTaskAccount } from '@renderer/features/usage';
import { useResource } from '@renderer/platform';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { useRuntime } from '@renderer/state/runtime';
import { DetailItem, DetailList } from '@renderer/ui/blocks';
import { Skeleton } from '@renderer/ui/primitives';

const UNDER_LABEL = 'Tasks under it start on';

/**
 * The Claude account the task is on and its limits, then its own to choose,
 * or, once it has a conversation, why it stays. A main task goes on choosing
 * for the tasks under it.
 */
export function TaskAccount({ task }: { task: Task }) {
  const accounts = useAccounts((s) => s.accounts);
  const place = { scope: 'task', id: task.id } as const;
  const { data: level, status } = useResource(levelReading, { key: 'account', place });
  const isUnread = !level && status !== 'error';
  const accountId = useTaskAccount(task.id);
  const usage = useRuntime((s) => (accountId ? s.limitUsage[accountId] : undefined));
  const account = accounts.find((a) => a.id === accountId);
  const figures = limitFigures(usage?.shown);
  const pick = (id: string | null) => void setAccount(place, id);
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
      {/* Its place is the picker's, whichever it turns out to be. */}
      {isUnread && <Skeleton className="h-7.5" />}
      {level?.held && (
        <p className="min-h-7.5 type-caption">
          Its conversation is on this account and stays there.
        </p>
      )}
      {level && !level.held && <AccountField bare level={level} onPick={pick} />}
      {level?.runsOn && account && (
        <p className="type-caption">
          Its session runs on {accountName(account)} until it next starts.
        </p>
      )}
      {level?.held?.setsUnder && (
        <div className="grid gap-2 pt-1.5">
          <p className="type-label">{UNDER_LABEL}</p>
          <AccountField bare label={UNDER_LABEL} level={level} onPick={pick} />
        </div>
      )}
    </>
  );
}
