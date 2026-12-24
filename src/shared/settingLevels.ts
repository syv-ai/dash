/** Where a setting with levels can be set, the narrowest first. */
export type SettingLevel = 'task' | 'project' | 'app';

/** A setting's value at each level; a level that sets none (undefined, null) inherits. */
export interface LevelValues<T> {
  task?: T | null;
  project?: T | null;
  /** The widest level, so it always has one. */
  app: T;
}

/** The value a setting takes and the level it comes from: the narrowest that sets one. */
export function resolveLevels<T>(values: LevelValues<T>): { value: T; from: SettingLevel } {
  const { task, project, app } = values;
  if (task !== undefined && task !== null) return { value: task, from: 'task' };
  if (project !== undefined && project !== null) return { value: project, from: 'project' };
  return { value: app, from: 'app' };
}
