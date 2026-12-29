import type { MainSettings } from '@shared/mainSettings';
import { caught } from '@shared/caught';
import { request, snapshot, toast } from '@renderer/platform';
import { readKeptSettings } from './keptSettings';

/*
 * The settings main keeps, as this window shows them: main's, but for one the
 * person has just changed here, which shows at once and is main's own again when
 * main has answered. So an answer or another window's change on its way never
 * puts back an older value than the last one typed.
 */

type Key = keyof MainSettings;
type Show = (settings: Partial<MainSettings>) => void;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface MainSettingsLink {
  /** Main's, read as the page starts. Main applies them itself, so a failed read leaves only this window at the defaults. */
  load(): Promise<void>;
  /** Main's, as one changed. */
  receive(settings: MainSettings): void;
  /** Show a change made here, and ask main for it; what it was, and why, where main refuses. */
  change<K extends Key>(key: K, value: MainSettings[K]): void;
}

export function linkMainSettings(shown: () => MainSettings, show: Show): MainSettingsLink {
  let main = shown();
  /** The changes main has yet to answer, per setting. */
  const open = new Map<Key, number>();

  const showMain = () => {
    const current = shown();
    // One that is what it was keeps its reference: nothing renders, or acts on it, again.
    const changed = (Object.keys(main) as Key[]).filter(
      (key) => !open.get(key) && !same(main[key], current[key]),
    );
    if (changed.length > 0) show(Object.fromEntries(changed.map((key) => [key, main[key]])));
  };
  const receive = (settings: MainSettings) => {
    main = settings;
    showMain();
  };

  return {
    receive,
    async load() {
      try {
        const kept = readKeptSettings();
        // Not read is not none: main would take that as the answer.
        receive(await (kept ? request('settings:adopt', { kept }) : snapshot('settings:values')));
      } catch (err) {
        caught('settings.load', err, 'this window shows the defaults');
      }
    },
    change(key, value) {
      if (same(shown()[key], value)) return;
      show({ [key]: value });
      open.set(key, (open.get(key) ?? 0) + 1);
      void request('settings:change', { [key]: value })
        .then(() => {
          // Its word of it to every window may come after this answer.
          main = { ...main, [key]: value };
        })
        .catch((err: unknown) => toast.failure('The setting was not changed', err))
        .finally(() => {
          open.set(key, open.get(key)! - 1);
          showMain();
        });
    },
  };
}
