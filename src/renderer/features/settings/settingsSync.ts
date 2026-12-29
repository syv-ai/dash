/**
 * Auto-update, which main keeps in a file of its own, as the updater starts before
 * the database: read first, and a local toggle made before that read lands wins and
 * is pushed once (`createMainBackedSetting`, race #4).
 */
import { caught } from '@shared/caught';
import { ipc, onSelect, request, type Unsubscribe } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

type Settings = ReturnType<typeof useSettings.getState>;

interface MainBackedSetting<T> {
  /** Main's value; undefined when it has none. */
  read: () => Promise<T | undefined>;
  write: (value: T) => void;
  select: (s: Settings) => T;
  /** Put main's value in the store. */
  apply: (value: T) => void;
}

/**
 * A setting main owns. Nothing is pushed until main's value is read (or the
 * read fails); a change made here meanwhile wins and is pushed once.
 */
function createMainBackedSetting<T>({
  read,
  write,
  select,
  apply,
}: MainBackedSetting<T>): Unsubscribe {
  let hydrated = false;
  let dirty = false;
  let applying = false;
  let stopped = false;
  const off = onSelect(useSettings, select, (value) => {
    if (applying) return;
    if (hydrated) write(value);
    else dirty = true;
  });
  const readOrNone = read().catch((error: unknown) => {
    // Main could not say: carry on as if it has none, so changes here still reach it.
    caught('settings.read', error, 'a main-backed setting was not read');
    return undefined;
  });
  void readOrNone.then((stored) => {
    if (stopped) return;
    hydrated = true;
    if (dirty) {
      write(select(useSettings.getState()));
      return;
    }
    if (stored === undefined) return;
    applying = true;
    try {
      apply(stored);
    } finally {
      applying = false;
    }
  });
  return () => {
    stopped = true;
    off();
  };
}

/** Auto-update: main's file is the source of truth. */
export function syncAutoUpdate(): Unsubscribe {
  return createMainBackedSetting<boolean>({
    read: () => request('autoUpdate:getEnabled'),
    write: (value) => void ipc().invoke('autoUpdate:setEnabled', value),
    select: (s) => s.autoUpdateEnabled,
    apply: (value) => useSettings.getState().setAutoUpdateEnabled(value),
  });
}
