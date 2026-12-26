/** Where a setting with levels can be set, the narrowest first. */
export const SETTING_LEVELS = ['task', 'mainTask', 'project', 'app'] as const;
export type SettingLevel = (typeof SETTING_LEVELS)[number];

/** A level as text names it: "from the project". */
export const LEVEL_NAMES: Readonly<Record<SettingLevel, string>> = {
  task: 'task',
  mainTask: 'main task',
  project: 'project',
  app: 'app',
};

/** A setting's value at each level; a level that sets none (undefined, null) inherits. */
export interface LevelValues<T> {
  task?: T | null;
  /** The value the main task the task is under has as a task. */
  mainTask?: T | null;
  project?: T | null;
  /** The widest level, so it always has one. */
  app: T;
}

/** The value a setting takes and the level it comes from: the narrowest that sets one. */
export function resolveLevels<T>(values: LevelValues<T>): { value: T; from: SettingLevel } {
  for (const from of SETTING_LEVELS) {
    const value = values[from];
    if (value !== undefined && value !== null) return { value, from };
  }
  return { value: values.app, from: 'app' };
}
