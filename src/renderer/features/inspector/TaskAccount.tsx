import type { Task } from '@shared/types';
import { setAccount } from '@renderer/features/tasks';
import { AccountField, useAccountLevel } from '@renderer/features/tasks/views';
import { useAccounts } from '@renderer/state/accounts';
import { DetailSection } from '@renderer/ui/blocks';

/**
 * The Claude account the task is on: said, with why it stays there, once it
 * has a conversation, and its own to choose until then. Nothing with one account.
 */
export function TaskAccount({ task }: { task: Task }) {
  const accounts = useAccounts((s) => s.accounts);
  const place = { scope: 'task', id: task.id } as const;
  const level = useAccountLevel(place);
  if (!level) return null;
  const home = accounts.find((a) => a.id === level.held);
  return (
    <DetailSection title="Account">
      {home ? (
        <>
          <p className="type-body wrap-anywhere">{home.name}</p>
          <p className="type-caption">
            Its conversation is on this account and stays there, whatever the project or the app
            says now.
          </p>
        </>
      ) : (
        <AccountField bare level={level} onPick={(id) => void setAccount(place, id)} />
      )}
    </DetailSection>
  );
}
