import { caught } from '@shared/caught';
import type { StorageKey } from '@renderer/platform';

/** The projects whose task lists are unfolded in the sidebar, by id; none
 *  when nothing is stored or what is stored is not a list. */
export const OPEN_PROJECTS: StorageKey<ReadonlySet<string>> = {
  // The name it was first stored under: a new one would drop every saved fold.
  name: 'expandedProjects',
  decode: (raw) => {
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return new Set(
        Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [],
      );
    } catch (err) {
      caught('openProjects.decode', err);
      return new Set();
    }
  },
  encode: (ids) => JSON.stringify([...ids]),
};
