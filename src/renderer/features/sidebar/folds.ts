import { caught } from '@shared/caught';
import type { StorageKey } from '@renderer/platform';

/** A stored set of ids; none when nothing is stored or what is stored is not a list. */
const idSet = (name: string): StorageKey<ReadonlySet<string>> => ({
  name,
  decode: (raw) => {
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return new Set(
        Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [],
      );
    } catch (err) {
      caught('sidebarFolds.decode', err);
      return new Set();
    }
  },
  encode: (ids) => JSON.stringify([...ids]),
});

/** The projects whose task lists are unfolded in the sidebar, by id. The name
 *  is the one it was first stored under: a new one would drop every saved fold. */
export const OPEN_PROJECTS = idSet('expandedProjects');

/** The main tasks folded in the sidebar, by id: one never folded is open, so
 *  the tasks under it show at once. */
export const FOLDED_MAIN_TASKS = idSet('foldedMainTasks');
