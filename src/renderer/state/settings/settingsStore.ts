import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { sanitizeLinkSettings, type LinkSettings } from '@shared/links';
import { mainSettingDefaults, type MainSettings } from '@shared/mainSettings';
import { linkMainSettings } from './mainSettings';
import { type SettingsState, defaultSettings, SETTINGS_REGISTRY } from './settingsKeys';
import {
  bus,
  fanOutStorage,
  setToastPolicy,
  type StoreModule,
  type ToastPolicy,
} from '@renderer/platform';

/** The toasts the person muted in Settings, as `platform/toast` reads them. */
function toastPolicyFrom(s: Pick<SettingsState, 'updateNotificationsEnabled'>): ToastPolicy {
  return { updateNotifications: s.updateNotificationsEnabled };
}

/** A new value, or a function of the current one. */
type Updater<T> = T | ((prev: T) => T);

/** One setter per settings field: setTheme(v), setShowTaskTokens((v) => !v), … */
type GeneratedSetters = {
  [K in keyof SettingsState as `set${Capitalize<string & K>}`]: (
    value: Updater<SettingsState[K]>,
  ) => void;
};

interface SpecialActions {
  /** Takes a value or a mutator from `@shared/links`; stores the result sanitised. */
  setLinks: (value: Updater<LinkSettings>) => void;
}

type SettingsActions = Omit<GeneratedSetters, keyof SpecialActions> & SpecialActions;

// No setting holds a function, so a function is always an updater.
const apply = <T>(value: Updater<T>, prev: T): T =>
  typeof value === 'function' ? (value as (p: T) => T)(prev) : value;

const MAIN_KEYS = Object.keys(mainSettingDefaults(false)) as (keyof MainSettings)[];

export type SettingsStore = SettingsState & SettingsActions;

export const useSettings = create<SettingsStore>()(
  persist(
    (set, get) => {
      const setterOf = (field: string) => `set${field[0]!.toUpperCase()}${field.slice(1)}`;
      const own = SETTINGS_REGISTRY.map((e) => [
        setterOf(e.field),
        (value: Updater<unknown>) =>
          set((s) => ({ [e.field]: apply(value, s[e.field]) }) as Partial<SettingsState>),
      ]);
      const mains = MAIN_KEYS.map((key) => [
        setterOf(key),
        (value: Updater<unknown>) => mainSettings.change(key, apply(value, get()[key]) as never),
      ]);
      // setLinks below overrides its generated version.
      const generated = Object.fromEntries([...own, ...mains]) as unknown as GeneratedSetters;

      return {
        ...defaultSettings(),
        ...generated,
        setLinks: (value) =>
          mainSettings.change('links', sanitizeLinkSettings(apply(value, get().links))),
      };
    },
    {
      name: 'settings',
      storage: fanOutStorage<SettingsState>(SETTINGS_REGISTRY),
      // Hydrated by `settingsModule`, not on import (the init contract, rule 7).
      skipHydration: true,
    },
  ),
);

const mainOf = (s: SettingsState) =>
  Object.fromEntries(MAIN_KEYS.map((key) => [key, s[key]])) as unknown as MainSettings;

const mainSettings = linkMainSettings(
  () => mainOf(useSettings.getState()),
  (settings) => useSettings.setState(settings),
);

/** Main's settings into the store, before anything boots: what a module starts with depends on them. */
export const loadMainSettings = (): Promise<void> => mainSettings.load();

/**
 * Brings the stored settings in. Nothing may set a setting before it runs
 * (the write would persist a default over the stored value), and nothing
 * before it in the boot order toasts. Then the toasts the person muted stay
 * muted (`platform/toast` asks here).
 */
export const settingsModule: StoreModule = {
  name: 'settings',
  after: ['platform'],
  init({ add }) {
    // Synchronous: the storage is, so the first render sees the stored settings.
    void useSettings.persist.rehydrate();
    add(bus.on('settings:values', mainSettings.receive));
    setToastPolicy(() => toastPolicyFrom(useSettings.getState()));
    add(() => setToastPolicy(null));
  },
};
