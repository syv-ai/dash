import type { Task } from '@shared/types';
import { setAccount } from '@renderer/features/tasks';
import { AccountField, useAccountLevel } from '@renderer/features/tasks/views';
import { useAccounts } from '@renderer/state/accounts';
import { DetailSection } from '@renderer/ui/blocks';

const UNDER_LABEL = 'Tasks under it start on';

/**
 * The Claude account the task is on: said, with why it stays there, once it
 * has a conversation, and its own to choose until then. A main task goes on
 * choosing for the tasks under it. Nothing with one account.
 */
export function TaskAccount({ task }: { task: Task }) {
  const accounts = useAccounts((s) => s.accounts);
  const place = { scope: 'task', id: task.id } as const;
  const level = useAccountLevel(place);
  if (!level) return null;
  const { held, runsOn } = level;
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name;
  const pick = (id: string | null) => void setAccount(place, id);
  return (
    <DetailSection title="Account">
      {held ? (
        <>
          <p className="type-body wrap-anywhere">{nameOf(held.value)}</p>
          <p className="type-caption">
            Its conversation is on this account and stays there, whatever the project or the app
            says now.
          </p>
          {held.setsUnder && (
            <div className="grid gap-2 pt-3">
              <p className="type-label">{UNDER_LABEL}</p>
              <AccountField bare label={UNDER_LABEL} level={level} onPick={pick} />
            </div>
          )}
        </>
      ) : (
        <>
          <AccountField bare level={level} onPick={pick} />
          {runsOn && (
            <p className="type-caption">
              Its session runs on {nameOf(runsOn)} until it next starts.
            </p>
          )}
        </>
      )}
    </DetailSection>
  );
}
