import type { LeveledSetting, LevelPlace, LevelScope, Placement } from '@shared/leveledSettings';
import { levelsContract } from '@shared/ipc/contracts';
import { readLevel } from '@main/services/levels';
import { chooseAccount, placedAccount } from '@main/services/tasks';
import { implement } from './implement';

/** Each setting's owner, which knows what may be set where, and what ties a place to a value. */
const OWNERS: Record<
  LeveledSetting,
  {
    set: (scope: LevelScope, value: string | null) => Promise<void>;
    placed: (place: LevelPlace) => Placement;
  }
> = {
  account: { set: chooseAccount, placed: placedAccount },
};

export function registerLevelsIpc(): void {
  implement(levelsContract, {
    'levels:get': (_event, { key, place }) => ({
      ...readLevel(key, place),
      ...OWNERS[key].placed(place),
    }),
    'levels:set': (_event, { key, scope, value }) => OWNERS[key].set(scope, value),
  });
}
