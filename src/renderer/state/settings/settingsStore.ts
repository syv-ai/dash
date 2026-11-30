import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  addScheme,
  forgetFileType,
  forgetScheme,
  rememberFileType,
  rememberScheme,
  removeScheme,
  type LinkSettings,
} from '@shared/links';
import { type SettingsState, defaultSettings, SETTINGS_REGISTRY } from './settingsKeys';
import {
  fanOutStorage,
  setToastPolicy,
  type StoreModule,
  type ToastPolicy,
} from '@renderer/platform';

/** The toasts the person muted in Settings, as `platform/toast` reads them. */
function toastPolicyFrom(s: Pick<SettingsState, 'updateNotificationsEnabled'>): ToastPolicy {
  return { updateNotifications: s.updateNotificationsEnabled };
}

/** One plain value-setter per settings field: setTheme(v), setShowTaskTokens(v), … */
type ValueSetters = {
  [K in keyof SettingsState as `set${Capitalize<string & K>}`]: (value: SettingsState[K]) => void;
};

/** Fields whose setter also accepts a functional updater (defined explicitly below). */
interface UpdaterActions {
  setPreferredIDE: (value: string | ((prev: string) => string)) => void;
  setRotationExclusions: (value: Set<string> | ((prev: Set<string>) => Set<string>)) => void;
  setUnseenTaskIds: (value: Set<string> | ((prev: Set<string>) => Set<string>)) => void;
}

/** Changes to `links`, each through its shared mutator, so the store never holds what main would refuse. */
interface LinkActions {
  addLinkScheme: (scheme: string) => void;
  removeLinkScheme: (scheme: string) => void;
  rememberLinkScheme: (scheme: string) => void;
  forgetLinkScheme: (scheme: string) => void;
  rememberLinkFileType: (ext: string) => void;
  forgetLinkFileType: (ext: string) => void;
}

type SettingsActions = Omit<ValueSetters, keyof UpdaterActions> & UpdaterActions & LinkActions;

export type SettingsStore = SettingsState & SettingsActions;

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => {
      // The three updater-capable actions below override their generated versions.
      const valueSetters = Object.fromEntries(
        SETTINGS_REGISTRY.map((e) => [
          `set${e.field[0]!.toUpperCase()}${e.field.slice(1)}`,
          (value: unknown) => set({ [e.field]: value } as Partial<SettingsState>),
        ]),
      ) as unknown as ValueSetters;
      const updateLinks = (change: (links: LinkSettings) => LinkSettings) =>
        set((s) => ({ links: change(s.links) }));

      return {
        ...defaultSettings(),
        ...valueSetters,
        setPreferredIDE: (value) =>
          set((s) => ({
            preferredIDE: typeof value === 'function' ? value(s.preferredIDE) : value,
          })),
        setRotationExclusions: (value) =>
          set((s) => ({
            rotationExclusions: typeof value === 'function' ? value(s.rotationExclusions) : value,
          })),
        setUnseenTaskIds: (value) =>
          set((s) => ({
            unseenTaskIds: typeof value === 'function' ? value(s.unseenTaskIds) : value,
          })),
        addLinkScheme: (scheme) => updateLinks((l) => addScheme(l, scheme)),
        removeLinkScheme: (scheme) => updateLinks((l) => removeScheme(l, scheme)),
        rememberLinkScheme: (scheme) => updateLinks((l) => rememberScheme(l, scheme)),
        forgetLinkScheme: (scheme) => updateLinks((l) => forgetScheme(l, scheme)),
        rememberLinkFileType: (ext) => updateLinks((l) => rememberFileType(l, ext)),
        forgetLinkFileType: (ext) => updateLinks((l) => forgetFileType(l, ext)),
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

/**
 * Brings the stored settings in: the one-off migrations, then the hydration.
 * Nothing may set a setting before it runs (the write would persist a default
 * over the stored value), and nothing before it in the boot order toasts.
 * Then the toasts the person muted stay muted (`platform/toast` asks here).
 */
export const settingsModule: StoreModule = {
  name: 'settings',
  after: ['platform'],
  init({ add }) {
    // Synchronous: the storage is, so the first render sees the stored settings.
    void useSettings.persist.rehydrate();
    setToastPolicy(() => toastPolicyFrom(useSettings.getState()));
    add(() => setToastPolicy(null));
  },
};
