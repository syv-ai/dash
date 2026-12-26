import { accountName, type Account } from '@shared/accounts';
import type { LevelReading } from '@shared/leveledSettings';
import type { SettingLevel } from '@shared/settingLevels';
import { limitFigures } from '@renderer/features/usage';
import { useRuntime } from '@renderer/state/runtime';
import { Field } from '@renderer/ui/blocks';
import { ChoiceCards, TruncatedText } from '@renderer/ui/components';

/** Whose choice the inherited account is, as its card says it. */
const CHOSEN_BY: Record<SettingLevel, string | undefined> = {
  app: 'Where new tasks start',
  project: "The project's account",
  mainTask: "The main task's account",
  task: undefined,
};

/** New task's account, a card each: the one picked, else the one it inherits. */
export function AccountChoice({
  accounts,
  value,
  inherited,
  onPick,
}: {
  accounts: readonly Account[];
  /** Undefined until what it inherits is read. */
  value: string | undefined;
  inherited: LevelReading['inherited'] | undefined;
  onPick: (accountId: string) => void;
}) {
  const usage = useRuntime((s) => s.limitUsage);
  return (
    <Field
      group
      label="Account"
      hint="The Claude account its session runs on. You can move the task to another later, from its menu or Details."
    >
      <ChoiceCards
        aria-label="Account"
        value={value}
        onPick={onPick}
        options={accounts.map((account) => {
          const figures = limitFigures(usage[account.id]?.shown);
          return {
            value: account.id,
            title: <TruncatedText text={accountName(account)} />,
            detail: account.id === inherited?.value ? CHOSEN_BY[inherited.from] : undefined,
            aside: figures.length > 0 ? figures.map((f) => f.text) : ['No figures yet'],
          };
        })}
      />
    </Field>
  );
}
