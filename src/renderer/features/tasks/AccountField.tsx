import { CircleUser } from 'lucide-react';
import { accountName } from '@shared/accounts';
import type { LevelPlace, PlacedReading } from '@shared/leveledSettings';
import { LEVEL_NAMES } from '@shared/settingLevels';
import { useResource } from '@renderer/platform';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { LevelField, type PickerWidth } from '@renderer/ui/blocks';

/**
 * The account a place sets and what it inherits. Undefined while it is read;
 * null where there is nothing to show: with one account there is no choice,
 * and a read that failed has none to offer.
 */
export function useAccountLevel(place: LevelPlace): PlacedReading | null | undefined {
  const hasChoice = useAccounts((s) => s.accounts.length > 1);
  const { data, status } = useResource(
    levelReading,
    hasChoice ? { key: 'account' as const, place } : null,
  );
  if (!hasChoice || (!data && status === 'error')) return null;
  return data;
}

/**
 * Which Claude account a place's sessions start on, by the name it has in
 * Settings. Nothing with one account.
 */
export function AccountField({
  level,
  own,
  label = 'Account',
  'aria-label': name,
  hint,
  width,
  bare,
  onPick,
}: {
  /** `useAccountLevel`'s. */
  level: PlacedReading | null | undefined;
  /** The value shown as its own, where a form holds it until it is saved. */
  own?: string | null;
  label?: string;
  /** The picker's name where the label is whose account it is, not "Account". */
  'aria-label'?: string;
  /** What it does, where the field is a row of its own. */
  hint?: string;
  width?: PickerWidth;
  bare?: boolean;
  onPick: (accountId: string | null) => void;
}) {
  const accounts = useAccounts((s) => s.accounts);
  if (level === null) return null;
  return (
    <LevelField
      label={label}
      aria-label={name}
      icon={CircleUser}
      width={width}
      options={accounts.map((a) => ({ value: a.id, label: accountName(a) }))}
      level={
        level && {
          own: own === undefined ? level.own : own,
          inherited: { value: level.inherited.value, from: LEVEL_NAMES[level.inherited.from] },
        }
      }
      hint={hint}
      bare={bare}
      onPick={onPick}
    />
  );
}
