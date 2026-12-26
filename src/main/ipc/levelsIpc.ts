import type { HeldValue, LeveledSetting, LevelPlace, LevelScope } from '@shared/leveledSettings';
import { levelsContract } from '@shared/ipc/contracts';
import { readLevel } from '@main/services/levels';
import { chooseAccount, heldAccount } from '@main/services/tasks';
import { implement } from './implement';

/** Each setting's owner, which knows what may be set where, and what a place is held to. */
const OWNERS: Record<
  LeveledSetting,
  {
    set: (scope: LevelScope, value: string | null) => Promise<void>;
    held: (place: LevelPlace) => HeldValue | null;
  }
> = {
  account: { set: chooseAccount, held: heldAccount },
};

export function registerLevelsIpc(): void {
  implement(levelsContract, {
    'levels:get': (_event, { key, place }) => ({
      ...readLevel(key, place),
      held: OWNERS[key].held(place),
    }),
    'levels:set': (_event, { key, scope, value }) => OWNERS[key].set(scope, value),
  });
}
