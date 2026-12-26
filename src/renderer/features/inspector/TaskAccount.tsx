import type { Task } from '@shared/types';
import { setAccount } from '@renderer/features/tasks';
import { AccountField, useAccountLevel } from '@renderer/features/tasks/views';
import { useAccounts } from '@renderer/state/accounts';
import { DetailSection } from '@renderer/ui/blocks';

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
  const { held } = level;
  const pick = (id: string | null) => void setAccount(place, id);
  return (
    <DetailSection title="Account">
      {held ? (
        <>
          <p className="type-body wrap-anywhere">
            {accounts.find((a) => a.id === held.value)?.name}
          </p>
          <p className="type-caption">
            Its conversation is on this account and stays there, whatever the project or the app
            says now.
          </p>
          {held.setsUnder && (
            <>
              <AccountField bare label="Tasks under it start on" level={level} onPick={pick} />
              <p className="type-caption">
                This choice is for the tasks under it, not for this one.
              </p>
            </>
          )}
        </>
      ) : (
        <AccountField bare level={level} onPick={pick} />
      )}
    </DetailSection>
  );
}
