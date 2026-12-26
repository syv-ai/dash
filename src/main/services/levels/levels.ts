import {
  LEVELED_SETTINGS,
  type LeveledSetting,
  type LevelPlace,
  type LevelReading,
  type LevelScope,
} from '@shared/leveledSettings';
import { mainTaskOf } from '@shared/mainTask';
import { resolveLevels, type LevelValues, type SettingLevel } from '@shared/settingLevels';
import { databaseService } from '@main/db';
import { broadcast } from '@main/utils/broadcast';

// The settings kept at several levels: main owns every level's value, the app's
// too, as an account has to be known before there is a window to ask.

/** Every level's value as `place` sees it. One that names nothing Dash has sees the app's. */
function valuesAt(key: LeveledSetting, place: LevelPlace): LevelValues<string> {
  const own = (scope: LevelScope) => databaseService.getLevelValue(key, scope);
  const app = own({ scope: 'app' }) ?? LEVELED_SETTINGS[key].appDefault;
  switch (place.scope) {
    case 'app':
      return { app };
    case 'project':
      return { project: own(place), app };
    case 'newTask':
      return {
        mainTask: place.mainTaskId && own({ scope: 'task', id: place.mainTaskId }),
        project: own({ scope: 'project', id: place.projectId }),
        app,
      };
    case 'task': {
      const task = databaseService.getTask(place.id);
      if (!task) return { app };
      const main = task.parentTaskId
        ? mainTaskOf(databaseService.getTasks(task.projectId), task.id)
        : undefined;
      return {
        task: own(place),
        mainTask: main && own({ scope: 'task', id: main.id }),
        project: own({ scope: 'project', id: task.projectId }),
        app,
      };
    }
  }
}

/** The value `place` takes, and the level it comes from: the nearest that sets one. */
export function levelValue(
  key: LeveledSetting,
  place: LevelPlace,
): { value: string; from: SettingLevel } {
  return resolveLevels(valuesAt(key, place));
}

/** What `place` sets itself, and what it would get if it set nothing. */
export function readLevel(key: LeveledSetting, place: LevelPlace): LevelReading {
  const values = valuesAt(key, place);
  const own = place.scope === 'newTask' ? null : databaseService.getLevelValue(key, place);
  const above =
    place.scope === 'app'
      ? { app: LEVELED_SETTINGS[key].appDefault }
      : place.scope === 'project'
        ? { app: values.app }
        : { ...values, task: null };
  return { own, inherited: resolveLevels<string>(above) };
}

/** Set `scope`'s own value; null leaves it to the wider levels. */
export function setLevel(key: LeveledSetting, scope: LevelScope, value: string | null): void {
  databaseService.setLevelValue(key, scope, value);
  tellLevelChanged(key);
}

/** For a value written together with something else, by the database's own method. */
export function tellLevelChanged(key: LeveledSetting): void {
  broadcast('levels:changed', { key });
}
