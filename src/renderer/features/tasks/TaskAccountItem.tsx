import { CircleUser } from 'lucide-react';
import { accountName } from '@shared/accounts';
import type { Task } from '@shared/types';
import { limitFigures, useTaskAccount } from '@renderer/features/usage';
import { useAccounts } from '@renderer/state/accounts';
import { useRuntime } from '@renderer/state/runtime';
import { useAccountLevel } from './AccountField';
import type { TaskMenuParts } from './menuParts';
import { setAccount } from './setAccount';

/** A task menu's account: the one it is on by name, and every one in a submenu to pick from. Nothing with one account. */
export function TaskAccountItem({ task, parts }: { task: Task; parts: TaskMenuParts }) {
  const { Sub, SubTrigger, SubContent, RadioGroup, RadioItem } = parts;
  const accounts = useAccounts((s) => s.accounts);
  const usage = useRuntime((s) => s.limitUsage);
  const place = { scope: 'task', id: task.id } as const;
  const level = useAccountLevel(place);
  const currentId = useTaskAccount(task.id);
  if (accounts.length < 2) return null;
  const current = accounts.find((a) => a.id === currentId);
  // Main refuses to move a conversation, and until it is read there may be one.
  const canMove = !!level && !level.held;
  return (
    <Sub>
      <SubTrigger>
        <CircleUser size={13} strokeWidth={1.8} />
        Account
        <span className="ml-auto max-w-32 truncate pl-4 type-caption">
          {current && accountName(current)}
        </span>
      </SubTrigger>
      <SubContent className="max-w-72">
        <RadioGroup value={currentId} onValueChange={(id) => canMove && void setAccount(place, id)}>
          {accounts.map((account) => (
            <RadioItem
              key={account.id}
              value={account.id}
              disabled={!canMove && account.id !== currentId}
              detail={
                limitFigures(usage[account.id]?.shown).find((f) => f.key === 'sevenDay')?.text ?? ''
              }
            >
              <span className="truncate">{accountName(account)}</span>
            </RadioItem>
          ))}
        </RadioGroup>
        {level?.held && (
          <p className="px-3 pt-1.5 pb-1 type-caption">
            It has a conversation, which stays on its account.
          </p>
        )}
      </SubContent>
    </Sub>
  );
}
