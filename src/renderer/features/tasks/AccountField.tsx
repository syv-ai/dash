import { CircleUser } from 'lucide-react';
import type { LevelPlace, PlacedReading } from '@shared/leveledSettings';
import { LEVEL_NAMES } from '@shared/settingLevels';
import { useResource } from '@renderer/platform';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { LevelField, type PickerWidth } from '@renderer/ui/blocks';

/** The account a place sets and what it inherits; undefined with one account, where there is nothing to choose, and until it is read. */
export function useAccountLevel(place: LevelPlace): PlacedReading | undefined {
  const hasChoice = useAccounts((s) => s.accounts.length > 1);
  return useResource(levelReading, hasChoice ? { key: 'account' as const, place } : null).data;
}

/**
 * Which Claude account a place's sessions start on, by the name it has in
 * Settings. Nothing with one account.
 */
export function AccountField({
  level,
  own,
  inherits = true,
  label = 'Account',
  hint,
  width,
  bare,
  onPick,
}: {
  level: PlacedReading | undefined;
  /** The value shown as its own, where a form holds it until it is saved. */
  own?: string | null;
  /** False at the app's level, which has none above it. */
  inherits?: boolean;
  label?: string;
  /** What it does, where the field is a row of its own. */
  hint?: string;
  width?: PickerWidth;
  bare?: boolean;
  onPick: (accountId: string | null) => void;
}) {
  const accounts = useAccounts((s) => s.accounts);
  if (!level) return null;
  const { value, from } = level.inherited;
  return (
    <LevelField
      label={label}
      icon={CircleUser}
      width={width}
      options={accounts.map((a) => ({ value: a.id, label: a.name }))}
      own={own === undefined ? level.own : own}
      inherited={inherits ? { value, from: LEVEL_NAMES[from] } : undefined}
      hint={hint}
      bare={bare}
      onPick={onPick}
    />
  );
}
